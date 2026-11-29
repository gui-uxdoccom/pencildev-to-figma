/**
 * Builds Figma layers from resolved .pen nodes.
 *
 * Every .pen node becomes exactly one Figma node, in the same order. Instance
 * overrides rely on that: an instance's layers are matched to the resolved
 * tree by position, so nothing here may add or drop a layer conditionally.
 */

import { IconMap } from '../../shared/messages'
import { placement } from '../core/affine'
import { iconKey, iconRequest, textFont, UI_FONT } from '../core/assets'
import { parseColor, toHex } from '../core/color'
import { ComponentDef, RNode } from '../core/resolve'
import { fitPath } from '../core/svgPath'
import { asArray, bool, num, parseSizing, str } from '../core/values'
import { FontLoader } from './fonts'
import { ImageStore } from './images'
import { PaintContext, toEffects, toPaints } from './paints'

type Container = FrameNode | ComponentNode | PageNode
type Sizable = SceneNode & LayoutMixin

export interface BuilderOptions {
  images: ImageStore
  icons: IconMap
  fonts: FontLoader
  warn: (message: string) => void
  /** Called once per node built, for progress reporting. */
  tick: () => void
}

const FRAME_TYPES = new Set(['frame', 'variants'])
/** Types whose Figma layers are generated; instance overrides don't descend into them. */
const OPAQUE_TYPES = new Set(['icon', 'note', 'script', 'browser'])

const NOTE_COLOR = '#FEE484'
const INK: SolidPaint = { type: 'SOLID', color: { r: 0.1, g: 0.1, b: 0.1 } }
const MUTED: SolidPaint = { type: 'SOLID', color: { r: 0.45, g: 0.45, b: 0.45 } }

const hasAutoLayout = (node: BaseNode): boolean =>
  'layoutMode' in node && (node as FrameNode).layoutMode !== 'NONE'

/** True when `r` is positioned by its parent's auto layout rather than by x/y. */
const inFlow = (r: RNode, parent: BaseNode): boolean =>
  hasAutoLayout(parent) && r.layoutPosition !== 'absolute'

/** Runs a setter that Figma may reject for this node type or context. */
function attempt(fn: () => void): boolean {
  try {
    fn()
    return true
  } catch {
    return false
  }
}

export class Builder {
  /** Pen component id → Figma component. */
  readonly components = new Map<string, ComponentNode>()
  /** Components whose root isn't a frame: the root layer sits inside the component. */
  private wrapped = new Set<string>()
  private paintCtx: PaintContext

  constructor(private opts: BuilderOptions) {
    this.paintCtx = { images: opts.images, warn: opts.warn }
  }

  // ── Entry points ───────────────────────────────────────────────────────────

  async build(r: RNode, parent: Container): Promise<SceneNode | null> {
    this.opts.tick()
    const component = r.$component && !r.$detached ? this.components.get(r.$component) : undefined
    if (component) return this.instance(r, component, parent)
    return this.create(r, parent)
  }

  async buildComponent(def: ComponentDef, page: PageNode): Promise<ComponentNode> {
    this.opts.tick()
    const r = def.node
    const component = figma.createComponent()
    page.appendChild(component)
    if (FRAME_TYPES.has(r.type)) {
      await this.fillFrame(component, { ...r, rotation: undefined, flipX: undefined, flipY: undefined }, page)
    } else {
      // Figma components are frames; a non-frame root goes inside one that hugs it.
      component.fills = []
      const inner = await this.create({ ...r, x: 0, y: 0, rotation: undefined, layoutPosition: undefined }, component)
      if (inner) {
        component.resizeWithoutConstraints(Math.max(inner.width, 0.01), Math.max(inner.height, 0.01))
        inner.x = 0
        inner.y = 0
        if ('constraints' in inner) attempt(() => { inner.constraints = { horizontal: 'SCALE', vertical: 'SCALE' } })
      }
      this.wrapped.add(def.id)
    }
    // Variants are told apart by "axis=value" names; that is how Figma reads their properties.
    component.name = def.variantOf
      ? Object.entries(def.variantOf.props).map(([axis, value]) => `${axis}=${value}`).join(', ') || def.name
      : def.name
    this.components.set(def.id, component)
    return component
  }

  // ── Node creation ──────────────────────────────────────────────────────────

  private async create(r: RNode, parent: Container): Promise<SceneNode | null> {
    if (r.$missing !== undefined) return this.placeholderBox(r, parent, { r: 1, g: 0, b: 0.5 })

    switch (r.type) {
      case 'frame':
      case 'variants':
        return this.fillFrame(figma.createFrame(), r, parent)
      case 'group':
        return this.group(r, parent)
      case 'rectangle': {
        const node = figma.createRectangle()
        await this.shape(node, r, parent)
        return node
      }
      case 'ellipse': {
        const node = figma.createEllipse()
        await this.shape(node, r, parent)
        return node
      }
      case 'polygon': {
        const node = figma.createPolygon()
        await this.shape(node, r, parent)
        return node
      }
      case 'line': {
        const node = figma.createLine()
        this.common(node, r)
        node.resize(Math.max(num(r.width) ?? 100, 0.01), 0)
        await this.styleShape(node, r)
        this.attach(node, r, parent)
        return node
      }
      case 'path':
        return this.path(r, parent)
      case 'text': {
        const node = figma.createText()
        this.common(node, r)
        await this.styleText(node, r)
        this.attach(node, r, parent)
        return node
      }
      case 'note':
        return this.note(r, parent)
      case 'icon':
        return this.icon(r, parent)
      case 'script':
        this.opts.warn('Script objects generate their content in pen.dev and were imported as placeholders.')
        return this.labelledPlaceholder(r, parent, `Script · ${str(r.scriptUri) ?? 'no source'}`)
      case 'browser':
        this.opts.warn('Browser objects show live web pages and were imported as placeholders.')
        return this.labelledPlaceholder(r, parent, `Browser · ${str(r.url) ?? 'no URL'}`)
      default:
        this.opts.warn(`Objects of type "${r.type}" are not supported and were skipped.`)
        return null
    }
  }

  /** Styles `frame` from `r`, attaches it and builds its children. */
  private async fillFrame<T extends FrameNode | ComponentNode>(frame: T, r: RNode, parent: Container): Promise<T> {
    this.common(frame, r)
    this.resizeFixed(frame, r)
    await this.styleFrame(frame, r)
    this.attach(frame, r, parent)

    for (const child of r.children ?? []) await this.build(child, frame)

    // Auto layout hugs by itself; a free-form frame is sized to its content here.
    if (!hasAutoLayout(frame) && frame.children.length > 0) {
      const hugW = parseSizing(r.width).mode !== 'fixed' && parseSizing(r.width).value === undefined
      const hugH = parseSizing(r.height).mode !== 'fixed' && parseSizing(r.height).value === undefined
      if (hugW || hugH) {
        const right = Math.max(...frame.children.map(c => c.x + c.width))
        const bottom = Math.max(...frame.children.map(c => c.y + c.height))
        frame.resizeWithoutConstraints(
          hugW ? Math.max(right, 0.01) : frame.width,
          hugH ? Math.max(bottom, 0.01) : frame.height,
        )
      }
    }
    return frame
  }

  private async group(r: RNode, parent: Container): Promise<SceneNode> {
    // Children are built in a scratch frame first: figma.group needs existing nodes.
    const scratch = figma.createFrame()
    scratch.fills = []
    parent.appendChild(scratch)

    const children: SceneNode[] = []
    for (const child of r.children ?? []) {
      const node = await this.build(child, scratch)
      if (node) children.push(node)
    }

    if (children.length === 0) {
      this.common(scratch, r)
      scratch.resizeWithoutConstraints(0.01, 0.01)
      this.attach(scratch, r, parent)
      return scratch
    }

    // Child coordinates are relative to the group's origin.
    const left = Math.min(...children.map(c => c.x))
    const top = Math.min(...children.map(c => c.y))
    const group = figma.group(children, parent, parent.children.indexOf(scratch))
    scratch.remove()
    this.common(group, r)
    group.effects = toEffects(r.effect, this.opts.warn)
    this.attach(group, { ...r, x: (r.x ?? 0) + left, y: (r.y ?? 0) + top }, parent)
    return group
  }

  private async shape(node: RectangleNode | EllipseNode | PolygonNode, r: RNode, parent: Container): Promise<void> {
    this.common(node, r)
    this.resizeFixed(node, r)
    await this.styleShape(node, r)
    this.attach(node, r, parent)
  }

  private async path(r: RNode, parent: Container): Promise<SceneNode> {
    const node = figma.createVector()
    this.common(node, r)
    const fitted = str(r.geometry) ? fitPath(r.geometry!, num(r.width), num(r.height), r.viewBox) : null
    let offset = { x: 0, y: 0 }
    if (fitted) {
      const ok = attempt(() => {
        node.vectorPaths = [{ windingRule: r.fillRule === 'evenodd' ? 'EVENODD' : 'NONZERO', data: fitted.data }]
      })
      if (ok) offset = { x: fitted.offsetX, y: fitted.offsetY }
      else this.opts.warn(`The path "${r.name ?? r.id}" could not be converted to a Figma vector.`)
    } else {
      this.resizeFixed(node, r)
    }
    await this.styleShape(node, r)
    this.attach(node, { ...r, x: (r.x ?? 0) + offset.x, y: (r.y ?? 0) + offset.y }, parent)
    return node
  }

  private async note(r: RNode, parent: Container): Promise<SceneNode> {
    const frame = figma.createFrame()
    this.common(frame, r)
    frame.name = r.name ?? 'Note'
    frame.layoutMode = 'VERTICAL'
    frame.paddingTop = frame.paddingBottom = frame.paddingLeft = frame.paddingRight = 12
    frame.cornerRadius = 4
    frame.fills = await toPaints(str(r.color) ?? NOTE_COLOR, this.paintCtx)
    this.resizeFixed(frame, { ...r, width: r.width ?? 200 })
    this.attach(frame, { ...r, width: r.width ?? 200, type: 'frame' }, parent)

    const text = figma.createText()
    text.fontName = await this.opts.fonts.load(UI_FONT)
    text.characters = typeof r.content === 'string' ? r.content : ''
    text.fontSize = 14
    text.fills = [INK]
    frame.appendChild(text)
    text.layoutSizingHorizontal = 'FILL'
    return frame
  }

  private async icon(r: RNode, parent: Container): Promise<SceneNode> {
    const request = iconRequest(r)
    const svg = request ? this.opts.icons[iconKey(request)] : undefined
    const label = request ? `${request.library}/${request.icon}` : 'icon'
    if (!svg) {
      this.opts.warn(`The icon "${label}" could not be downloaded; an empty frame was left in its place.`)
      return this.emptyIcon(r, parent, label)
    }

    const color = asArray<any>(r.fill as any)
      .map(f => parseColor(typeof f === 'string' ? f : f?.type === 'color' ? f.color : null))
      .find(Boolean) ?? { r: 0, g: 0, b: 0, a: 1 }
    const hex = toHex(color)
    const tinted = svg.includes('currentColor')
      ? svg.replace(/currentColor/g, hex)
      : svg.replace(/<svg\b/, `<svg fill="${hex}"`)

    let frame: FrameNode
    try {
      frame = figma.createNodeFromSvg(tinted)
    } catch {
      this.opts.warn(`The icon "${label}" could not be read by Figma; an empty frame was left in its place.`)
      return this.emptyIcon(r, parent, label)
    }
    const width = num(r.width) ?? frame.width
    const height = num(r.height) ?? frame.height
    const scale = Math.min(width / frame.width, height / frame.height)
    if (scale > 0 && Math.abs(scale - 1) > 1e-6) frame.rescale(scale)

    this.common(frame, r)
    frame.name = r.name ?? label
    if (color.a < 1) frame.opacity *= color.a
    frame.effects = toEffects(r.effect, this.opts.warn)
    this.attach(frame, { ...r, width: frame.width, height: frame.height, type: 'icon' }, parent)
    return frame
  }

  private emptyIcon(r: RNode, parent: Container, label: string): SceneNode {
    const frame = figma.createFrame()
    this.common(frame, r)
    frame.name = r.name ?? label
    frame.fills = []
    frame.resizeWithoutConstraints(Math.max(num(r.width) ?? 24, 0.01), Math.max(num(r.height) ?? 24, 0.01))
    this.attach(frame, { ...r, type: 'icon' }, parent)
    return frame
  }

  private placeholderBox(r: RNode, parent: Container, color: RGB): SceneNode {
    const node = figma.createRectangle()
    this.common(node, r)
    this.resizeFixed(node, r)
    node.fills = [{ type: 'SOLID', color, opacity: 0.12 }]
    node.strokes = [{ type: 'SOLID', color }]
    node.dashPattern = [4, 4]
    this.attach(node, r, parent)
    return node
  }

  private async labelledPlaceholder(r: RNode, parent: Container, label: string): Promise<SceneNode> {
    const frame = figma.createFrame()
    this.common(frame, r)
    frame.name = r.name ?? label
    frame.layoutMode = 'VERTICAL'
    frame.primaryAxisAlignItems = 'CENTER'
    frame.counterAxisAlignItems = 'CENTER'
    frame.fills = [{ type: 'SOLID', color: { r: 0.96, g: 0.96, b: 0.96 } }]
    frame.strokes = [MUTED]
    frame.dashPattern = [6, 6]
    frame.clipsContent = true
    this.cornerRadius(frame, r.cornerRadius)
    const sized = { ...r, width: num(r.width) ?? 320, height: num(r.height) ?? 200, type: 'frame' }
    this.resizeFixed(frame, sized)
    this.attach(frame, sized, parent)

    const text = figma.createText()
    text.fontName = await this.opts.fonts.load(UI_FONT)
    text.characters = label
    text.fontSize = 12
    text.fills = [MUTED]
    frame.appendChild(text)
    return frame
  }

  // ── Instances ──────────────────────────────────────────────────────────────

  private async instance(r: RNode, component: ComponentNode, parent: Container): Promise<SceneNode> {
    const instance = component.createInstance()
    this.common(instance, r)
    instance.name = r.name ?? component.name
    const width = parseSizing(r.width)
    const height = parseSizing(r.height)
    if (width.mode === 'fixed' || height.mode === 'fixed') {
      const w = width.mode === 'fixed' ? width.value! : instance.width
      const h = height.mode === 'fixed' ? height.value! : instance.height
      if (Math.abs(w - instance.width) > 0.01 || Math.abs(h - instance.height) > 0.01) {
        attempt(() => instance.resize(Math.max(w, 0.01), Math.max(h, 0.01)))
      }
    }
    this.attach(instance, { ...r, type: 'frame' }, parent)

    // For a wrapped component the pen root corresponds to the layer inside the instance.
    const root: SceneNode = this.wrapped.has(r.$component!) ? instance.children[0] ?? instance : instance
    const complete = await this.applyOverrides(root, r, true)
    if (!complete) {
      this.opts.warn(`Some overrides on the instance "${instance.name}" could not be applied.`)
    }
    return instance
  }

  /** Re-applies overridden properties on an instance's layers. Returns false if anything was rejected. */
  private async applyOverrides(node: SceneNode, r: RNode, isRoot = false): Promise<boolean> {
    let ok = true
    if (r.$ov) {
      try {
        await this.restyle(node, r, isRoot)
      } catch {
        ok = false
      }
    }
    if (OPAQUE_TYPES.has(r.type) || r.$missing !== undefined) return ok

    const penChildren = r.children ?? []
    const figmaChildren = 'children' in node ? node.children : []
    if (penChildren.length !== figmaChildren.length) return penChildren.length === 0 && ok
    for (let i = 0; i < penChildren.length; i++) {
      if (!(await this.applyOverrides(figmaChildren[i], penChildren[i]))) ok = false
    }
    return ok
  }

  private async restyle(node: SceneNode, r: RNode, isRoot: boolean): Promise<void> {
    if (r.enabled !== undefined) node.visible = bool(r.enabled, true)
    const opacity = num(r.opacity)
    if (opacity !== undefined && 'opacity' in node) node.opacity = Math.max(0, Math.min(1, opacity))

    if (node.type === 'TEXT') {
      await this.styleText(node, r)
    } else if (node.type === 'FRAME' || node.type === 'COMPONENT' || node.type === 'INSTANCE') {
      await this.styleFrame(node, r)
    } else if (node.type === 'GROUP') {
      node.effects = toEffects(r.effect, this.opts.warn)
    } else if ('fills' in node) {
      await this.styleShape(node as RectangleNode, r)
    }

    // The instance root was already sized when it was placed.
    if (!isRoot && node.type !== 'TEXT' && 'resize' in node) {
      const w = parseSizing(r.width)
      const h = parseSizing(r.height)
      if (w.mode === 'fixed' || h.mode === 'fixed') {
        attempt(() => node.resize(
          Math.max(w.mode === 'fixed' ? w.value! : node.width, 0.01),
          Math.max(h.mode === 'fixed' ? h.value! : node.height, 0.01),
        ))
      }
    }
  }

  // ── Styling (shared by creation and instance overrides) ────────────────────

  private common(node: SceneNode, r: RNode): void {
    node.name = r.name || r.type
    if (!bool(r.enabled, true)) node.visible = false
    const opacity = num(r.opacity)
    if (opacity !== undefined && 'opacity' in node) node.opacity = Math.max(0, Math.min(1, opacity))
  }

  private async styleShape(node: SceneNode & GeometryMixin & BlendMixin, r: RNode): Promise<void> {
    const box = { width: node.width, height: node.height }
    if (node.type !== 'LINE') node.fills = await toPaints(r.fill, this.paintCtx, box)
    await this.stroke(node, r)
    node.effects = toEffects(r.effect, this.opts.warn)

    if (node.type === 'RECTANGLE') this.cornerRadius(node, r.cornerRadius)
    if (node.type === 'POLYGON') {
      const count = num(r.polygonCount)
      if (count !== undefined) node.pointCount = Math.max(3, Math.round(count))
      const radius = num(r.cornerRadius)
      if (radius !== undefined) node.cornerRadius = Math.max(0, radius)
    }
    if (node.type === 'ELLIPSE' && (r.innerRadius !== undefined || r.startAngle !== undefined || r.sweepAngle !== undefined)) {
      // .pen angles run counter-clockwise from the right; Figma's run clockwise.
      const start = num(r.startAngle) ?? 0
      const sweep = num(r.sweepAngle) ?? 360
      const toRadians = (deg: number) => (-deg * Math.PI) / 180
      node.arcData = {
        startingAngle: toRadians(start),
        endingAngle: toRadians(start + sweep),
        innerRadius: Math.max(0, Math.min(1, num(r.innerRadius) ?? 0)),
      }
    }
  }

  private async styleFrame(frame: FrameNode | ComponentNode | InstanceNode, r: RNode): Promise<void> {
    frame.fills = await toPaints(r.fill, this.paintCtx, { width: frame.width, height: frame.height })
    await this.stroke(frame, r)
    frame.effects = toEffects(r.effect, this.opts.warn)
    this.cornerRadius(frame, r.cornerRadius)
    frame.clipsContent = bool(r.clip, false)

    // Frames lay their children out horizontally unless told otherwise.
    if (r.layout === 'none') {
      frame.layoutMode = 'NONE'
      return
    }
    frame.layoutMode = r.layout === 'vertical' ? 'VERTICAL' : 'HORIZONTAL'
    frame.itemSpacing = num(r.gap) ?? 0
    if ((r as { wrap?: unknown }).wrap === true && frame.layoutMode === 'HORIZONTAL') frame.layoutWrap = 'WRAP'

    const padding = asArray(r.padding).map(p => num(p) ?? 0)
    const [top, right, bottom, left] =
      padding.length === 1 ? [padding[0], padding[0], padding[0], padding[0]]
      : padding.length === 2 ? [padding[0], padding[1], padding[0], padding[1]]
      : padding.length === 4 ? padding
      : [0, 0, 0, 0]
    frame.paddingTop = top
    frame.paddingRight = right
    frame.paddingBottom = bottom
    frame.paddingLeft = left

    // Figma has no space-around; space-between is the closest match.
    frame.primaryAxisAlignItems =
      r.justifyContent === 'center' ? 'CENTER'
      : r.justifyContent === 'end' ? 'MAX'
      : r.justifyContent === 'space_between' || r.justifyContent === 'space_around' ? 'SPACE_BETWEEN'
      : 'MIN'
    frame.counterAxisAlignItems =
      r.alignItems === 'center' ? 'CENTER' : r.alignItems === 'end' ? 'MAX' : 'MIN'
  }

  private async styleText(text: TextNode, r: RNode): Promise<void> {
    text.fontName = await this.opts.fonts.load(textFont(r))
    text.characters = typeof r.content === 'string' ? r.content : r.content === undefined ? '' : String(r.content)

    const fontSize = num(r.fontSize)
    if (fontSize !== undefined) text.fontSize = Math.max(1, fontSize)
    const letterSpacing = num(r.letterSpacing)
    if (letterSpacing !== undefined) text.letterSpacing = { unit: 'PIXELS', value: letterSpacing }
    // lineHeight is a multiple of the font size; absent means the font's own.
    const lineHeight = num(r.lineHeight)
    if (lineHeight !== undefined) text.lineHeight = { unit: 'PERCENT', value: lineHeight * 100 }

    if (r.textAlign) {
      text.textAlignHorizontal = ({ left: 'LEFT', center: 'CENTER', right: 'RIGHT', justify: 'JUSTIFIED' } as const)[r.textAlign] ?? 'LEFT'
    }
    if (r.textAlignVertical) {
      text.textAlignVertical = ({ top: 'TOP', middle: 'CENTER', bottom: 'BOTTOM' } as const)[r.textAlignVertical] ?? 'TOP'
    }
    text.textDecoration = bool(r.underline, false) ? 'UNDERLINE' : bool(r.strikethrough, false) ? 'STRIKETHROUGH' : 'NONE'
    if (str(r.href)) attempt(() => { text.hyperlink = { type: 'URL', value: r.href! } })

    // Width and height only apply once textGrowth says the box is fixed.
    // A fill_container width also needs a wrapping box.
    const width = parseSizing(r.width)
    const height = parseSizing(r.height)
    const growth = r.textGrowth ?? (width.mode === 'fill' ? 'fixed-width' : 'auto')
    if (growth === 'fixed-width-height') {
      text.textAutoResize = 'NONE'
      attempt(() => text.resize(Math.max(width.value ?? text.width, 0.01), Math.max(height.value ?? text.height, 0.01)))
    } else if (growth === 'fixed-width') {
      text.textAutoResize = 'HEIGHT'
      if (width.value !== undefined) attempt(() => text.resize(Math.max(width.value!, 0.01), text.height))
    } else {
      text.textAutoResize = 'WIDTH_AND_HEIGHT'
    }

    if (r.fill !== undefined) text.fills = await toPaints(r.fill, this.paintCtx)
    await this.stroke(text, r)
    text.effects = toEffects(r.effect, this.opts.warn)
  }

  private async stroke(node: SceneNode & GeometryMixin, r: RNode): Promise<void> {
    const paints = await toPaints(r.stroke, this.paintCtx)
    node.strokes = paints
    if (paints.length === 0) return

    const width = r.strokeWidth
    if (width && typeof width === 'object') {
      const sides = [num(width.top) ?? 0, num(width.right) ?? 0, num(width.bottom) ?? 0, num(width.left) ?? 0]
      if ('strokeTopWeight' in node) {
        const n = node as FrameNode
        ;[n.strokeTopWeight, n.strokeRightWeight, n.strokeBottomWeight, n.strokeLeftWeight] = sides
      } else {
        node.strokeWeight = Math.max(...sides)
      }
    } else {
      node.strokeWeight = Math.max(0, num(width) ?? 1)
    }

    const align = r.strokeAlignment
    if (align) {
      attempt(() => { node.strokeAlign = align === 'inner' ? 'INSIDE' : align === 'outer' ? 'OUTSIDE' : 'CENTER' })
    }
    if (r.strokeLinecap) {
      attempt(() => { node.strokeCap = r.strokeLinecap === 'round' ? 'ROUND' : r.strokeLinecap === 'square' ? 'SQUARE' : 'NONE' })
    }
    if (r.strokeLinejoin) {
      attempt(() => { node.strokeJoin = r.strokeLinejoin === 'round' ? 'ROUND' : r.strokeLinejoin === 'bevel' ? 'BEVEL' : 'MITER' })
    }
    if (Array.isArray(r.strokeDash) && r.strokeDash.length > 0) {
      node.dashPattern = r.strokeDash.map(v => Math.max(0, num(v) ?? 0))
    }
  }

  private cornerRadius(node: SceneNode & RectangleCornerMixin & CornerMixin, radius: RNode['cornerRadius']): void {
    if (Array.isArray(radius)) {
      const [tl, tr, br, bl] = radius.map(v => Math.max(0, num(v) ?? 0))
      node.topLeftRadius = tl ?? 0
      node.topRightRadius = tr ?? 0
      node.bottomRightRadius = br ?? 0
      node.bottomLeftRadius = bl ?? 0
    } else {
      const value = num(radius)
      if (value !== undefined) node.cornerRadius = Math.max(0, value)
    }
  }

  // ── Size and position ──────────────────────────────────────────────────────

  /** Applies numeric sizes (and the fallbacks of fill_container(n) / fit_content(n)). */
  private resizeFixed(node: SceneNode & LayoutMixin, r: RNode): void {
    const w = parseSizing(r.width).value
    const h = parseSizing(r.height).value
    if (w === undefined && h === undefined) return
    const width = Math.max(w ?? node.width, 0.01)
    const height = Math.max(h ?? node.height, 0.01)
    if ('resizeWithoutConstraints' in node) node.resizeWithoutConstraints(width, height)
    else (node as Sizable).resize(width, height)
  }

  /** Appends `node` to `parent`, then applies everything that depends on the parent. */
  private attach(node: SceneNode, r: RNode, parent: Container): void {
    if (node.parent !== parent) parent.appendChild(node)
    const flowing = inFlow(r, parent)

    if (hasAutoLayout(parent) && !flowing && 'layoutPositioning' in node) {
      attempt(() => { node.layoutPositioning = 'ABSOLUTE' })
    }
    if ('layoutSizingHorizontal' in node) this.sizing(node as Sizable, r, flowing)

    const rotation = num(r.rotation) ?? 0
    const flipX = bool(r.flipX, false)
    const flipY = bool(r.flipY, false)
    const x = flowing ? node.x : r.x ?? 0
    const y = flowing ? node.y : r.y ?? 0
    if (flipX || flipY) {
      attempt(() => { node.relativeTransform = placement(x, y, rotation, flipX, flipY, node.width, node.height) })
      return
    }
    if (!flowing) {
      node.x = x
      node.y = y
    }
    // Both formats rotate counter-clockwise around the top-left corner.
    if (rotation !== 0 && 'rotation' in node) attempt(() => { node.rotation = rotation })
  }

  /** Maps fill_container / fit_content / fixed onto Figma's layout sizing. */
  private sizing(node: Sizable, r: RNode, flowing: boolean): void {
    const container = hasAutoLayout(node)
    const empty = (r.children?.length ?? 0) === 0
    const apply = (axis: 'layoutSizingHorizontal' | 'layoutSizingVertical', value: unknown) => {
      const sizing = parseSizing(value)
      // A frame without a size fits its content.
      const mode = sizing.mode === 'unset' && FRAME_TYPES.has(r.type) ? 'hug' : sizing.mode
      if (mode === 'fill') {
        if (flowing) attempt(() => { node[axis] = 'FILL' })
      } else if (mode === 'hug') {
        // An empty hugging frame would collapse; keep its fallback size instead.
        if (container) attempt(() => { node[axis] = empty && sizing.value !== undefined ? 'FIXED' : 'HUG' })
      } else if (mode === 'fixed' && (container || flowing) && node.type !== 'TEXT') {
        attempt(() => { node[axis] = 'FIXED' })
      }
    }
    apply('layoutSizingHorizontal', r.width)
    apply('layoutSizingVertical', r.height)
  }
}
