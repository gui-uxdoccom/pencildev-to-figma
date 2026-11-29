import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { gradientTransform, invert, multiply } from '../src/core/affine'
import { collectAssets, listScreens } from '../src/core/assets'
import { parseColor } from '../src/core/color'
import { normalizeDocument, parsePenText, versionStatus } from '../src/core/normalize'
import { Resolver, RNode } from '../src/core/resolve'
import { fitPath, parsePath, pathBounds } from '../src/core/svgPath'
import { fontStyleCandidates, parseFontWeight, parseSizing } from '../src/core/values'

const page = (children: unknown[], extra: object = {}) =>
  normalizeDocument({ version: '2.26', children: [{ type: 'page', id: 'p', children }], ...extra })

const resolve = (children: unknown[], extra: object = {}) => {
  const resolver = new Resolver(page(children, extra))
  return { resolver, nodes: resolver.pages()[0].children }
}

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`)

// ── Values ───────────────────────────────────────────────────────────────────

test('colours', () => {
  assert.deepEqual(parseColor('#fff'), { r: 1, g: 1, b: 1, a: 1 })
  assert.deepEqual(parseColor('#FF000080'), { r: 1, g: 0, b: 0, a: 128 / 255 })
  assert.equal(parseColor('$missing'), null)
})

test('sizing and fonts', () => {
  assert.deepEqual(parseSizing(120), { mode: 'fixed', value: 120 })
  assert.deepEqual(parseSizing('fill_container'), { mode: 'fill', value: undefined })
  assert.deepEqual(parseSizing('fit_content(600)'), { mode: 'hug', value: 600 })
  assert.deepEqual(parseSizing('$unknown'), { mode: 'unset' })
  assert.equal(parseFontWeight('600'), 600)
  assert.equal(parseFontWeight('semi-bold'), 600)
  assert.equal(fontStyleCandidates(400, true)[0], 'Italic')
  assert.equal(fontStyleCandidates(700, true)[0], 'Bold Italic')
})

test('gradient pointing down runs top to bottom', () => {
  // Figma's own transform for a vertical top-to-bottom gradient.
  const m = gradientTransform('linear', 180, 0.5, 0.5, 1, 1)
  const expected = [[0, 1, 0], [-1, 0, 1]]
  m.forEach((row, i) => row.forEach((v, j) => close(v, expected[i][j])))
})

test('matrix inverse', () => {
  const m = [[2, 0, -1], [0, 1, 0]] as [[number, number, number], [number, number, number]]
  const id = multiply(m, invert(m)!)
  ;[[1, 0, 0], [0, 1, 0]].forEach((row, i) => row.forEach((v, j) => close(id[i][j], v)))
})

// ── Paths ────────────────────────────────────────────────────────────────────

test('relative commands become absolute', () => {
  const segments = parsePath('M0 12l28 0m-8-8l8 8-8 8')
  assert.deepEqual(segments.map(s => s.cmd).join(''), 'MLMLL')
  assert.deepEqual(segments[4].p, [20, 20])
  assert.deepEqual(pathBounds(segments), { x: 0, y: 4, width: 28, height: 16 })
})

test('shorthand curves, H/V and compact arc flags', () => {
  const segments = parsePath('M10 10h10v10H10zM0 0a5 5 0 0110 0s1 1 2 2t3 3')
  assert.ok(segments.every(s => 'MLQCZ'.includes(s.cmd)))
  const semicircle = pathBounds(parsePath('M0 0a5 5 0 0110 0'))!
  close(semicircle.y, -5)
  close(semicircle.width, 10)
})

test('geometry is stretched over the node box', () => {
  const fitted = fitPath('M10 10 L30 10 L30 20 Z', 100, 50)!
  assert.equal(fitted.data, 'M 0 0 L 100 0 L 100 50 Z')
  assert.equal(fitted.offsetX, 0)

  // With a viewBox the path only occupies its share of the box.
  const boxed = fitPath('M12 12 L24 24', 48, 48, [0, 0, 24, 24])!
  assert.equal(boxed.data, 'M 0 0 L 24 24')
  assert.equal(boxed.offsetX, 24)
  assert.equal(boxed.width, 24)
})

// ── Documents ────────────────────────────────────────────────────────────────

test('comments are accepted', () => {
  assert.deepEqual(parsePenText('{ "a": "// not a comment", /* x */ "b": 1 // tail\n}'), { a: '// not a comment', b: 1 })
})

test('version status', () => {
  assert.equal(versionStatus('2.26'), 'current')
  assert.equal(versionStatus('2.9'), 'older')
  assert.equal(versionStatus('3.0'), 'newer')
  assert.equal(versionStatus(undefined), 'unknown')
})

test('legacy documents are upgraded', () => {
  const doc = normalizeDocument({
    version: '2.10',
    children: [{
      id: 'a', type: 'frame', visible: false, justifyContent: 'space-between', alignItems: 'flex-start',
      stroke: { align: 'inside', thickness: 2, fill: '#000', cap: 'round', dashPattern: [2, 2] },
      effects: [{ type: 'inner-shadow', x: 1, y: 2, blur: 3 }],
      fill: { type: 'image', url: './a.png', mode: 'fit' },
      children: [
        { id: 'b', type: 'icon_font', iconFontFamily: 'lucide', iconFontName: 'check', size: 16 },
        { id: 'c', type: 'path', d: 'M0 0L1 1', windingRule: 'evenodd' },
        { id: 'd', type: 'text', textDecoration: 'underline' },
      ],
    }],
  })
  assert.equal(doc.children[0].type, 'page')
  const a = doc.children[0].children![0]
  assert.equal(a.enabled, false)
  assert.equal(a.justifyContent, 'space_between')
  assert.equal(a.alignItems, 'start')
  assert.equal(a.stroke, '#000')
  assert.equal(a.strokeWidth, 2)
  assert.equal(a.strokeAlignment, 'inner')
  assert.equal(a.strokeLinecap, 'round')
  assert.deepEqual(a.strokeDash, [2, 2])
  assert.deepEqual(a.effect, [{ type: 'shadow', shadowType: 'inner', blur: 3, offset: { x: 1, y: 2 } }])
  assert.equal((a.fill as { mode: string }).mode, 'contain')
  const [b, c, d] = a.children!
  assert.deepEqual([b.type, b.library, b.icon, b.width], ['icon', 'lucide', 'check', 16])
  assert.deepEqual([c.geometry, c.fillRule], ['M0 0L1 1', 'evenodd'])
  assert.equal(d.underline, true)
})

test('current documents pass through unchanged', () => {
  const node = { id: 'a', type: 'rectangle', stroke: ['#000', { type: 'color', color: '#fff' }], strokeWidth: { top: 1 } }
  assert.deepEqual(page([node]).children[0].children, [node])
})

// ── Variables and themes ─────────────────────────────────────────────────────

const themed = {
  themes: { mode: ['light', 'dark'], spacing: ['regular', 'condensed'] },
  variables: {
    bg: { type: 'color', value: [{ value: '#FFFFFF', theme: { mode: 'light' } }, { value: '#000000', theme: { mode: 'dark' } }] },
    title: { type: 'number', value: [{ value: 72, theme: { spacing: 'regular' } }, { value: 36, theme: { spacing: 'condensed' } }] },
    alias: { type: 'color', value: '$bg' },
    gap: { type: 'number', value: 8 },
  },
}

test('variables follow the theme of their subtree', () => {
  const { nodes } = resolve([
    { id: 'light', type: 'frame', fill: '$bg', gap: '$gap', children: [{ id: 't1', type: 'text', fontSize: '$title', content: '$5 off' }] },
    { id: 'dark', type: 'frame', theme: { mode: 'dark', spacing: 'condensed' }, fill: ['$alias'], children: [{ id: 't2', type: 'text', fontSize: '$title' }] },
  ], themed)
  assert.equal(nodes[0].fill, '#FFFFFF')
  assert.equal(nodes[0].gap, 8)
  assert.equal(nodes[0].children![0].fontSize, 72)
  assert.equal(nodes[0].children![0].content, '$5 off', 'text that merely starts with $ is left alone')
  assert.deepEqual(nodes[1].fill, ['#000000'])
  assert.equal(nodes[1].children![0].fontSize, 36)
})

// ── Components ───────────────────────────────────────────────────────────────

const button = {
  id: 'round-button', type: 'frame', reusable: true, x: 500, y: 500, cornerRadius: 9999,
  children: [{ id: 'label', type: 'text', content: 'Submit', fill: '#000000' }],
}
const alert = {
  id: 'alert', type: 'frame', reusable: true,
  children: [
    { id: 'message', type: 'text', content: 'This is an alert!' },
    { id: 'ok-button', type: 'ref', ref: 'round-button', descendants: { label: { content: 'OK' } } },
    { id: 'cancel-button', type: 'ref', ref: 'round-button', descendants: { label: { content: 'Cancel' } } },
  ],
}

test('instances inherit, override and stay linked', () => {
  const { resolver, nodes } = resolve([
    button,
    { id: 'red', type: 'ref', ref: 'round-button', x: 10, y: 20, fill: '#FF0000', descendants: { label: { content: 'Cancel', fill: '#FFFFFF' } } },
  ])
  const [definition, red] = nodes
  assert.equal(definition.$component, 'round-button', 'the definition site becomes an instance too')
  assert.equal(definition.x, 500)

  assert.equal(red.$component, 'round-button')
  assert.equal(red.$detached, false)
  assert.deepEqual([red.id, red.x, red.y, red.fill, red.cornerRadius], ['red', 10, 20, '#FF0000', 9999])
  assert.equal(red.$ov, true)
  assert.deepEqual([red.children![0].content, red.children![0].fill, red.children![0].$ov], ['Cancel', '#FFFFFF', true])

  const def = resolver.component('round-button')!
  assert.equal(def.node.children![0].content, 'Submit', 'overrides never leak into the component')
  assert.equal(def.node.x, undefined)
  assert.deepEqual(resolver.componentOrder(nodes).map(d => d.id), ['round-button'])
})

test('nested instances are addressed with id paths', () => {
  const { resolver, nodes } = resolve([
    button, alert,
    { id: 'save', type: 'ref', ref: 'alert', descendants: {
      message: { content: 'Save?' },
      'ok-button/label': { content: 'Save' },
      'cancel-button/label': { fill: '#FF0000' },
    } },
  ])
  const save = nodes[2]
  assert.equal(save.$detached, false)
  const [message, ok, cancel] = save.children!
  assert.equal(message.content, 'Save?')
  assert.deepEqual([ok.$component, ok.$detached, ok.children![0].content], ['round-button', false, 'Save'])
  assert.deepEqual([cancel.children![0].content, cancel.children![0].fill], ['Cancel', '#FF0000'], 'outer overrides merge with the inner ones')
  assert.deepEqual(resolver.componentOrder(nodes).map(d => d.id), ['round-button', 'alert'], 'dependencies first')
})

test('structural overrides detach the instance', () => {
  const { nodes } = resolve([
    button,
    { id: 'replaced', type: 'ref', ref: 'round-button', descendants: { label: { id: 'icon', type: 'icon', library: 'lucide', icon: 'check' } } },
    { id: 'refilled', type: 'ref', ref: 'round-button', descendants: { label: { children: [] } } },
    { id: 'icon-button', type: 'ref', ref: 'round-button', reusable: true, descendants: { label: { type: 'icon', icon: 'x' } } },
    { id: 'uses-icon-button', type: 'ref', ref: 'icon-button' },
  ])
  assert.equal(nodes[1].$detached, true)
  assert.equal(nodes[1].children![0].type, 'icon')
  assert.equal(nodes[2].$detached, true)
  assert.deepEqual([nodes[3].$component, nodes[3].$detached], ['icon-button', false], 'a reusable ref is its own component')
  assert.deepEqual([nodes[4].$component, nodes[4].$detached, nodes[4].children![0].type], ['icon-button', false, 'icon'])
})

test('an instance under another theme is detached so its colours are right', () => {
  const { nodes } = resolve([
    { id: 'card', type: 'frame', reusable: true, fill: '$bg' },
    { id: 'same', type: 'ref', ref: 'card' },
    { id: 'dark', type: 'frame', theme: { mode: 'dark' }, children: [{ id: 'inner', type: 'ref', ref: 'card' }] },
  ], themed)
  assert.deepEqual([nodes[1].$detached, nodes[1].fill], [false, '#FFFFFF'])
  const inner = nodes[2].children![0]
  assert.deepEqual([inner.$detached, inner.fill], [true, '#000000'])
})

test('variants are selected by axis values', () => {
  const { resolver, nodes } = resolve([
    { id: 'btn', type: 'variants', name: 'Button', reusable: { size: ['sm', 'lg'], tone: ['plain', 'loud'] }, children: [
      { id: 'sm', type: 'frame', reusable: { size: 'sm' }, width: 10 },
      { id: 'lg-loud', type: 'frame', reusable: { size: 'lg', tone: 'loud' }, width: 30 },
      { id: 'lg', type: 'frame', reusable: { size: 'lg' }, width: 20 },
    ] },
    { id: 'a', type: 'ref', ref: 'btn' },
    { id: 'b', type: 'ref', ref: 'btn', variant: { size: 'lg' } },
    { id: 'c', type: 'ref', ref: 'btn', variant: { size: 'lg', tone: 'loud' } },
  ])
  assert.deepEqual(nodes.slice(1).map(n => n.$component), ['sm', 'lg', 'lg-loud'])
  assert.deepEqual(resolver.component('lg')!.variantOf, { id: 'btn', name: 'Button', props: { size: 'lg', tone: 'plain' } })
  assert.equal(nodes[0].children![0].$component, 'sm')
})

test('missing and self-referencing components become placeholders', () => {
  const { resolver, nodes } = resolve([
    { id: 'gone', type: 'ref', ref: 'nope', width: 40 },
    { id: 'loop', type: 'frame', reusable: true, children: [{ id: 'again', type: 'ref', ref: 'loop' }] },
  ])
  assert.deepEqual([nodes[0].$missing, nodes[0].width], ['nope', 40])
  assert.equal(nodes[1].children![0].$missing, 'loop')
  assert.equal(resolver.warnings.size, 2)
})

// ── The sample file shipped with the repository (format 2.10) ────────────────

test('the bundled sample resolves cleanly', () => {
  const raw = parsePenText(readFileSync('figma-plugin-images/editable', 'utf8'))
  const resolver = new Resolver(normalizeDocument(raw))
  const pages = resolver.pages()
  const screens = listScreens(pages)
  assert.equal(screens.length, 5)
  assert.equal(screens[1].name, 'Plugin Thumbnail 1920x1080')
  assert.deepEqual([screens[1].width, screens[1].height], [1920, 1080])
  assert.equal(resolver.warnings.size, 0)

  const assets = collectAssets(pages[0].children)
  assert.ok(assets.fonts.length > 0)

  const walk = (n: RNode, visit: (n: RNode) => void) => { visit(n); n.children?.forEach(c => walk(c, visit)) }
  let paths = 0
  pages[0].children.forEach(root => walk(root, n => {
    assert.ok(!('visible' in n) && (typeof n.stroke !== 'object' || Array.isArray(n.stroke) || 'type' in (n.stroke as object)))
    if (n.type === 'path') {
      paths++
      assert.ok(fitPath(n.geometry!, n.width as number, n.height as number), `path ${n.id} converts`)
    }
  }))
  assert.equal(paths, 37)
})
