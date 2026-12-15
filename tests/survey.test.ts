import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mat4, vec3 } from 'gl-matrix'
import { MapCamera, navigation } from '../src/map.ts'
import { SurveyCamera } from '../src/survey.ts'
import { cell, createWorld, size, tile } from '../src/terrain.ts'

const flat = createWorld(11)
flat.h.fill(240)

test('map zoom keeps the pointer on the same terrain across cache boundaries', () => {
  const camera = new MapCamera(size - 1, -2 * size)
  camera.width = 1280
  camera.height = 800
  const landmark = () => {
    const offset = camera.offset(0.35, -0.17)
    return [camera.x + offset.x, camera.z + offset.z]
  }
  const [x, z] = landmark()
  for (const factor of [0.001, 1e6, 0.18]) {
    camera.zoom(factor, 0.35, -0.17)
    const [u, v] = landmark()
    assert.ok(Math.hypot(x - u, z - v) < 1e-6)
    assert.equal(camera.wide, factor === 1e6)
    if (camera.wide) {
      assert.equal(camera.span, 100000)
      continue
    }
    assert.ok(camera.needs({ x: Math.floor(x / (tile * cell)), z: Math.floor(z / (tile * cell)) }))
    assert.ok(!camera.needs({ x: 0, z: 0 }))
  }
})

test('zoom keeps the selected ground point fixed through rotation and a world wrap', () => {
  const camera = new SurveyCamera(size / 2 - 1, -size * 2)
  const eye = vec3.create(),
    view = mat4.create()
  camera.yaw = 0.38
  camera.update(flat, eye, view)
  const point = () => {
    const offset = camera.offset(0.27, -0.11)
    return [camera.x + offset.x, camera.z + offset.z]
  }
  const [x, z] = point()
  camera.zoom(0.4, 0.27, -0.11, flat)
  camera.update(flat, eye, view)
  const [newX, newZ] = point()
  assert.equal(camera.originX, size)
  assert.ok(Math.hypot(x - newX, z - newZ) < 0.25)
})

test('vertical inspection stays upright at both zoom limits', () => {
  const camera = new SurveyCamera(0, 0)
  const eye = vec3.create(),
    view = mat4.create()
  camera.tilt = 90
  for (const [factor, distance] of [
    [0.0001, 2.5],
    [1e6, 10000],
  ]) {
    camera.zoom(factor)
    camera.update(flat, eye, view)
    assert.equal(eye[1], 240 + distance)
    const target = vec3.transformMat4(vec3.create(), [0, 240, 0], view)
    assert.ok(vec3.distance(target, [0, 0, -distance]) < 0.001)
    assert.ok(camera.offset(0, -0.2).z < 0)
  }
})

test('waypoints keep their world position and point the short way around the compass', () => {
  const view = new MapCamera(size, -size)
  view.width = 1280
  const point = view.destination(flat)
  view.x += 5000
  const plane = { x: 0, z: 1200, originX: size, originZ: -size, heading: (359 * Math.PI) / 180 }
  const route = navigation(plane, point)
  assert.equal(route.label, 'Waypoint · 000° · 1.20 km')
  assert.ok(route.turn !== undefined && Math.abs(route.turn - 1) < 1e-6)
  assert.equal(route.runways, '')
  plane.z = 0
  assert.equal(navigation(plane, point).turn, undefined)
})

test('selecting a runway targets its center and shows both headings within 10 km', () => {
  const airport = flat.airports.nearest(0, 0)
  const view = new MapCamera(airport.x - 400 * airport.sin, airport.z + 400 * airport.cos)
  view.width = 1280
  const point = view.destination(flat)
  assert.deepEqual(point, { x: airport.x, z: airport.z, airport })
  const plane = { x: 0, z: 10001, originX: airport.x, originZ: airport.z, heading: 0 }
  assert.equal(navigation(plane, point).runways, '')
  plane.z = 10000
  const route = navigation(plane, point)
  assert.equal(route.label, airport.name + ' · 000° · 10.00 km')
  const heading = Math.round((airport.heading * 180) / Math.PI) % 360
  const angles = route.runways.match(/\d{3}(?=°)/g)?.map(Number)
  assert.deepEqual(angles, [heading, (heading + 180) % 360])
})
