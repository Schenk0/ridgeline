import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anchorGlobe, closest, orbitalSpan, pointerOffset, rad, viewingAngles, zoomCenter } from '../src/planetCamera.ts'
import { orientation, unproject } from '../src/globe.ts'
import { radius } from '../src/sphere.ts'

test('the geology viewer can tilt continuously to eye level or stay overhead', () => {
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

test('the point under the cursor survives a tilted descent across the date line', () => {
  const x = .23, y = -.12, heading = .4
  const point = (lon: number, lat: number, span: number) =>
    unproject(orientation(lon, lat), ...pointerOffset(x, y, span, viewingAngles(span, true, 0, heading)))!
  const start = Math.PI - .01
  const before = point(start, .65, orbitalSpan)
  const { lon, lat } = zoomCenter(start, .65, orbitalSpan, 10500, x, y, true, 0, heading)
  assert.ok(lon < 0)
  const after = point(lon, lat, 10500)
  before.forEach((v, i) => assert.ok(Math.abs(v - after[i]) < 1e-10))
})

test('flight map picking stays anchored from the limb to a street across the date line', () => {
  let lon = Math.PI - .04, lat = .18
  const x = .22, y = -.07
  const r = radius * 1000
  let span = 4 * r
  const pick = () => unproject(orientation(lon, lat), x * span / r, y * span / r)!
  const start = pick()
  for (const next of [300000, orbitalSpan, 32000, 8000, 1200, closest]) {
    const target = anchorGlobe(lon, lat, x * span / r, y * span / r, x * next / r, y * next / r)
    lon = target.lon
    lat = target.lat
    span = next
    const end = pick()
    assert.ok(lon < 0)
    start.forEach((v, i) => assert.ok(Math.abs(v - end[i]) < 1e-10))
  }
})
