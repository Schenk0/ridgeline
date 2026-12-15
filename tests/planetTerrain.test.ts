import { test } from 'node:test'
import assert from 'node:assert/strict'
import { direction, frameAt, project } from '../src/chart.ts'
import { generatePlanet } from '../src/geology.ts'
import { startingFrame } from '../src/planetSites.ts'
import { planetSample } from '../src/planetTerrain.ts'
import { sphere } from '../src/sphere.ts'
import { bake, createWorld, generateDistant, generatePage, pageRegion, pageRows } from '../src/terrain.ts'

const grid = sphere(80)
const planet = generatePlanet(458, grid)
const at = (i: number) => frameAt([grid.x[i], grid.y[i], grid.z[i]])

test('a relocated chart sees the same lake surface and river as the planet', () => {
  const i = planet.lakeDepth.indexOf(Math.max(...planet.lakeDepth))
  const center = at(i)
  const frame = frameAt(direction(center, 23000, 36000), 1.8)
  const { x, z } = project(frame, direction(center, 0, 0))
  const basin = planetSample({ planet, frame }, x, z)
  assert.ok(basin.lake && basin.h < basin.water)
  assert.ok(Math.abs(basin.water - planet.height[i] - planet.lakeDepth[i]) < 0.01)
  const valley = planetSample({ planet, frame: startingFrame(planet, 'valley') }, 0, 0)
  assert.ok(!valley.lake && valley.water > valley.h && valley.riverBank < 0)
})

test('interleaved chart loads preserve the summit and match the distant mesh and water', () => {
  const i = planet.height.indexOf(Math.max(...planet.height))
  const high = createWorld(planet.seed, 220000, { planet, frame: at(i) })
  const low = createWorld(planet.seed, 220000, { planet, frame: startingFrame(planet, 'runway') })
  const page = { x: 0, z: 0 }
  generatePage(high, page)
  const before = high.h.slice(0, 64)
  const a = pageRows(high, page), b = pageRows(low, page)
  while (!a.next().done) b.next()
  assert.deepEqual(high.h.slice(0, 64), before)
  assert.ok(Math.abs(high.initial[0] - planet.height[i]) < 100)
  generateDistant(high, page)
  bake(high, pageRegion(page))
  const unpack = (data: Uint8Array) => (data[0] * 256 + data[1]) / 8
  assert.ok(Math.abs(unpack(high.pixels) - 256 - high.h[0]) <= 1 / 16)
  assert.ok(Math.abs(unpack(high.far) - 256 - high.initial[0]) <= 1 / 16)
  assert.ok(Math.abs(unpack(high.farWater) - high.water[0]) <= 1 / 16)
  assert.equal(unpack(high.geography), unpack(high.farWater))
})
