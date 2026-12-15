import assert from 'node:assert/strict'
import { test } from 'node:test'
import { frameAt } from '../src/chart.ts'
import { Flight, input } from '../src/flight.ts'
import { generatePlanet } from '../src/geology.ts'
import { contact, landingHint } from '../src/landing.ts'
import { sphere } from '../src/sphere.ts'
import { createWorld } from '../src/terrain.ts'

test('a touchdown on polar ice supports the wheels with less braking than dry ground', () => {
  const planet = generatePlanet(458, sphere(16))
  const arrive = (pole: boolean, bed: number) => {
    const frame = frameAt(pole ? [0, 1, 0] : [0, 0, 1])
    const world = createWorld(planet.seed, 0, { planet, frame })
    // Keep sea level at zero and move only the bed or the latitude.
    world.h.fill(bed)
    const f = new Flight(world, 'approach', 'raptor', { x: 0, z: 0, y: Math.max(0, bed), heading: 0 })
    const hit = contact(world, f)
    const hint = landingHint(f, hit)
    f.y = hit.height + 0.01
    for (let i = 0; i < 120; i++) f.advance(world, 1 / 120, { ...input, brake: true })
    return { f, hint }
  }
  const ice = arrive(true, -20)
  const dry = arrive(true, 20)
  const warm = arrive(false, -20)
  assert.match(ice.hint, /Ice/)
  assert.equal(ice.f.status, 'landed')
  assert.equal(dry.f.status, 'landed')
  assert.ok(ice.f.speed > dry.f.speed + 1)
  assert.equal(warm.f.reason, 'Water impact')
  assert.equal(warm.f.impact?.effect, 'splash')
})
