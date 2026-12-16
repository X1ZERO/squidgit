import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zoomAction, zoomPercent } from '../src/shared/zoomKeys.ts'

const k = (key: string, code: string, mods: { control?: boolean; meta?: boolean; alt?: boolean } = {}) => ({
  type: 'keyDown',
  key,
  code,
  control: !!mods.control,
  meta: !!mods.meta,
  alt: !!mods.alt
})

test('Ctrl + / - / 0 on Windows and Linux', () => {
  for (const pf of ['win32', 'linux']) {
    assert.equal(zoomAction(k('=', 'Equal', { control: true }), pf), 'in') // Ctrl + =
    assert.equal(zoomAction(k('+', 'Equal', { control: true }), pf), 'in') // Ctrl + Shift + =
    assert.equal(zoomAction(k('+', 'NumpadAdd', { control: true }), pf), 'in')
    assert.equal(zoomAction(k('-', 'Minus', { control: true }), pf), 'out')
    assert.equal(zoomAction(k('-', 'NumpadSubtract', { control: true }), pf), 'out')
    assert.equal(zoomAction(k('0', 'Digit0', { control: true }), pf), 'reset')
    assert.equal(zoomAction(k('=', 'Equal'), pf), null) // no modifier
    assert.equal(zoomAction(k('=', 'Equal', { meta: true }), pf), null) // Windows key isn't zoom
  }
})

test('Cmd + / - / 0 on macOS, Ctrl does nothing there', () => {
  assert.equal(zoomAction(k('=', 'Equal', { meta: true }), 'darwin'), 'in')
  assert.equal(zoomAction(k('+', 'Equal', { meta: true }), 'darwin'), 'in')
  assert.equal(zoomAction(k('-', 'Minus', { meta: true }), 'darwin'), 'out')
  assert.equal(zoomAction(k('0', 'Digit0', { meta: true }), 'darwin'), 'reset')
  assert.equal(zoomAction(k('=', 'Equal', { control: true }), 'darwin'), null)
})

test('Thai keyboard layout: physical keys still zoom', () => {
  // Kedmanee: the "=" key types ช and the "-" key types ข
  assert.equal(zoomAction(k('ช', 'Equal', { control: true }), 'win32'), 'in')
  assert.equal(zoomAction(k('ข', 'Minus', { control: true }), 'win32'), 'out')
  assert.equal(zoomAction(k('ช', 'Equal', { meta: true }), 'darwin'), 'in')
  assert.equal(zoomAction(k('ข', 'Minus', { meta: true }), 'darwin'), 'out')
})

test('Alt combinations and key-up are ignored; percent steps', () => {
  assert.equal(zoomAction(k('=', 'Equal', { control: true, alt: true }), 'win32'), null)
  assert.equal(zoomAction({ ...k('=', 'Equal', { control: true }), type: 'keyUp' }, 'win32'), null)
  assert.deepEqual([-1, 0, 0.5, 1].map(zoomPercent), [83, 100, 110, 120])
})
