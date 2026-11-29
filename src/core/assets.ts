/**
 * Inventory of everything a resolved tree needs from outside the document:
 * images and icons (fetched by the UI iframe) and fonts (checked in Figma).
 */

import { RNode, RPage } from './resolve'
import { asArray, bool, fontStyleCandidates, num, parseFontWeight, str } from './values'

export interface IconRequest {
  library: string
  icon: string
  /** Stroke/optical weight, for the libraries that have one. */
  weight: number
}

export interface FontNeed {
  family: string
  weight: number
  italic: boolean
  /** Preferred Figma style name for that weight. */
  style: string
}

export interface Assets {
  images: string[]
  icons: IconRequest[]
  fonts: FontNeed[]
}

export const DEFAULT_FONT = 'Inter'

export const iconKey = (i: IconRequest) => `${i.library.toLowerCase()}/${i.icon}/${i.weight}`

export function iconRequest(node: RNode): IconRequest | null {
  const icon = str(node.icon)
  if (!icon) return null
  const weight = num(node.weight)
  return {
    library: str(node.library) ?? 'lucide',
    icon,
    weight: weight === undefined ? 400 : Math.min(700, Math.max(100, Math.round(weight / 100) * 100)),
  }
}

export function textFont(node: RNode): FontNeed {
  const weight = parseFontWeight(node.fontWeight)
  const italic = str(node.fontStyle)?.toLowerCase() === 'italic'
  return {
    family: str(node.fontFamily) ?? DEFAULT_FONT,
    weight,
    italic,
    style: fontStyleCandidates(weight, italic)[0],
  }
}

/** Font used for the generated text of notes and placeholders. */
export const UI_FONT: FontNeed = { family: DEFAULT_FONT, weight: 400, italic: false, style: 'Regular' }

export function collectAssets(roots: RNode[]): Assets {
  const images = new Set<string>()
  const icons = new Map<string, IconRequest>()
  const fonts = new Map<string, FontNeed>()

  const addFont = (f: FontNeed) => fonts.set(`${f.family}::${f.style}`, f)
  const addFills = (fills: unknown) => {
    for (const fill of asArray(fills as any)) {
      if (fill && typeof fill === 'object' && fill.type === 'image' && str(fill.url) && bool(fill.enabled, true)) {
        images.add(fill.url)
      }
    }
  }

  const walk = (node: RNode) => {
    addFills(node.fill)
    addFills(node.stroke)
    if (node.type === 'text') addFont(textFont(node))
    if (node.type === 'note' || node.type === 'script' || node.type === 'browser') addFont(UI_FONT)
    if (node.type === 'icon') {
      const request = iconRequest(node)
      if (request) icons.set(iconKey(request), request)
    }
    node.children?.forEach(walk)
  }
  roots.forEach(walk)

  return { images: [...images], icons: [...icons.values()], fonts: [...fonts.values()] }
}

// ── Screens (the top-level objects a user can pick) ──────────────────────────

export interface Screen {
  id: string
  name: string
  type: string
  pageId: string
  pageName: string
  width: number
  height: number
  isComponent: boolean
  /** First solid fill, for the picker thumbnail. */
  color?: string
  /** Solid-coloured direct children as [relative height, colour], for the thumbnail. */
  stripes: { ratio: number; color: string }[]
}

function solidColor(node: RNode): string | undefined {
  for (const fill of asArray(node.fill as any)) {
    if (typeof fill === 'string' && fill.startsWith('#')) return fill
    if (fill && typeof fill === 'object' && fill.type === 'color' && typeof fill.color === 'string') return fill.color
  }
  return undefined
}

export function listScreens(pages: RPage[]): Screen[] {
  const screens: Screen[] = []
  pages.forEach((page, index) => {
    const pageName = page.name || (pages.length > 1 ? `Page ${index + 1}` : '')
    for (const node of page.children) {
      const height = num(node.height) ?? 0
      const stripes: Screen['stripes'] = []
      if (height > 0) {
        for (const child of node.children ?? []) {
          const h = num(child.height)
          const color = solidColor(child)
          if (h && color) stripes.push({ ratio: Math.min(1, h / height), color })
        }
      }
      screens.push({
        id: node.id,
        name: node.name || node.type,
        type: node.type,
        pageId: page.id,
        pageName,
        width: num(node.width) ?? 0,
        height,
        isComponent: !!node.$component,
        color: solidColor(node),
        stripes,
      })
    }
  })
  return screens
}
