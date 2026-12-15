import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approachStart, localPoint, runwayPair } from '../src/airports.ts'
import { convergence, direction, frameAt, project } from '../src/chart.ts'
import { Flight, input } from '../src/flight.ts'
import { plant } from '../src/forest.ts'
import { generatePlanet } from '../src/geology.ts'
import { airfields, planetAirports, startingFrame, valleyCourse } from '../src/planetSites.ts'
import { cellAt, sphere } from '../src/sphere.ts'
import { createWorld, generatePage } from '../src/terrain.ts'

const planet = generatePlanet(458, sphere(80))

test('moving and rotating a chart preserves the runway and its practice approach', () => {
  const fields = airfields(planet)
  assert.equal(new Set(fields.map((a) => a.name)).size, fields.length)
  const origin = startingFrame(planet, 'runway')
  const home = planetAirports({ planet, frame: origin }).nearest(0, 0, 1600)
  assert.ok(home.halfLength >= 800 && Math.hypot(home.x, home.z) < 1e-6)

  const frame = frameAt(direction(origin, 18000, 25000), 2.4)
  const airports = planetAirports({ planet, frame })
  const { x, z } = project(frame, direction(origin, home.x, home.z))
  const a = airports.nearest(x, z)
  assert.equal(a.name, home.name)
  assert.equal(a.y, home.y)
  assert.equal(runwayPair(a), runwayPair(home))
  assert.ok(Math.abs(a.heading + convergence(frame, x, z) - home.heading) < 1e-9)
  const final = approachStart(a)
  assert.equal(airports.at(final.x, final.z), a)
  assert.ok(airports.nearby(final.x, final.z, 3000).includes(a))
})

test('the valley departure points along a connected downstream course', () => {
  const frame = startingFrame(planet, 'valley')
  const route = valleyCourse({ planet, frame })
  assert.ok(route.length >= 2 && route[0].z < 0 && Math.abs(route[0].x) < 1e-6)
  const cell = (x: number, z: number) => cellAt(planet.grid.size, ...direction(frame, x, z))
  let previous = cell(0, 0)
  for (const { x, z } of route) {
    const next = cell(x, z)
    assert.equal(next, planet.receiver[previous])
    previous = next
  }
})

test('all aircraft can take off and land on the graded planetary runway', () => {
  const frame = startingFrame(planet, 'runway')
  const world = createWorld(planet.seed, 220000, { planet, frame })
  // Load just the runway and approaches, with the usual trees and erosion.
  for (let z = -2; z < 2; z++) {
    for (let x = -2; x < 2; x++) {
      generatePage(world, { x, z })
      plant(world, { x, z })
    }
  }
  const site = world.airports.nearest(0, 0)
  const power = { ...input, throttle: 1 }
  const rotate = { ...power, pitch: 1 }
  for (const kind of ['cub', 'raptor', 'blackbird'] as const) {
    const f = new Flight(world, 'runway', kind)
    for (let i = 0; i < 30 * 120 && f.status === 'landed'; i++)
      f.advance(world, 1 / 120, f.speed < f.takeoffSpeed ? power : rotate)
    assert.equal(f.status, 'flying', kind)
    assert.ok(Math.abs(localPoint(site, f.x, f.z).aft) < site.halfLength)

    const approach = new Flight(world, 'approach', kind)
    for (let i = 0; i < 25 * 120 && approach.status === 'flying'; i++) approach.advance(world, 1 / 120)
    assert.equal(approach.status, 'landed', kind)
    const { across, aft } = localPoint(site, approach.x, approach.z)
    assert.ok(Math.abs(across) < site.halfWidth && Math.abs(aft) < site.halfLength)
  }
})
