import { test } from 'node:test'
import assert from 'node:assert/strict'
import { direction, frameAt, project } from '../src/chart.ts'
import { generatePlanet } from '../src/geology.ts'
import { startingFrame } from '../src/planetSites.ts'
import { planetSample } from '../src/planetTerrain.ts'
import { cellAt, sphere } from '../src/sphere.ts'
import { bake, createWorld, generateDistant, generatePage, pageRegion, pageRows } from '../src/terrain.ts'

const grid = sphere(80)
const planet = generatePlanet(458, grid)
const at = (i: number) => frameAt([grid.x[i], grid.y[i], grid.z[i]])

test('a river waters its low floodplain while the surrounding steppe stays dry', () => {
  const n = grid.area.length, i = cellAt(grid.size, 0, 0, 1)
  const river = {
    ...planet, moisture: new Float32Array(n).fill(0.15), bedrock: new Uint8Array(n),
    height: new Float32Array(n).fill(540).fill(280, i - 1, i + 2),
    flow: new Float32Array(n).fill(2000, i - 1, i + 2), receiver: new Int32Array(n).fill(-1),
    drift: new Float32Array(n * 3), lakeDepth: new Float32Array(n), relief: new Float32Array(n),
  }
  river.receiver.set([i, i + 1], i - 1)
  const atlas = { planet: river, frame: at(i) }
  const bank = planetSample(atlas, 0, 168), plain = planetSample(atlas, 0, 480)
  assert.ok(bank.h > bank.water && bank.wet > 0.5 && bank.dry < 0.1)
  assert.ok(plain.wet < 0.25 && plain.dry > 0.7)
})

test('desert dunes rise above the basin floor and stop at a shallow lake', () => {
  const n = grid.area.length, i = cellAt(grid.size, 0, 0, -1)
  // A shallow lake and level, dry ground spanning the antimeridian.
  const desert = {
    ...planet, moisture: new Float32Array(n).fill(0.06), bedrock: new Uint8Array(n),
    height: new Float32Array(n).fill(228).fill(204, i, i + 1),
    lakeDepth: new Float32Array(n).fill(6, i, i + 1),
    flow: new Float32Array(n), relief: new Float32Array(n),
  }
  const atlas = { planet: desert, frame: at(i) }
  for (let x = -120; x <= 480; x += 24) {
    const bed = planetSample(atlas, x, -240)
    assert.ok(bed.lakeBank < -1)
    assert.ok(bed.lake && bed.dune === 0)
  }
  // Cross multiple dune crests and follow the ground into the lake.
  const threshold = 228 + 25
  let crests = 0, previous = planetSample(atlas, -24000, -240).h
  for (let x = -24000 + 24; x <= 0; x += 24) {
    const { h, dune } = planetSample(atlas, x, -240)
    if (h > threshold && previous <= threshold) {
      assert.ok(dune > 0)
      crests++
    }
    assert.ok(Math.abs(h - previous) < 24, `abrupt step at ${x}`)
    previous = h
  }
  assert.ok(crests >= 3, `only ${crests} dunes taller than 25 m`)
})

test('tributaries leave the receiving lake open and its bed submerged', () => {
  // Tributaries meet inside this lake on the seed 458 test globe.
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
