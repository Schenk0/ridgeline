import { clamp, mix, smooth } from './noise.ts'
import { cellAt, radius, type sphere } from './sphere.ts'

// Adding tan(distance / radius) times the east tangent gives a great-circle
// sample after cubemap projection. Negative offsets look west instead.
const reach = Array.from({ length: 10 }, (_, i) => Math.tan((i + 1) * 7 / radius))

export function rainShadow(grid: ReturnType<typeof sphere>, height: Float32Array, moisture: Float32Array) {
  const { size, x, y, z } = grid
  for (let i = 0; i < height.length; i++) {
    const here = height[i]
    if (here <= 0) continue
    const px = x[i], py = y[i], pz = z[i], lat = Math.abs(py)
    // Blend tropical and polar easterlies into the midlatitude westerlies.
    const west = smooth(0.4, 0.6, lat) * (1 - smooth(0.8, 0.92, lat))
    const length = Math.max(0.001, Math.sqrt(px * px + pz * pz))
    const dx = pz / length, dz = -px / length
    const sample = (t: number) => height[cellAt(size, px + dx * t, py, pz + dz * t)]
    let rain = 0
    for (let sign = -1; sign <= 1; sign += 2) {
      const weight = sign < 0 ? west : 1 - west
      if (!weight) continue
      let sea = 0, barrier = 0
      let rise = 0.5 * (here + Math.max(0, sample(-sign * reach[0])))
      for (let j = 0; j < reach.length; j++) {
        const h = sample(sign * reach[j])
        if (!j) rise -= Math.max(0, h)
        const influence = 1 - j / reach.length
        // Nearby water replenishes air that crossed a more distant range.
        if (h <= 0) sea += influence * 2 / (reach.length + 1)
        else barrier = Math.max(barrier, smooth(150, 1700, h - here) * influence * (1 - sea))
      }
      const supply = 0.96 * moisture[i] + 0.24 * sea
      const lift = 0.22 * smooth(60, 1100, rise)
      rain += weight * (supply + lift) * (1 - 0.51 * barrier)
    }
    moisture[i] = clamp(mix(rain, moisture[i], smooth(0.96, 1, lat)))
  }
}
