import { test } from 'node:test'
import assert from 'node:assert/strict'
import { REVEAL_ZONE, showTrafficLights } from '../src/shared/trafficLights.ts'

const win = { x: 200, y: 100, width: 1440, height: 900 }

test('buttons show only while the pointer is in the top-left corner', () => {
  assert.equal(showTrafficLights({ x: 200, y: 100 }, win), true) // the corner itself
  assert.equal(showTrafficLights({ x: 230, y: 125 }, win), true) // over the buttons
  assert.equal(showTrafficLights({ x: 200 + REVEAL_ZONE.width - 1, y: 100 + REVEAL_ZONE.height - 1 }, win), true)
})

test('buttons hide everywhere else, including outside the window', () => {
  assert.equal(showTrafficLights({ x: 200 + REVEAL_ZONE.width, y: 110 }, win), false) // right of the corner
  assert.equal(showTrafficLights({ x: 210, y: 100 + REVEAL_ZONE.height }, win), false) // below it
  assert.equal(showTrafficLights({ x: 199, y: 110 }, win), false) // left of the window
  assert.equal(showTrafficLights({ x: 210, y: 99 }, win), false) // above the window
  assert.equal(showTrafficLights({ x: 900, y: 600 }, win), false)
})
