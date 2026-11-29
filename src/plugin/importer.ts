import { DoneMessage, FontScanEntry, PluginMessage, UIMessage } from '../../shared/messages'
import { collectAssets } from '../core/assets'
import { normalizeDocument } from '../core/normalize'
import { ComponentDef, Resolver, RNode, RPage } from '../core/resolve'
import { Builder } from './builder'
import { FontLoader, scanFonts } from './fonts'
import { ImageStore } from './images'

type ImportRequest = Extract<UIMessage, { type: 'IMPORT' }>
type Send = (message: PluginMessage) => void

const COMPONENTS_PAGE = '⚙ Pencil Components'
const GAP = 100
/** Components are laid out in rows no wider than this. */
const ROW_WIDTH = 4000

interface Selection {
  resolver: Resolver
  /** Pages that contain at least one selected object, with only those objects. */
  pages: RPage[]
  roots: RNode[]
}

function select(document: unknown, selectedIds: string[]): Selection {
  const resolver = new Resolver(normalizeDocument(document))
  const wanted = new Set(selectedIds)
  const pages = resolver.pages()
    .map(page => ({ ...page, children: page.children.filter(n => wanted.has(n.id)) }))
    .filter(page => page.children.length > 0)
  return { resolver, pages, roots: ([] as RNode[]).concat(...pages.map(p => p.children)) }
}

export async function runFontScan(document: unknown, selectedIds: string[]): Promise<FontScanEntry[]> {
  const { roots } = select(document, selectedIds)
  return scanFonts(collectAssets(roots).fonts)
}

function countNodes(node: RNode): number {
  return 1 + (node.children ?? []).reduce((sum, child) => sum + countNodes(child), 0)
}

async function pageNamed(name: string): Promise<PageNode> {
  let page = figma.root.children.find(p => p.name === name)
  if (!page) {
    page = figma.createPage()
    page.name = name
  }
  await page.loadAsync()
  return page
}

function bounds(nodes: readonly SceneNode[]) {
  const boxes = nodes.map(n => n.absoluteBoundingBox ?? { x: n.x, y: n.y, width: n.width, height: n.height })
  return {
    left: Math.min(...boxes.map(b => b.x)),
    top: Math.min(...boxes.map(b => b.y)),
    right: Math.max(...boxes.map(b => b.x + b.width)),
    bottom: Math.max(...boxes.map(b => b.y + b.height)),
  }
}

/** Builds the components, lays them out below anything already on the page, and groups variants. */
async function buildComponents(defs: ComponentDef[], builder: Builder, onBuilt: () => void): Promise<void> {
  const page = await pageNamed(COMPONENTS_PAGE)
  const top = page.children.length > 0 ? bounds(page.children).bottom + GAP * 2 : 0

  // Dependencies are built first; variants of one set are then placed side by side.
  const built = new Map<string, ComponentNode>()
  for (const def of defs) {
    built.set(def.id, await builder.buildComponent(def, page))
    onBuilt()
  }
  const bySet = (def: ComponentDef) => def.variantOf?.id ?? ''
  const placed = [...defs].sort((a, b) => bySet(a).localeCompare(bySet(b)))

  let x = 0, y = top, rowHeight = 0
  for (const def of placed) {
    const node = built.get(def.id)!
    if (x > 0 && x + node.width > ROW_WIDTH) {
      x = 0
      y += rowHeight + GAP
      rowHeight = 0
    }
    node.x = x
    node.y = y
    x += node.width + GAP
    rowHeight = Math.max(rowHeight, node.height)
  }

  const sets = new Map<string, { name: string; nodes: ComponentNode[] }>()
  for (const def of defs) {
    if (!def.variantOf) continue
    const set = sets.get(def.variantOf.id) ?? { name: def.variantOf.name, nodes: [] }
    set.nodes.push(built.get(def.id)!)
    sets.set(def.variantOf.id, set)
  }
  for (const { name, nodes } of sets.values()) {
    figma.combineAsVariants(nodes, page).name = name
  }
}

export async function runImport(request: ImportRequest, send: Send): Promise<DoneMessage> {
  const { resolver, pages, roots } = select(request.document, request.selectedIds)
  if (roots.length === 0) throw new Error('Nothing to import: none of the selected objects were found in the file.')

  const defs = resolver.componentOrder(roots)
  const warnings = new Set<string>()
  const warn = (message: string) => { warnings.add(message) }

  const total = roots.reduce((sum, r) => sum + countNodes(r), 0)
    + defs.reduce((sum, d) => sum + countNodes(d.node), 0)
  let done = 0
  let phase: 'components' | 'screens' = 'components'
  let step = 'Creating components'
  const report = () => send({ type: 'PROGRESS', phase, step, current: Math.min(done, total), total })

  const fonts = new FontLoader(request.fontMappings)
  const builder = new Builder({
    images: new ImageStore(request.images, warn),
    icons: request.icons,
    fonts,
    warn,
    tick: () => {
      done++
      if (done % 25 === 0) report()
    },
  })

  if (defs.length > 0) {
    report()
    await buildComponents(defs, builder, report)
  }

  phase = 'screens'
  const baseName = request.fileName.replace(/\.[^.]+$/, '') || 'Pencil import'
  const pageNames: string[] = []
  const created: SceneNode[] = []
  let firstPage: PageNode | null = null

  for (const page of pages) {
    const name = pages.length > 1 && page.name ? `${baseName} / ${page.name}` : baseName
    const figmaPage = await pageNamed(name)
    pageNames.push(name)
    firstPage ??= figmaPage
    const existing = figmaPage.children.length > 0 ? bounds(figmaPage.children) : null

    const nodes: SceneNode[] = []
    for (const root of page.children) {
      step = `Importing "${root.name || root.type}"`
      report()
      const node = await builder.build(root, figmaPage)
      if (node) nodes.push(node)
    }

    // Objects keep their canvas positions; a re-import lands beside what is already there.
    if (existing && nodes.length > 0) {
      const fresh = bounds(nodes)
      const dx = existing.right + GAP * 2 - fresh.left
      const dy = existing.top - fresh.top
      for (const node of nodes) {
        node.x += dx
        node.y += dy
      }
    }
    created.push(...nodes)
  }

  if (firstPage) {
    await figma.setCurrentPageAsync(firstPage)
    const visible = created.filter(n => n.parent === firstPage)
    if (visible.length > 0) figma.viewport.scrollAndZoomIntoView(visible)
  }

  resolver.warnings.forEach(warn)
  return {
    type: 'DONE',
    screensImported: created.length,
    componentsCreated: defs.length,
    pageNames,
    fontWarnings: fonts.warnings,
    warnings: [...warnings],
  }
}
