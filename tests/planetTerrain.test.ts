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

test('desert dunes stop at the edge of a shallow lake', () => {
  const atlas = { planet, frame: at(4695) }
  for (let x = -120; x <= 480; x += 24) {
    const bed = planetSample(atlas, x, -240)
    assert.ok(bed.lakeBank < -1)
    assert.ok(bed.lake && bed.dune === 0)
  }
  assert.ok(planetSample(atlas, 480, 480).dune > 0)
})

test('tributaries leave the receiving lake open and its bed submerged', () => {
  // Three rivers meet inside this lake on the seed 458 test globe.
  const lake = 34064, frame = at(lake)
  const atlas = { planet, frame }
  const basin = { planet: { ...planet, flow: new Float32Array(planet.flow.length) }, frame }
  for (let z = -144; z <= 144; z += 24) {
    for (let x = -144; x <= 144; x += 24) {
      const bed = planetSample(basin, x, z)
      const inlet = planetSample(atlas, x, z)
      assert.ok(bed.water - bed.h > 6)
      assert.ok(inlet.lake && inlet.h <= bed.h && inlet.water === bed.water, `lakebed changed at ${x}, ${z}`)
    }
  }
})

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
