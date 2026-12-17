import { test } from 'node:test'
import assert from 'node:assert/strict'
import { luminance, paletteVars, PRESETS, sanitizePalette } from '../src/shared/palette.ts'

test('only valid colours are kept', () => {
  assert.deepEqual(sanitizePalette({ accent: '#3B82F6', bg: 'red', panel: '#12345', text: 7, extra: '#000000' }), { accent: '#3b82f6' })
  assert.deepEqual(sanitizePalette(null), {})
  assert.deepEqual(sanitizePalette('x'), {})
})

test('an empty palette changes nothing', () => {
  assert.deepEqual(paletteVars({}), {})
})

test('an accent sets the accent family and a readable label colour', () => {
  const v = paletteVars({ accent: '#3b82f6' })
  assert.equal(v['--accent'], '#3b82f6')
  for (const k of ['--accent-hover', '--accent-dim', '--accent-text', '--sel-bg', '--hover']) assert.ok(v[k]?.startsWith('color-mix('), k)
  assert.equal(v['--on-accent'], '#ffffff') // white text on a mid blue
  assert.equal(paletteVars({ accent: '#f5d90a' })['--on-accent'], '#1d1a33') // dark text on yellow
  assert.equal(v['--bg'], undefined) // the rest stays with the theme
})

test('panel and text colours derive their shades', () => {
  const v = paletteVars({ bg: '#101418', panel: '#1a2028', text: '#e6edf3' })
  assert.equal(v['--bg'], '#101418')
  assert.equal(v['--bg2'], '#1a2028')
  assert.equal(v['--text'], '#e6edf3')
  assert.match(v['--line'], /#1a2028 84%, #e6edf3/)
  assert.match(v['--muted'], /#e6edf3 62%, #1a2028/)
})

test('luminance and presets', () => {
  assert.equal(luminance('#000000'), 0)
  assert.equal(luminance('#ffffff'), 1)
  assert.equal(PRESETS[0].id, 'lavender')
  assert.deepEqual(PRESETS[0].palette, {}) // the default look
})
