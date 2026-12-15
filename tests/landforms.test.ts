import { test } from 'node:test'
import assert from 'node:assert/strict'
import { drain } from '../src/drainage.ts'
import { bankSide, bends } from '../src/meanders.ts'
import { carveIce, localRelief, oceanMask, remnants } from '../src/landforms.ts'
import { cellAt, sphere } from '../src/sphere.ts'

test('a below-sea basin behind a sill fills as a lake until a channel reaches the sea', () => {
  const bed = Float32Array.of(-3200, -20, 120, -180)
  const neighbors = Int32Array.from({ length: 32 }, (_, k) => {
    const i = Math.floor(k / 8)
    return Math.max(0, Math.min(3, i + (k % 2 ? 1 : -1)))
  })
  const ocean = oceanMask(bed, neighbors)
  assert.deepEqual([...ocean], [1, 1, 0, 0])
  const { lakeDepth } = drain(bed, neighbors, new Float32Array(4).fill(1), {
    ocean, moisture: new Float32Array(4).fill(0.5), erodibility: new Float32Array(4).fill(1),
  })
  assert.ok(Math.abs(bed[3] + lakeDepth[3] - bed[2]) < 0.001)
  bed[2] = -1
  assert.deepEqual([...oceanMask(bed, neighbors)], [1, 1, 1, 1])
})

test('resistant beds survive on divides but leave the main valley and lake floor open', () => {
  const grid = sphere(64)
  grid.area.fill(4)
  const center = cellAt(grid.size, 0, 0, 1)
  const at = (x: number, z: number) => center + x + z * grid.size
  const height = new Float32Array(grid.area.length).fill(-3000)
  const cover = new Float32Array(height.length)
  for (let z = -10; z <= 10; z++) {
    for (let x = -10; x <= 10; x++) {
      height[at(x, z)] = 200 - 3 * z + 12 * Math.min(Math.abs(x), 10 - Math.abs(x))
      cover[at(x, z)] = 100
    }
  }
  height[at(8, -5)] = 40
  remnants(grid, height, cover)
  assert.equal(cover[at(8, -5)], 0)
  assert.equal(cover[at(0, 4)], 0)
  assert.ok(cover[at(1, 4)] < cover[at(5, 4)])
  assert.ok(cover[at(5, 4)] > 50)
})

test('snow supply and rock strength control whether ice can cut a coastal valley', () => {
  const grid = sphere(80)
  const i = cellAt(grid.size, 0, 1, 0)
  function trough(moisture: number, erodibility: number) {
    const bed = new Float32Array(grid.area.length).fill(-3000)
    bed[i] = 1050
    const rain = new Float32Array(bed.length).fill(moisture)
    const rock = new Float32Array(bed.length).fill(erodibility)
    carveIce(grid, bed, rain, rock)
    return bed[i]
  }
  assert.equal(trough(0, 1), 1050)
  assert.ok(trough(1, 0.4) > 0)
  assert.ok(trough(1, 1.4) < 0)
})

test('local relief spans face edges and uses the lake surface and the sea surface', () => {
  const grid = sphere(160)
  const i = cellAt(grid.size, 1, 0, 1)
  const across = grid.neighbors[8 * i]
  assert.notEqual(Math.floor(i / grid.size ** 2), Math.floor(across / grid.size ** 2))
  const bed = new Float32Array(grid.area.length).fill(-3500)
  const depth = new Float32Array(bed.length)
  bed[i] = 20
  bed[across] = -100
  depth[across] = 150
  assert.equal(localRelief(grid, bed, depth)[i], 50)
})

test('a bend migrates outward on soft banks and stops at a cliff', () => {
  const grid = sphere(160)
  const { size, area } = grid
  const i = cellAt(size, 0, 0, 1)
  // On the +Z face the stream comes from the west and turns north.
  const west = i - 1, north = i - size, outer = i + size + 1, inner = i - size - 1
  const height = new Float32Array(area.length).fill(100)
  height[west] = 101
  height[north] = 99
  const receiver = new Int32Array(area.length).fill(-1)
  receiver[west] = i
  receiver[i] = north
  const runoff = new Float32Array(area.length).fill(220)
  const rock = new Float32Array(area.length).fill(1.4)
  const migrate = () => bends(grid, height, rock, receiver, Int32Array.of(i, west), runoff)
  const drift = migrate()
  assert.ok(bankSide(grid, drift, i, outer) > 0.9)
  assert.ok(bankSide(grid, drift, i, inner) < -0.9)
  height[outer] = 400
  assert.equal(bankSide(grid, migrate(), i, outer), 0)
})

test('ice spreads across an open slope instead of cutting alternating slots a cell apart', () => {
  const grid = sphere(320)
  const { size, area } = grid
  const bed = new Float32Array(area.length).fill(-3000)
  const center = 2 * size ** 2 + size * (size + 1) / 2
  // A polar ramp with shallow undulations. Neighboring columns drain
  // toward the same coast, with no intervening mountain divides.
  for (let y = -26; y <= 7; y++) {
    for (let x = -24; x <= 24; x++) {
      bed[center + y * size + x] = 445 - 55 * y + 10 * Math.sin(x * 1.52 + y * 0.5) + 17 * Math.cos(x * 0.79 + y * 0.27)
    }
  }
  const cut = carveIce(grid, bed, new Float32Array(area.length).fill(0.78), new Float32Array(area.length).fill(1.2))
  let jump = 0, peak = 0
  for (let y = -14; y <= 6; y++) {
    for (let x = -13; x <= 14; x++) {
      const i = center + y * size + x
      peak = Math.max(peak, cut[i])
      jump = Math.max(jump, Math.abs(cut[i] - cut[i - 1]))
    }
  }
  assert.ok(peak > 100)
  assert.ok(jump < 300, `neighboring ice cuts differ by ${Math.round(jump)} m`)
})
