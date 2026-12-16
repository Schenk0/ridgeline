import { test } from 'node:test'
import assert from 'node:assert/strict'
import { roofHeight } from '../src/buildings.ts'

test('gable ridges reach the end wall, while hip roofs slope down on all four sides', () => {
  const gable = (x: number, z: number) => roofHeight(7, 6, 8, 0.21, x, z)
  assert.equal(gable(7, 0), 8 + 6 * 0.46)
  assert.equal(gable(0, -6), 8)
  const hip = (x: number, z: number) => roofHeight(7, 6, 8, 0.49, x, z)
  assert.equal(hip(0, 0), 8 + 7 * 0.46)
  assert.equal(hip(0, 6), 8)
  assert.equal(hip(-7, 0), 8)
  assert.equal(hip(3.5, 0), 8 + 3.5 * 0.46)
})

test('the same flight height clears the terrace and intersects the offset tower', () => {
  const top = (x: number, z: number) => roofHeight(12, 10, 100, 2.8, x, z)
  assert.equal(top(-9, 0), 72)
  assert.equal(top(9, 0), 100)
  assert.equal(top(9, 9), 72)
})
