/**
 * A small stand-in for the Figma plugin API, enough to run the importer in
 * Node. It records what the builder does and enforces the rules that are easy
 * to get wrong: layout sizing preconditions, the vector path grammar, fonts
 * being loaded before text is edited, and non-zero sizes.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const loadedFonts = new Set<string>()
const fontId = (f: { family: string; style: string }) => `${f.family}/${f.style}`
const AVAILABLE = ['Inter/Regular', 'Inter/Medium', 'Inter/Semi Bold', 'Inter/Bold', 'Inter/Italic']

export class FakeNode {
  [key: string]: any
  name = ''
  x = 0
  y = 0
  width = 100
  height = 100
  visible = true
  opacity = 1
  rotation = 0
  parent: FakeNode | null = null
  children: FakeNode[] = []
  fills: any[] = []
  strokes: any[] = []
  effects: any[] = []
  layoutMode = 'NONE'
  layoutPositioning = 'AUTO'
  characters = ''
  mainComponent: FakeNode | null = null
  private sizing = { h: 'FIXED', v: 'FIXED' }
  private paths: any[] = []
  private font = { family: 'Inter', style: 'Regular' }
  constructor(public type: string) {
    if (['FRAME', 'COMPONENT', 'RECTANGLE'].includes(type)) {
      this.strokeTopWeight = this.strokeRightWeight = this.strokeBottomWeight = this.strokeLeftWeight = 1
    }
  }

  appendChild(child: FakeNode) {
    child.detach()
    this.children.push(child)
    child.parent = this
  }

  insertChild(index: number, child: FakeNode) {
    child.detach()
    this.children.splice(index, 0, child)
    child.parent = this
  }

  private detach() {
    if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this)
    this.parent = null
  }

  remove() {
    this.detach()
  }

  resize(w: number, h: number) {
    const minHeight = this.type === 'LINE' ? 0 : 0.01
    if (!(w >= 0.01) || !(h >= minHeight)) throw new Error(`resize(${w}, ${h}) on ${this.type}`)
    this.width = w
    this.height = h
  }

  resizeWithoutConstraints(w: number, h: number) {
    this.resize(w, h)
  }

  rescale(scale: number) {
    this.resize(this.width * scale, this.height * scale)
  }

  get absoluteBoundingBox() {
    return { x: this.x, y: this.y, width: this.width, height: this.height }
  }

  private setSizing(axis: 'h' | 'v', value: string) {
    const parentHasLayout = !!this.parent && this.parent.layoutMode !== 'NONE'
    if (value === 'FILL' && !(parentHasLayout && this.layoutPositioning !== 'ABSOLUTE')) {
      throw new Error('FILL needs an auto-layout parent')
    }
    if (value === 'HUG' && this.layoutMode === 'NONE' && this.type !== 'TEXT') {
      throw new Error('HUG needs auto layout')
    }
    this.sizing[axis] = value
  }

  get layoutSizingHorizontal() { return this.sizing.h }
  set layoutSizingHorizontal(v: string) { this.setSizing('h', v) }
  get layoutSizingVertical() { return this.sizing.v }
  set layoutSizingVertical(v: string) { this.setSizing('v', v) }

  get vectorPaths() { return this.paths }
  set vectorPaths(paths: any[]) {
    for (const path of paths) {
      if (!/^(?:[MLQCZ](?: -?\d+(?:\.\d+)?(?:e-?\d+)?)*(?: |$))+$/.test(path.data)) {
        throw new Error(`Invalid vector path: ${path.data}`)
      }
    }
    this.paths = paths
  }

  get fontName() { return this.font }
  set fontName(font: { family: string; style: string }) {
    if (!loadedFonts.has(fontId(font))) throw new Error(`Font not loaded: ${fontId(font)}`)
    this.font = font
  }

  createInstance(): FakeNode {
    const copy = (node: FakeNode, type = node.type): FakeNode => {
      const out = new FakeNode(type)
      for (const [key, value] of Object.entries(node)) {
        if (key !== 'parent' && key !== 'children' && key !== 'type') out[key] = value
      }
      out.sizing = { ...node.sizing }
      out.paths = node.paths
      out.font = node.font
      for (const child of node.children) {
        const c = copy(child)
        c.parent = out
        out.children.push(c)
      }
      return out
    }
    const instance = copy(this, 'INSTANCE')
    instance.mainComponent = this
    return instance
  }

  loadAsync() { return Promise.resolve() }
  getSizeAsync() { return Promise.resolve({ width: 100, height: 100 }) }
}

export function installFakeFigma() {
  loadedFonts.clear()
  const root = new FakeNode('DOCUMENT')
  const create = (type: string, init: Partial<FakeNode> = {}) => () => Object.assign(new FakeNode(type), init)
  const created = { svg: [] as string[], sets: [] as FakeNode[] }

  const figma = {
    root,
    created,
    createPage: () => {
      const page = new FakeNode('PAGE')
      root.appendChild(page)
      return page
    },
    createFrame: create('FRAME'),
    createComponent: create('COMPONENT'),
    createRectangle: create('RECTANGLE'),
    createEllipse: create('ELLIPSE'),
    createPolygon: create('POLYGON'),
    createLine: create('LINE', { height: 0 }),
    createVector: create('VECTOR'),
    createText: create('TEXT', { width: 10, height: 10 }),
    createNodeFromSvg: (svg: string) => {
      if (!svg.includes('<svg')) throw new Error('Invalid SVG')
      created.svg.push(svg)
      return Object.assign(new FakeNode('FRAME'), { width: 24, height: 24 })
    },
    createImage: () => ({ hash: 'hash', getSizeAsync: () => Promise.resolve({ width: 200, height: 100 }) }),
    group: (nodes: FakeNode[], parent: FakeNode, index?: number) => {
      if (nodes.length === 0) throw new Error('Cannot group nothing')
      const group = new FakeNode('GROUP')
      group.x = Math.min(...nodes.map(n => n.x))
      group.y = Math.min(...nodes.map(n => n.y))
      parent.insertChild(index ?? parent.children.length, group)
      nodes.forEach(n => group.appendChild(n))
      return group
    },
    combineAsVariants: (nodes: FakeNode[], parent: FakeNode) => {
      const set = new FakeNode('COMPONENT_SET')
      parent.appendChild(set)
      nodes.forEach(n => set.appendChild(n))
      created.sets.push(set)
      return set
    },
    loadFontAsync: (font: { family: string; style: string }) => {
      if (!AVAILABLE.includes(fontId(font))) return Promise.reject(new Error('No such font'))
      loadedFonts.add(fontId(font))
      return Promise.resolve()
    },
    listAvailableFontsAsync: () => Promise.resolve(AVAILABLE.map(id => {
      const [family, style] = id.split('/')
      return { fontName: { family, style } }
    })),
    setCurrentPageAsync: () => Promise.resolve(),
    viewport: { scrollAndZoomIntoView: () => {} },
  }
  ;(globalThis as any).figma = figma
  return figma
}

/** Depth-first list of a node and everything under it. */
export function flatten(node: FakeNode): FakeNode[] {
  return [node, ...node.children.flatMap(flatten)]
}
