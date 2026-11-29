import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { DoneMessage, PluginMessage } from '../shared/messages'
import { parsePenText } from '../src/core/normalize'
import { runFontScan, runImport } from '../src/plugin/importer'
import { FakeNode, flatten, installFakeFigma } from './fakeFigma'

async function importDocument(document: unknown, extra: { images?: Record<string, string>; icons?: Record<string, string> } = {}) {
  const figma = installFakeFigma()
  const ids = (document as any).children.flatMap((c: any) => (c.type === 'page' ? c.children.map((n: any) => n.id) : [c.id]))
  const progress: PluginMessage[] = []
  const result: DoneMessage = await runImport({
    type: 'IMPORT', fileName: 'design.pen', document, selectedIds: ids,
    images: extra.images ?? {}, icons: extra.icons ?? {}, fontMappings: {},
  }, m => progress.push(m))
  const page = (name: string) => figma.root.children.find(p => p.name === name) as FakeNode
  return { figma, result, progress, page }
}

const doc = (children: unknown[], extra: object = {}) => ({ version: '2.26', children: [{ type: 'page', id: 'p', children }], ...extra })

test('the bundled sample imports without errors', async () => {
  const raw = parsePenText(readFileSync('figma-plugin-images/editable', 'utf8'))
  const pencil = readFileSync('figma-plugin-images/images/pencil.png').toString('base64')
  const { result, page, progress } = await importDocument(raw, { images: { 'images/pencil.png': `data:image/png;base64,${pencil}` } })
  assert.equal(result.screensImported, 5)
  assert.deepEqual(result.pageNames, ['design'])
  assert.deepEqual(result.warnings, [])

  const design = page('design')
  const all = flatten(design)
  assert.equal(all.filter(n => n.type === 'VECTOR').length, 37)
  assert.ok(all.filter(n => n.type === 'VECTOR').every(n => n.vectorPaths.length === 1))
  assert.equal(all.length - 1, 370, 'one Figma node per .pen node')

  // Canvas positions are kept.
  assert.deepEqual(design.children.map(n => [n.x, n.y]).slice(0, 2), [[-1, 0], [300, 0]])

  // A frame without an explicit layout is a horizontal auto-layout frame.
  const logos = all.find(n => n.name === 'logosRow')!
  assert.deepEqual([logos.layoutMode, logos.itemSpacing, logos.primaryAxisAlignItems, logos.counterAxisAlignItems], ['HORIZONTAL', 80, 'CENTER', 'CENTER'])

  // The old stroke object became paint + weight + alignment.
  const card = all.find(n => n.name === 'Glass Card')!
  assert.deepEqual([card.strokes.length, card.strokeWeight, card.strokeAlign], [1, 1.5, 'INSIDE'])
  assert.equal(card.fills.length, 2)
  assert.deepEqual(card.effects.map((e: any) => e.type), ['BACKGROUND_BLUR', 'DROP_SHADOW', 'DROP_SHADOW'])

  assert.equal(progress.at(-1)?.type, 'PROGRESS')
})

test('layout, sizing and shapes', async () => {
  const { page, result } = await importDocument(doc([
    { id: 'screen', type: 'frame', x: 40, y: 60, width: 400, height: 'fit_content', layout: 'vertical', gap: 12, padding: [8, 16], children: [
      { id: 'fill', type: 'rectangle', width: 'fill_container', height: 20, fill: { type: 'color', color: '#FF0000' } },
      { id: 'abs', type: 'ellipse', layoutPosition: 'absolute', x: 5, y: 6, width: 10, height: 10, innerRadius: 0.5, startAngle: 0, sweepAngle: 90 },
      { id: 'copy', type: 'text', content: 'Hello', width: 'fill_container', fontWeight: '700', underline: true, fill: '#111111' },
      { id: 'hidden', type: 'rectangle', enabled: false, rotation: 30, width: 10, height: 10, stroke: '#000000', strokeWidth: { top: 2 }, strokeAlignment: 'outer' },
      { id: 'free', type: 'frame', layout: 'none', children: [{ id: 'dot', type: 'rectangle', x: 30, y: 40, width: 10, height: 10 }] },
      { id: 'grp', type: 'group', x: 100, y: 100, children: [{ id: 'g1', type: 'rectangle', x: 5, y: 5, width: 10, height: 10 }] },
    ] },
  ]))
  assert.deepEqual(result.warnings, [])
  const screen = page('design').children[0]
  assert.deepEqual([screen.x, screen.y, screen.layoutMode, screen.itemSpacing], [40, 60, 'VERTICAL', 12])
  assert.deepEqual([screen.paddingTop, screen.paddingLeft], [8, 16])
  assert.deepEqual([screen.layoutSizingHorizontal, screen.layoutSizingVertical], ['FIXED', 'HUG'])

  const [fill, abs, copy, hidden, free, grp] = screen.children
  assert.equal(fill.layoutSizingHorizontal, 'FILL')
  assert.deepEqual([abs.layoutPositioning, abs.x, abs.y], ['ABSOLUTE', 5, 6])
  assert.equal(abs.arcData.innerRadius, 0.5)
  assert.ok(abs.arcData.endingAngle < 0, 'counter-clockwise sweeps are negative in Figma')
  assert.deepEqual([copy.characters, copy.fontName.style, copy.textDecoration, copy.textAutoResize, copy.layoutSizingHorizontal], ['Hello', 'Bold', 'UNDERLINE', 'HEIGHT', 'FILL'])
  assert.deepEqual([hidden.visible, hidden.rotation, hidden.strokeTopWeight, hidden.strokeLeftWeight, hidden.strokeAlign], [false, 30, 2, 0, 'OUTSIDE'])
  assert.deepEqual([free.layoutMode, free.width, free.height], ['NONE', 40, 50], 'free-form frames are sized to their content')
  assert.deepEqual([grp.type, grp.children.length], ['GROUP', 1])
})

const button = {
  id: 'round-button', type: 'frame', name: 'Button', reusable: true, x: 0, y: 500, cornerRadius: 9999, fill: '#EEEEEE',
  children: [{ id: 'label', type: 'text', content: 'Submit', fill: '#000000' }],
}

test('components, instances and overrides', async () => {
  const { page, result, figma } = await importDocument(doc([
    button,
    { id: 'alert', type: 'frame', name: 'Alert', reusable: true, layout: 'vertical', children: [
      { id: 'message', type: 'text', content: 'This is an alert!' },
      { id: 'ok', type: 'ref', ref: 'round-button', descendants: { label: { content: 'OK' } } },
    ] },
    { id: 'save', type: 'ref', ref: 'alert', x: 900, y: 10, fill: '#FF0000', descendants: { message: { content: 'Save?' }, 'ok/label': { content: 'Save', fill: '#FFFFFF' } } },
    { id: 'swapped', type: 'ref', ref: 'round-button', descendants: { label: { type: 'rectangle', width: 5, height: 5 } } },
    { id: 'lost', type: 'ref', ref: 'nowhere', width: 30, height: 30 },
  ]))
  assert.equal(result.componentsCreated, 2)

  const components = page('⚙ Pencil Components').children
  assert.deepEqual(components.map(c => [c.type, c.name]), [['COMPONENT', 'Button'], ['COMPONENT', 'Alert']])
  assert.equal(components[0].children[0].characters, 'Submit', 'the main component is untouched')
  assert.equal(components[1].children[1].type, 'INSTANCE', 'components nest instances of other components')
  assert.equal(components[1].children[1].children[0].characters, 'OK')

  const [definition, , save, swapped, lost] = page('design').children
  assert.deepEqual([definition.type, definition.x, definition.y], ['INSTANCE', 0, 500], 'a definition on the canvas becomes an instance')

  assert.deepEqual([save.type, save.x, save.y, save.fills[0].color.g], ['INSTANCE', 900, 10, 0])
  assert.equal(save.children[0].characters, 'Save?')
  const nestedLabel = save.children[1].children[0]
  assert.deepEqual([save.children[1].type, nestedLabel.characters, nestedLabel.fills[0].color.r], ['INSTANCE', 'Save', 1])

  assert.deepEqual([swapped.type, swapped.children[0].type], ['FRAME', 'RECTANGLE'], 'a replaced layer detaches the instance')
  assert.equal(lost.type, 'RECTANGLE')
  assert.equal(result.warnings.length, 1)
  assert.match(result.warnings[0], /"nowhere" was not found/)
  assert.equal(figma.created.sets.length, 0)
})

test('variants become a component set', async () => {
  const { page, figma } = await importDocument(doc([
    { id: 'btn', type: 'variants', name: 'Button', reusable: { size: ['sm', 'lg'] }, children: [
      { id: 'sm', type: 'frame', reusable: { size: 'sm' }, width: 40, height: 20 },
      { id: 'lg', type: 'frame', reusable: { size: 'lg' }, width: 80, height: 40 },
    ] },
    { id: 'use', type: 'ref', ref: 'btn', variant: { size: 'lg' } },
  ]))
  const [set] = figma.created.sets
  assert.deepEqual([set.name, set.children.map(c => c.name)], ['Button', ['size=sm', 'size=lg']])
  const use = page('design').children[1]
  assert.deepEqual([use.type, use.mainComponent?.name, use.width], ['INSTANCE', 'size=lg', 80])
})

test('images, icons and things Figma cannot show', async () => {
  const png = 'data:image/png;base64,iVBORw0KGgo='
  const { page, result, figma } = await importDocument(doc([
    { id: 'a', type: 'rectangle', width: 200, height: 200, fill: [
      { type: 'image', url: './hero.png', mode: 'stretch' },
      { type: 'image', url: './crop.png', transform: [2, 0, 0, 1, -1, 0] },
      { type: 'image', url: './missing.png' },
      { type: 'mesh_gradient', columns: 2, rows: 1, colors: ['#000000', '#FFFFFF'] },
    ] },
    { id: 'b', type: 'icon', library: 'lucide', icon: 'check', width: 48, height: 48, fill: '#FF0000' },
    { id: 'c', type: 'icon', library: 'lucide', icon: 'nope' },
    { id: 'd', type: 'note', content: 'Remember' },
    { id: 'e', type: 'browser', url: 'https://example.com', width: 300, height: 200 },
    { id: 'f', type: 'hologram' },
  ]), {
    images: { './hero.png': png, './crop.png': png },
    icons: { 'lucide/check/400': '<svg stroke="currentColor"><path d="M0 0"/></svg>' },
  })
  const [a, b, c, d, e] = page('design').children
  assert.deepEqual(a.fills.map((f: any) => f.scaleMode ?? f.type), ['CROP', 'CROP', 'SOLID', 'SOLID'])
  // The right half of a 2:1 image is square, so it covers a square node exactly.
  assert.deepEqual(a.fills[1].imageTransform, [[0.5, 0, 0.5], [0, 1, 0]])
  assert.deepEqual([b.width, b.height], [48, 48])
  assert.match(figma.created.svg[0], /stroke="#ff0000"/)
  assert.deepEqual([c.type, c.children.length], ['FRAME', 0])
  assert.equal(d.children[0].characters, 'Remember')
  assert.equal(e.children[0].characters, 'Browser · https://example.com')
  assert.equal(page('design').children.length, 5, 'unknown types are skipped')
  assert.equal(result.warnings.length, 5)
})

test('font scan reports missing fonts with suggestions', async () => {
  installFakeFigma()
  const entries = await runFontScan(doc([
    { id: 't1', type: 'text', content: 'a', fontFamily: 'Inter', fontWeight: '500' },
    { id: 't2', type: 'text', content: 'b', fontFamily: 'Funnel Sans', fontWeight: 'bold' },
  ]), ['t1', 't2'])
  assert.deepEqual(entries.map(e => e.available), [true, false])
  assert.deepEqual(entries[1].suggestions, [{ family: 'Inter', style: 'Bold' }])
})

test('missing fonts fall back and are reported once', async () => {
  const { page, result } = await importDocument(doc([
    { id: 't1', type: 'text', content: 'a', fontFamily: 'Funnel Sans', fontWeight: 'bold' },
    { id: 't2', type: 'text', content: 'b', fontFamily: 'Funnel Sans', fontWeight: '700' },
  ]))
  assert.deepEqual(page('design').children.map(n => n.fontName), [{ family: 'Inter', style: 'Bold' }, { family: 'Inter', style: 'Bold' }])
  assert.deepEqual(result.fontWarnings, [{ original: { family: 'Funnel Sans', style: 'Bold' }, substituted: { family: 'Inter', style: 'Bold' } }])
})
