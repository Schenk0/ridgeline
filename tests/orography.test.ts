import { test } from 'node:test'
import assert from 'node:assert/strict'
import { climate } from '../src/orography.ts'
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
      const { moisture } = climate(grid, height)
      return (km: number) => moisture[at(km)]
    }
    const flat = coast(0), ridge = coast(2200)
    assert.ok(flat(-20) > flat(90))
    assert.ok(ridge(-8) > flat(-8) + 0.1)
    // Both plains get drier inland. The extra deficit caused by the
    // mountain persists well beyond the coast, then gradually decays.
    const shadow = (km: number) => flat(km) - ridge(km)
    assert.ok(shadow(20) > 0.16)
    assert.ok(shadow(90) > 0.08 && shadow(90) < shadow(20))
    assert.ok(Math.abs(shadow(200)) < 0.015)
  }
})

test('seasonal rain belts and lake evaporation feed the downwind plain', () => {
  const grid = sphere(80)
  const at = (km: number, degrees = 0) =>
    cellAt(grid.size, Math.sin(km / radius), Math.tan(degrees * Math.PI / 180), Math.cos(km / radius))
  const plain = new Float32Array(grid.x.length).fill(120)
  const { precipitation, moisture } = climate(grid, plain)
  assert.ok(precipitation[at(0)] > precipitation[at(0, 27)] * 2)
  assert.ok(precipitation[at(0, 48)] > precipitation[at(0, 27)])
  assert.ok(precipitation[at(0, 83)] < precipitation[at(0, 48)] / 2)

  // Hold surface elevation constant and add a lake in the trade winds.
  const depth = Float32Array.from(grid.x, (x, i) => grid.z[i] > 0.994 && Math.abs(x) < 0.06 ? 40 : 0)
  const lake = climate(grid, Float32Array.from(depth, d => 120 - d), depth)
  const gain = (km: number) => lake.moisture[at(km)] - moisture[at(km)]
  assert.ok(gain(-65) > 0.1 && Math.abs(gain(65)) < 0.02)
})
