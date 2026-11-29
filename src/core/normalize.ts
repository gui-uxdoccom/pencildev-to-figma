/**
 * Upgrades documents written by older app versions to the current schema, so
 * the rest of the importer only has to understand one shape.
 *
 * pen.dev converts old files itself when it opens them; this covers files that
 * were last saved by an older build (the first releases of this plugin
 * targeted 2.9/2.10). Everything here is a rename or re-shape of a property —
 * values are never interpreted.
 */

import { PenDocument, PenNode, PenPage, SUPPORTED_VERSION } from '../../shared/pen'

type Loose = Record<string, any>

const FILL_TYPES = new Set(['color', 'gradient', 'image', 'shader', 'mesh_gradient'])
const IMAGE_MODES: Record<string, string> = { fill: 'cover', crop: 'cover', fit: 'contain' }
const STROKE_ALIGN: Record<string, string> = { inside: 'inner', outside: 'outer', center: 'center' }

function rename(node: Loose, from: string, to: string): void {
  if (from in node) {
    if (!(to in node)) node[to] = node[from]
    delete node[from]
  }
}

function normalizeFill(fill: any): any {
  if (Array.isArray(fill)) return fill.map(normalizeFill)
  if (fill && typeof fill === 'object' && fill.type === 'image' && IMAGE_MODES[fill.mode]) {
    return { ...fill, mode: IMAGE_MODES[fill.mode] }
  }
  return fill
}

/** Old strokes were one object: { fill, thickness, align, join, cap, dashPattern }. */
function isLegacyStroke(stroke: any): boolean {
  return !!stroke && typeof stroke === 'object' && !Array.isArray(stroke) && !FILL_TYPES.has(stroke.type)
}

function normalizeEffect(effect: Loose): Loose {
  const e = { ...effect }
  if (e.type === 'inner-shadow') { e.type = 'shadow'; e.shadowType = 'inner' }
  if (e.type === 'background-blur') e.type = 'background_blur'
  if (e.type === 'shadow' && !e.offset && (e.x !== undefined || e.y !== undefined)) {
    e.offset = { x: e.x ?? 0, y: e.y ?? 0 }
    delete e.x
    delete e.y
  }
  return e
}

function normalizeAlignment(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const v = value.replace(/-/g, '_').replace(/^flex_/, '')
  return v === 'stretch' ? 'start' : v
}

/** Normalises one node (or a partial node from a `descendants` override) in place. */
function normalizeNode(node: Loose): void {
  if (node.type === 'icon_font') {
    node.type = 'icon'
    rename(node, 'iconFontFamily', 'library')
    rename(node, 'iconFontName', 'icon')
    if (node.size !== undefined) {
      node.width ??= node.size
      node.height ??= node.size
      delete node.size
    }
  }
  if (node.type === 'context' || node.type === 'prompt') node.type = 'note'

  if (node.visible === false && node.enabled === undefined) node.enabled = false
  delete node.visible

  if ('fill' in node) node.fill = normalizeFill(node.fill)

  if (isLegacyStroke(node.stroke)) {
    const s = node.stroke
    const paint = s.fill ?? s.color
    const width = s.thickness ?? s.width
    const align = s.align ?? s.position
    const dash = s.dashPattern ?? s.dashArray
    delete node.stroke
    if (paint !== undefined) node.stroke = normalizeFill(paint)
    if (width !== undefined) node.strokeWidth = width
    if (align !== undefined) node.strokeAlignment = STROKE_ALIGN[align] ?? align
    if (dash !== undefined) node.strokeDash = dash
    if (s.cap !== undefined) node.strokeLinecap = s.cap
    if (s.join !== undefined) node.strokeLinejoin = s.join
  } else if ('stroke' in node) {
    node.stroke = normalizeFill(node.stroke)
  }

  rename(node, 'effects', 'effect')
  if (node.effect) {
    node.effect = Array.isArray(node.effect) ? node.effect.map(normalizeEffect) : normalizeEffect(node.effect)
  }

  if ('justifyContent' in node) node.justifyContent = normalizeAlignment(node.justifyContent)
  if ('alignItems' in node) node.alignItems = normalizeAlignment(node.alignItems)

  rename(node, 'd', 'geometry')
  rename(node, 'windingRule', 'fillRule')
  rename(node, 'sides', 'polygonCount')

  if (node.arcStart !== undefined || node.arcEnd !== undefined) {
    const start = node.arcStart ?? 0
    node.startAngle ??= start
    node.sweepAngle ??= (node.arcEnd ?? 360) - start
    delete node.arcStart
    delete node.arcEnd
  }

  if (node.textDecoration === 'underline') node.underline ??= true
  if (node.textDecoration === 'line-through') node.strikethrough ??= true
  delete node.textDecoration
  if (node.textGrowth === 'fixed') node.textGrowth = 'fixed-width'

  if (Array.isArray(node.children)) node.children.forEach(normalizeNode)
  if (node.descendants && typeof node.descendants === 'object') {
    for (const override of Object.values(node.descendants)) {
      if (override && typeof override === 'object') normalizeNode(override as Loose)
    }
  }
}

/** Returns a normalised deep copy. Throws when the input is not a .pen document. */
export function normalizeDocument(raw: unknown): PenDocument {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as Loose).children)) {
    throw new Error('Not a .pen document: expected an object with a "children" array.')
  }
  const doc = JSON.parse(JSON.stringify(raw)) as Loose

  // Before pages existed, canvas objects sat directly under the document.
  const pages: PenPage[] = []
  const loose: PenNode[] = []
  for (const child of doc.children) {
    if (!child || typeof child !== 'object') continue
    if (child.type === 'page') pages.push(child)
    else loose.push(child)
  }
  if (loose.length > 0) pages.unshift({ type: 'page', id: '__canvas', children: loose })
  doc.children = pages

  for (const page of pages) {
    if (!Array.isArray(page.children)) page.children = []
    page.children.forEach(normalizeNode)
  }
  return doc as PenDocument
}

/** Strips // and /* comments (which pen.dev accepts) and parses the JSON. */
export function parsePenText(text: string): unknown {
  let out = ''
  let i = 0
  let inString = false
  while (i < text.length) {
    const ch = text[i]
    if (inString) {
      out += ch
      if (ch === '\\') out += text[++i] ?? ''
      else if (ch === '"') inString = false
      i++
    } else if (ch === '"') {
      inString = true
      out += ch
      i++
    } else if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 2
    } else {
      out += ch
      i++
    }
  }
  return JSON.parse(out)
}

export type VersionStatus = 'current' | 'older' | 'newer' | 'unknown'

export function versionStatus(version: unknown): VersionStatus {
  if (typeof version !== 'string' || !/^\d+(\.\d+)*$/.test(version)) return 'unknown'
  const a = version.split('.').map(Number)
  const b = SUPPORTED_VERSION.split('.').map(Number)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff < 0 ? 'older' : 'newer'
  }
  return 'current'
}
