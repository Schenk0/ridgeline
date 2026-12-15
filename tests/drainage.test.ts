import { test } from 'node:test'
import assert from 'node:assert/strict'
import { drain } from '../src/drainage.ts'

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
