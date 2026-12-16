import { test } from 'node:test'
import assert from 'node:assert/strict'
import { drain, route } from '../src/drainage.ts'
import { sphere } from '../src/sphere.ts'

// Repeat edges to exercise the duplicate neighbors at cube corners.
function mesh(edges: number[][]) {
  return Int32Array.from(edges.flatMap((row) => Array.from({ length: 8 }, (_, d) => row[d] ?? row[0])))
}

test('a flat basin drains over its lower pass without raising the basin floor', () => {
  const height = Float32Array.of(0, 620, 130, 130, 220, -900)
  const neighbors = mesh([[1], [0, 2], [1, 3], [2, 4], [3, 5], [4]])
  const { receiver, flow, erosion, lakeDepth } = drain(height, neighbors, Float32Array.of(1, 1, 1, 2, 4, 1))
  assert.deepEqual([...receiver], [-1, 0, 3, 4, 5, -1])
  assert.deepEqual([...flow], [1, 1, 1, 3, 7, 7])
  assert.equal(height[2], 130)
  assert.equal(height[3], 130)
  assert.equal(height[5], -900)
  assert.ok(erosion[4] > 0 && height[4] > 0)
  const depth = height[4] - 130
  assert.deepEqual([...lakeDepth], [0, 0, depth, depth, 0, 0])
})

test('water stays level or falls downstream over uneven lake beds after incision', () => {
  const height = Float32Array.of(0, 620, 130, 0.02, 220, -900)
  const neighbors = mesh([[1], [0, 2], [1, 3], [2, 4], [3, 5], [4]])
  const { receiver, lakeDepth } = drain(height, neighbors, Float32Array.of(1, 1, 1, 2, 4, 1))
  const surface = (i: number) => height[i] + lakeDepth[i]
  for (let i = 1; i <= 4; i++) assert.ok(surface(i) >= surface(receiver[i]))
  assert.ok(Math.abs(surface(2) - height[4]) < 0.001)
})

test('a steeper cardinal path beats a deeper diagonal and tributaries deepen its channel', () => {
  const height = Float32Array.of(-2400, 100, 120, 200, 6000, 6000)
  const neighbors = mesh([[1, 2], [0, 0, 0, 0, 3], [0, 3], [2, 4, 5, 2, 1], [3], [3]])
  const { receiver, flow, erosion } = drain(height, neighbors, new Float32Array(6).fill(1))
  assert.equal(receiver[3], 2)
  assert.equal(flow[0], 5)
  assert.ok(erosion[2] / 120 > erosion[1] / 100)
  assert.equal(erosion[4], 300)
  assert.equal(height[4], 5700)
  for (let i = 1; i < height.length; i++) assert.ok(height[i] > Math.max(0, height[receiver[i]]))
})

test('a dry globe routes a plateau to a single inland outlet without cycles', () => {
  const height = Float32Array.of(200, 200, 200, 140)
  const neighbors = mesh([[1, 3], [0, 2], [1, 3], [0, 2]])
  const { receiver, flow } = drain(height, neighbors, Float32Array.of(1, 1, 2, 2))
  assert.equal(receiver[3], -1)
  assert.equal(flow[3], 6)
})

test('a lake traps the incoming sediment volume without raising its spillway', () => {
  const height = Float32Array.of(0, 180, 25, 240)
  const neighbors = mesh([[1], [0, 2], [1, 3], [2]])
  const area = Float32Array.of(1, 2, 4, 1)
  const { order } = route(height, neighbors, area)
  assert.deepEqual([...order], [1, 2, 3])
  assert.deepEqual([...height], [0, 180, 25, 240])

  const { erosion, deposition, lakeDepth } = drain(height, neighbors, area)
  assert.ok(deposition[2] > 0)
  assert.equal(deposition[2] * area[2], erosion[3] * area[3])
  assert.equal(deposition[1], 0)
  assert.ok(Math.abs(height[2] + lakeDepth[2] - height[1]) < 0.001)
})

test('a large river widens the low bank and deposits there without burying a cliff', () => {
  // A steep tributary reaches a plain with a low bank (4) and a cliff (5).
  const edges = [[1], [0, 2], [1, 3, 4, 5], [2], [2], [2]]
  const bed = [-900, 21, 30, 1400, 49, 900]
  for (let i = 6; i < 50; i++) {
    const downstream = i === 6 ? 3 : i - 1
    edges[downstream].push(i)
    edges.push([downstream])
    bed.push(1500 + (i - 6) * 60)
  }
  const height = Float32Array.from(bed)
  const area = new Float32Array(bed.length).fill(3)
  area[4] = 1
  const { erosion, deposition, receiver, sedimentOut } = drain(height, mesh(edges), area)
  assert.ok(deposition[4] > 0 && deposition[4] < deposition[2])
  assert.ok(height[4] - height[2] < bed[4] - bed[2])
  assert.equal(deposition[5], 0)
  assert.equal(height[0], bed[0])
  let removed = 0, deposited = 0
  for (let i = 1; i < height.length; i++) {
    assert.ok(height[i] > height[receiver[i]])
    assert.ok(Math.abs(height[i] - (bed[i] - erosion[i] + deposition[i])) < 0.001)
    removed += erosion[i] * area[i]
    deposited += deposition[i] * area[i]
  }
  assert.ok(sedimentOut[3] > erosion[3] * area[3])
  assert.ok(Math.abs(removed - deposited - sedimentOut[0]) < 0.001)
})

test('a lake changes outlets when the softer divide wears below the harder one', () => {
  const height = Float32Array.of(0, 100, 10, 101)
  const neighbors = mesh([[1, 3], [0, 2], [1, 3], [0, 2]])
  const { lakeDepth, receiver } = drain(height, neighbors, new Float32Array(4).fill(1), {
    ocean: Uint8Array.of(1, 0, 0, 0),
    moisture: new Float32Array(4).fill(0.5),
    erodibility: Float32Array.of(1, 0.38, 1, 1.45),
  })
  assert.ok(height[3] < height[1])
  assert.equal(receiver[2], 3)
  assert.ok(Math.abs(height[2] + lakeDepth[2] - height[3]) < 0.001)
})

test('streams on a broad, sloping plain converge without locking onto grid columns', () => {
  const grid = sphere(96)
  const { size, area, neighbors } = grid
  const bed = new Float32Array(area.length).fill(-4000)
  const center = 4 * size ** 2 + size * (size + 1) / 2
  for (let y = -20; y <= 20; y++) {
    for (let x = -20; x <= 20; x++) bed[center + y * size + x] = 300 - 8 * y + x
  }
  const sea = Uint8Array.from(bed, h => Number(h <= 0))
  const { receiver, flow } = route(bed, neighbors, area, sea, grid)
  // Two streams in the same square must join before crossing.
  for (let y = -20; y < 20; y++) {
    for (let x = -20; x < 20; x++) {
      const i = center + y * size + x
      assert.ok(receiver[i] !== i + size + 1 || receiver[i + 1] !== i + size)
    }
  }
  let straight = 0, merged = 0
  for (let x = -12; x <= 12; x++) {
    let i = center + x - 10 * size
    const start = i
    for (let step = 0; step < 16; step++) {
      const j = receiver[i]
      assert.ok(bed[i] > bed[j])
      i = j
    }
    if (i - start === 16 * size) straight++
    if (flow[i] > 45 * area[i]) merged++
  }
  assert.ok(straight < 12 && merged > 0, `${straight} unshifted, ${merged} joined larger channels`)
})
