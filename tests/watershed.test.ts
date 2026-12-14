import { test } from 'node:test'
import assert from 'node:assert/strict'
import { river, watershed } from '../src/watershed.ts'

test('the tributary east of the coastal lake descends around a continuous bend', () => {
  const sample = watershed(458)
  let upstream = Infinity
  let previous: number | undefined
  let direction: number | undefined
  // Follow the midpoint between the two banks through a former right-angle
  // junction. The turn should be spread over several channel widths.
  for (let x = -16840; x >= -17740; x -= 50) {
    let north = Infinity,
      south = -Infinity
    for (let z = 8000; z < 9060; z += 2) {
      if (sample(x, z).distance >= 0) continue
      north = Math.min(north, z)
      south = Math.max(south, z)
    }
    const center = (north + south) / 2
    const { distance, water } = sample(x, center)
    assert.ok(distance < 0 && water <= upstream + 0.001)
    if (previous !== undefined) {
      const bearing = Math.atan((center - previous) / 50)
      if (direction !== undefined) assert.ok(Math.abs(bearing - direction) < Math.PI / 6)
      direction = bearing
    }
    previous = center
    upstream = water
  }
})

test('the inside of a trunk bend accumulates sediment opposite the cut bank', () => {
  const sample = watershed(458)
  const z = -420
  const center = river(z, 458)
  assert.ok(center < river(z - 180, 458) && center < river(z + 180, 458))
  assert.ok(sample(center - 50, z).bend < 0)
  assert.ok(sample(center + 50, z).bend > 0)
  assert.equal(sample(center + 900, z).bend, 0)
})
