import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rainShadow } from '../src/orography.ts'
import { cellAt, radius, sphere } from '../src/sphere.ts'

test('a range wets the windward slope and shelters the opposite plain as the wind reverses', () => {
  const grid = sphere(128)
  // Center the range on the +X/+Z face seam at the equator. Positive
  // distance follows the wind, westward in the tropics and eastward at 45°.
  for (const latitude of [0, Math.PI / 4]) {
    const sign = latitude === 0 ? -1 : 1
    const at = (km: number) => {
      const lon = Math.PI / 4 + sign * km / (radius * Math.cos(latitude))
      return cellAt(grid.size, Math.sin(lon), Math.tan(latitude), Math.cos(lon))
    }
    function coast(peak: number) {
      const height = Float32Array.from(grid.x, (x, i) => {
        const km = sign * radius * Math.asin((x - grid.z[i]) * Math.SQRT1_2)
        return km < -25 ? -150 : 220 + peak * Math.max(0, 1 - Math.abs(km) / 12)
      })
      const rain = new Float32Array(height.length).fill(0.55)
      rainShadow(grid, height, rain)
      return (km: number) => rain[at(km)]
    }
    const flat = coast(0), ridge = coast(2200)
    assert.ok(flat(-20) > flat(90))
    assert.ok(ridge(-8) > flat(-8) + 0.1)
    assert.ok(ridge(20) < flat(20) - 0.2)
    assert.ok(ridge(20) < ridge(50) && ridge(50) < ridge(90))
    assert.equal(ridge(90), flat(90))
  }
})
