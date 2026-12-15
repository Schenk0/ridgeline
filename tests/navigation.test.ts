import { test } from 'node:test'
import assert from 'node:assert/strict'
import { navigation } from '../src/map.ts'
import { createWorld, size } from '../src/terrain.ts'

test('waypoints keep their world position and point the short way around the compass', () => {
  const point = { x: size, z: -size }
  const plane = { x: 0, z: 1200, originX: size, originZ: -size, heading: (359 * Math.PI) / 180 }
  const route = navigation(plane, point)
  assert.equal(route.label, 'Waypoint · 000° · 1.20 km')
  assert.ok(route.turn !== undefined && Math.abs(route.turn - 1) < 1e-6)
  assert.equal(route.runways, '')
  plane.z = 0
  assert.equal(navigation(plane, point).turn, undefined)
})

test('a runway waypoint shows both headings within 10 km', () => {
  const airport = createWorld(11).airports.nearest(0, 0)
  const point = { x: airport.x, z: airport.z, airport }
  const plane = { x: 0, z: 10001, originX: airport.x, originZ: airport.z, heading: 0 }
  assert.equal(navigation(plane, point).runways, '')
  plane.z = 10000
  const route = navigation(plane, point)
  assert.equal(route.label, airport.name + ' · 000° · 10.00 km')
  const heading = Math.round((airport.heading * 180) / Math.PI) % 360
  const angles = route.runways.match(/\d{3}(?=°)/g)?.map(Number)
  assert.deepEqual(angles, [heading, (heading + 180) % 360])
})
