import { test } from 'node:test'
import assert from 'node:assert/strict'
import { closest, orbitalSpan, pointerOffset, rad, viewingAngles } from '../src/planetCamera.ts'
import { radius } from '../src/sphere.ts'

test('ordinary zoom tilts continuously to eye level while the map stays overhead', () => {
  let previous = 0
  for (let span = 2 * orbitalSpan; span > closest; span *= .99) {
    const { tilt } = viewingAngles(span, true, 0, 0)
    if (span >= orbitalSpan) assert.equal(tilt, 0)
    assert.ok(tilt >= previous && tilt - previous < rad)
    previous = tilt
    const map = viewingAngles(span, false, 20, 1)
    assert.equal(map.tilt, 0)
    assert.equal(map.bearing, 0)
  }
  assert.ok(previous > 85 * rad)
})

test('zoom offsets rotate with the camera and stay finite above the horizon', () => {
  const span = 8000, r = radius * 1000
  const east = { tilt: Math.PI / 3, bearing: Math.PI / 2 }
  const [x, y] = pointerOffset(.25, 0, span, east)
  assert.ok(Math.abs(x) < 1e-10)
  assert.ok(Math.abs(y * r + span / 4) < 1e-6)
  const [ahead, across] = pointerOffset(0, .5, span, east)
  assert.ok(ahead > 0 && ahead * r <= 2 * span)
  assert.ok(Math.abs(across) < 1e-10)
  const ground = viewingAngles(closest, true, 12, Math.PI)
  assert.equal(Math.hypot(...pointerOffset(.2, .4, closest, ground)), 0)
})
