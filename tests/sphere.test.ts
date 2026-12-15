import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cellAt, radius, sphere } from '../src/sphere.ts'

test('cubemap faces agree with WebGL at s = 0.75 and t = 0.25', () => {
  const directions = [
    [2, 1, -1], [-2, 1, 1],
    [1, 2, -1], [1, -2, 1],
    [1, 1, 2], [-1, 1, -2],
  ] as const
  directions.forEach(([x, y, z], face) => {
    assert.equal(cellAt(6, x, y, z), face * 36 + 1 * 6 + 4)
  })
})

test('unit directions round-trip and their cells cover the planet in square kilometers', () => {
  const { size, x, y, z, area } = sphere(16)
  let total = 0
  for (let i = 0; i < 6 * size * size; i++) {
    assert.ok(Math.abs(Math.hypot(x[i], y[i], z[i]) - 1) < 1e-7)
    assert.equal(cellAt(size, x[i], y[i], z[i]), i)
    assert.ok(area[i] > 0)
    total += area[i]
  }
  assert.ok(area[0] < area[8 * size + 8])
  assert.ok(Math.abs(total / (4 * Math.PI * radius ** 2) - 1) < 1e-7)
})

test('neighbors remain local and reciprocal across all cube edges and corners', () => {
  const { size, x, y, z, neighbors } = sphere(11)
  for (let i = 0; i < x.length; i++) {
    const col = i % size, row = Math.floor(i / size) % size
    const corner = (col === 0 || col === size - 1) && (row === 0 || row === size - 1)
    const adjacent = neighbors.subarray(8 * i, 8 * i + 8)
    assert.equal(new Set(adjacent).size, corner ? 7 : 8)
    adjacent.forEach((j, k) => {
      assert.notEqual(i, j)
      const count = k < 4 ? 4 : 8
      assert.ok(neighbors.subarray(8 * j, 8 * j + count).includes(i))
      const chord = Math.hypot(x[i] - x[j], y[i] - y[j], z[i] - z[j])
      const step = 2 / size
      assert.ok(chord <= (k < 4 ? step : step * Math.SQRT2))
    })
  }
})
