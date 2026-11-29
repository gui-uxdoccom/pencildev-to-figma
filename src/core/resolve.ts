/**
 * Turns a normalised .pen document into a tree that can be built 1:1 in Figma:
 *
 *   • "$variable" references are replaced by their value for the theme in
 *     effect at that node.
 *   • `ref` nodes are expanded into the concrete tree they stand for, with
 *     their root and `descendants` overrides applied.
 *   • Reusable nodes are reported as component definitions, and every place
 *     one is used is tagged so the builder can create a real Figma instance.
 *
 * Nothing here touches the Figma API, so it runs in the UI iframe (to find
 * the images, icons and fonts a selection needs) as well as in the sandbox.
 */

import { PenDocument, PenNode, PenPage, Theme } from '../../shared/pen'

/** A node with variables resolved and refs expanded. */
export interface RNode extends Omit<PenNode, 'children'> {
  children?: RNode[]
  /** Id of the component this node is an instance of. */
  $component?: string
  /**
   * Set on instances that cannot be a Figma instance — their structure or
   * theme differs from the component's — and are built as plain layers.
   */
  $detached?: boolean
  /** This node carries overrides to re-apply on top of the component's version. */
  $ov?: boolean
  /** Id of a component that could not be found. */
  $missing?: string
}

export interface RPage {
  id: string
  name?: string
  children: RNode[]
}

export interface ComponentDef {
  id: string
  name: string
  node: RNode
  /** Present when the component is one variant of a `variants` node. */
  variantOf?: { id: string; name: string; props: Record<string, string> }
}

type Loose = Record<string, any>

/** Keys of a ref that describe the reference itself rather than override the component. */
const REF_OWN_KEYS = new Set(['id', 'type', 'ref', 'descendants', 'variant', 'reusable'])
/** Root overrides every instance has; they never make it "overridden". */
const PLACEMENT_KEYS = new Set(['x', 'y', 'name', 'layoutPosition'])
/** Keys whose string values are never variable references. */
const LITERAL_KEYS = new Set([
  'id', 'type', 'ref', 'name', 'theme', 'reusable', 'variant', 'slot',
  'geometry', 'url', 'scriptUri', 'href', 'context', 'metadata',
])
/** Node types built from generated content; a Figma instance can't restyle them. */
const OPAQUE_TYPES = new Set(['icon', 'note', 'script', 'browser'])

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))

const isComponentRoot = (node: PenNode): boolean => node.type !== 'variants' && !!node.reusable

function findById(root: Loose, id: string): Loose | undefined {
  if (root.id === id) return root
  for (const child of root.children ?? []) {
    const hit = findById(child, id)
    if (hit) return hit
  }
  return undefined
}

function findParent(root: Loose, id: string): Loose | undefined {
  for (const child of root.children ?? []) {
    if (child.id === id) return root
    const hit = findParent(child, id)
    if (hit) return hit
  }
  return undefined
}

export class Resolver {
  readonly warnings = new Set<string>()

  private index = new Map<string, { node: PenNode; parent?: PenNode }>()
  private defaultTheme: Theme = {}
  private components = new Map<string, ComponentDef | undefined>()

  constructor(private doc: PenDocument) {
    for (const [axis, values] of Object.entries(doc.themes ?? {})) {
      if (Array.isArray(values) && values.length > 0) this.defaultTheme[axis] = values[0]
    }
    const walk = (node: PenNode, parent?: PenNode) => {
      if (typeof node.id === 'string') this.index.set(node.id, { node, parent })
      for (const child of node.children ?? []) walk(child, node)
    }
    for (const page of doc.children) for (const node of page.children ?? []) walk(node)
  }

  pages(): RPage[] {
    return this.doc.children.map((page: PenPage) => ({
      id: page.id,
      name: page.name,
      children: (page.children ?? []).map(n => this.resolveNode(n, this.defaultTheme, [])),
    }))
  }

  /** The definition of a reusable node, resolved in the theme of the place it is defined. */
  component(id: string): ComponentDef | undefined {
    if (this.components.has(id)) return this.components.get(id)
    const entry = this.index.get(id)
    let def: ComponentDef | undefined
    if (entry && isComponentRoot(entry.node)) {
      const { node, parent } = entry
      const raw: Loose = node.type === 'ref' ? this.expand(node, [id]).root : clone(node)
      delete raw.reusable
      delete raw.x
      delete raw.y
      const resolved = this.concrete(raw as PenNode, this.themeAround(id), [id])
      resolved.id = id
      resolved.name = node.name ?? resolved.name
      def = { id, name: resolved.name ?? id, node: resolved }

      if (parent?.type === 'variants') {
        const axes = (parent.reusable && typeof parent.reusable === 'object' ? parent.reusable : {}) as Record<string, string[]>
        const own = (typeof node.reusable === 'object' ? node.reusable : {}) as Record<string, string>
        const props: Record<string, string> = {}
        for (const [axis, values] of Object.entries(axes)) {
          props[axis] = own[axis] ?? (Array.isArray(values) ? values[0] : '')
        }
        def.variantOf = { id: parent.id, name: parent.name ?? parent.id, props }
      }
    }
    this.components.set(id, def)
    return def
  }

  /** Components needed to build `roots`, ordered so dependencies come first. */
  componentOrder(roots: RNode[]): ComponentDef[] {
    const ordered: ComponentDef[] = []
    const seen = new Set<string>()
    const visit = (node: RNode) => {
      if (node.$component && !node.$detached) {
        if (seen.has(node.$component)) return
        seen.add(node.$component)
        const def = this.component(node.$component)
        if (!def) return
        for (const child of def.node.children ?? []) visit(child)
        ordered.push(def)
        return
      }
      for (const child of node.children ?? []) visit(child)
    }
    roots.forEach(visit)
    return ordered
  }

  // ── Variables ──────────────────────────────────────────────────────────────

  /** Value of a variable under `theme`; undefined when no such variable exists. */
  private variable(name: string, theme: Theme, depth = 0): unknown {
    const def = this.doc.variables?.[name]
    if (!def || depth > 8) return undefined
    let value: unknown = def.value
    if (Array.isArray(value)) {
      // The last entry whose theme is satisfied wins.
      const entries = value.filter(e => e && typeof e === 'object' && 'value' in e) as { value: unknown; theme?: Theme }[]
      const matching = entries.filter(e =>
        Object.entries(e.theme ?? {}).every(([axis, v]) => theme[axis] === v))
      const chosen = matching[matching.length - 1] ?? entries[0]
      if (!chosen) return undefined
      value = chosen.value
    }
    if (typeof value === 'string' && value.startsWith('$')) {
      return this.variable(value.slice(1), theme, depth + 1) ?? value
    }
    return value
  }

  private substitute(value: unknown, theme: Theme): unknown {
    if (typeof value === 'string') {
      if (!value.startsWith('$')) return value
      const resolved = this.variable(value.slice(1), theme)
      return resolved === undefined ? value : resolved
    }
    if (Array.isArray(value)) return value.map(v => this.substitute(v, theme))
    if (value && typeof value === 'object') {
      const out: Loose = {}
      for (const [k, v] of Object.entries(value)) out[k] = this.substitute(v, theme)
      return out
    }
    return value
  }

  /** Theme inherited by the node with this id from its ancestors (not its own `theme`). */
  private themeAround(id: string): Theme {
    const chain: PenNode[] = []
    for (let p = this.index.get(id)?.parent; p; p = this.index.get(p.id)?.parent) chain.unshift(p)
    return chain.reduce((theme, node) => (node.theme ? { ...theme, ...node.theme } : theme), this.defaultTheme)
  }

  // ── Nodes ──────────────────────────────────────────────────────────────────

  private resolveNode(raw: PenNode, theme: Theme, stack: string[]): RNode {
    // A component's definition is itself shown on the canvas: import it as an
    // instance of the component, so the main component lives in one place.
    if (isComponentRoot(raw) && !stack.includes(raw.id)) {
      const inner = [...stack, raw.id]
      const node = raw.type === 'ref'
        ? this.resolveRef({ ...raw, reusable: undefined }, theme, inner)
        : this.concrete({ ...raw, reusable: undefined }, theme, inner)
      if (!node.$missing) {
        node.$component = raw.id
        node.$detached = false
      }
      return node
    }
    if (raw.type === 'ref') return this.resolveRef(raw, theme, stack)
    return this.concrete(raw, theme, stack)
  }

  /** Resolves variables on a non-ref node and recurses into its children. */
  private concrete(raw: PenNode, inherited: Theme, stack: string[]): RNode {
    const theme = raw.theme ? { ...inherited, ...raw.theme } : inherited
    const out: Loose = {}
    for (const [key, value] of Object.entries(raw)) {
      if (key === 'children' || key === 'descendants' || value === undefined) continue
      out[key] = LITERAL_KEYS.has(key) || key.startsWith('$') ? value : this.substitute(value, theme)
    }
    if (raw.children) out.children = raw.children.map(c => this.resolveNode(c, theme, stack))
    return out as RNode
  }

  /** The node a ref points at; for a `variants` node, the variant it selects. */
  private target(ref: PenNode): PenNode | undefined {
    const node = ref.ref ? this.index.get(ref.ref)?.node : undefined
    if (node?.type !== 'variants') return node

    const axes = (node.reusable && typeof node.reusable === 'object' ? node.reusable : {}) as Record<string, string[]>
    const wanted: Record<string, string> = {}
    for (const [axis, values] of Object.entries(axes)) {
      wanted[axis] = ref.variant?.[axis] ?? (Array.isArray(values) ? values[0] : '')
    }
    const variants = (node.children ?? []).filter(isComponentRoot)
    return variants.find(v =>
      typeof v.reusable !== 'object' ||
      Object.entries(v.reusable as Record<string, string>).every(([axis, value]) => wanted[axis] === value),
    ) ?? variants[0]
  }

  private resolveRef(ref: PenNode, theme: Theme, stack: string[]): RNode {
    const target = this.target(ref)
    if (!target || stack.includes(target.id)) {
      this.warnings.add(
        target
          ? `"${ref.name ?? ref.id}" refers to a component that contains itself; it was skipped.`
          : `Component "${ref.ref}" was not found${ref.ref?.includes(':') ? ' (components from imported .pen files are not supported)' : ''}; a placeholder was used.`,
      )
      return {
        id: ref.id, type: 'rectangle', name: `Missing component: ${ref.ref}`,
        x: ref.x, y: ref.y, width: ref.width ?? 100, height: ref.height ?? 100,
        $missing: ref.ref ?? '',
      }
    }

    const { root, structural } = this.expand(ref, stack)
    const node = this.concrete(root as PenNode, theme, [...stack, target.id])
    node.id = ref.id
    node.name = ref.name ?? target.name

    if (isComponentRoot(target)) {
      const here = root.theme ? { ...theme, ...root.theme } : theme
      const there = { ...this.themeAround(target.id), ...(target.theme ?? {}) }
      node.$component = target.id
      node.$detached = structural || !sameTheme(here, there)
    }
    return node
  }

  /**
   * Builds the raw tree a ref stands for: a copy of its target with the ref's
   * own properties and its `descendants` overrides applied. `structural` is
   * true when an override changes the layer structure, which a Figma instance
   * cannot express.
   */
  private expand(ref: PenNode, stack: string[]): { root: Loose; structural: boolean } {
    const target = this.target(ref) as PenNode
    const chained = target.type === 'ref' && !stack.includes(target.id) && this.target(target)
    const root: Loose = chained ? this.expand(target, [...stack, target.id]).root : clone(target)
    if (root.type === 'ref') root.type = 'frame' // unresolvable chain; keep going with an empty frame
    delete root.reusable
    delete root.x
    delete root.y
    delete root.descendants

    let structural = false
    for (const [key, value] of Object.entries(ref)) {
      if (REF_OWN_KEYS.has(key) || value === undefined) continue
      root[key] = clone(value)
      if (!PLACEMENT_KEYS.has(key)) {
        root.$ov = true
        if (OPAQUE_TYPES.has(root.type) && key !== 'width' && key !== 'height') structural = true
      }
    }

    for (const [path, override] of Object.entries(ref.descendants ?? {})) {
      if (!override || typeof override !== 'object') continue
      const [first, ...rest] = path.split('/')
      let node = findById(root, first)

      // "instance/child": hand the rest of the path down to the nested instance.
      if (node && rest.length > 0 && node.type === 'ref') {
        const restPath = rest.join('/')
        const existing = node.descendants?.[restPath]
        const replaces = 'type' in override
        node.descendants = {
          ...node.descendants,
          [restPath]: replaces || !existing ? clone(override) : { ...existing, ...clone(override) },
        }
        if (replaces || 'children' in override || 'ref' in override) structural = true
        continue
      }
      if (node && rest.length > 0) node = findById(node, rest[rest.length - 1])
      if (!node) {
        this.warnings.add(`An override for "${path}" on "${ref.name ?? ref.id}" matched no layer and was ignored.`)
        continue
      }

      if ('type' in override) {
        // A `type` means the layer is replaced outright.
        const parent = findParent(root, node.id)
        if (!parent) continue
        const replacement = { ...clone(override), id: override.id ?? node.id }
        parent.children = parent.children.map((c: Loose) => (c === node ? replacement : c))
        structural = true
      } else {
        Object.assign(node, clone(override))
        node.$ov = true
        if ('children' in override || 'ref' in override || 'geometry' in override || OPAQUE_TYPES.has(node.type)) {
          structural = true
        }
      }
    }
    return { root, structural }
  }
}

function sameTheme(a: Theme, b: Theme): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const key of keys) if (a[key] !== b[key]) return false
  return true
}
