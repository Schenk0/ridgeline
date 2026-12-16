import { clamp, smooth } from './noise.ts'
import { cubemap, radius, sphere } from './sphere.ts'

type Grid = ReturnType<typeof sphere>

// Move water vapour across a coarser atmosphere than the erosion grid.
// Keep fractional coastlines and lake cover, even on narrow islands.
export function climate(grid: Grid, height: Float32Array, lakes?: Float32Array) {
  const scale = grid.size >= 256 && grid.size % 4 === 0 ? 4 : 1
  const air = scale === 1 ? grid : sphere(grid.size / scale)
  const { x, y, z, size } = air
  const field = () => new Float32Array(x.length)
  const elevation = field(), water = field()
  for (let i = 0; i < height.length; i++) {
    const j = Math.floor(i / (grid.size * scale)) * size + Math.floor((i % grid.size) / scale)
    const lake = lakes?.[i] ?? 0
    elevation[j] += Math.max(0, height[i] + lake) / (scale * scale)
    if (lake || height[i] <= 0) water[j] += 1 / (scale * scale)
  }

  const { locate, get } = cubemap(air)
  const supply = field(), rainfall = field()
  const sourceX = field(), sourceY = field(), sourceZ = field()
  const capacity = field(), loss = field(), demand = field()
  let vapor = field(), next = field()

  // Average over nearby coasts. Land heats faster in summer and draws
  // moist air inland. In winter the temperature gradient reverses.
  let sea = water.slice()
  for (let k = 0; k < 18; k++) {
    for (let i = 0; i < x.length; i++) {
      let sum = 0
      for (let d = 0; d < 8; d++) sum += sea[air.neighbors[8 * i + d]]
      next[i] = (sum + 2 * sea[i]) / 10
    }
    const swap = sea
    sea = next
    next = swap
  }

  // Two opposite seasons move the rain belt toward the warmer hemisphere.
  // Trace the air arriving at each cell back along the local tangent.
  for (const season of [-1, 1]) {
    for (let i = 0; i < x.length; i++) {
      const lat = y[i], a = Math.abs(lat)
      const horizontal = Math.sqrt(x[i] * x[i] + z[i] * z[i])
      const offset = (east: number, north: number) => {
        const d = 19 / (radius * Math.max(0.15, horizontal))
        const r = 1 - d * north * lat
        locate(r * x[i] + d * east * z[i], lat + d * north * horizontal * horizontal, r * z[i] - d * east * x[i])
        return get(sea)
      }
      const across = offset(-1, 0) - offset(1, 0)
      const along = offset(0, -1) - offset(0, 1)
      const monsoon = season * lat * 1.35 * (1 - smooth(0.42, 0.81, a))
      const belt = lat - season * (0.14 - 0.095 * sea[i]) * (1 - 0.62 * smooth(0.38, 0.72, a))
      const distance = Math.abs(belt)
      const westerly = smooth(0.39, 0.62, distance) * (1 - smooth(0.78, 0.95, distance))
      const eastward = 2 * westerly - 1 + monsoon * across
      const northward = (westerly - 0.52) * clamp(6 * belt, -1, 1) + monsoon * along
      const step = 5.5 / (radius * Math.max(0.15, horizontal))
      const r = 1 + step * northward * lat
      sourceX[i] = r * x[i] - step * eastward * z[i]
      sourceY[i] = lat - step * northward * horizontal * horizontal
      sourceZ[i] = r * z[i] + step * eastward * x[i]
      locate(sourceX[i], sourceY[i], sourceZ[i])

      // Uplift cools the incoming air, wringing out additional moisture.
      // Dry descending air inherits only what survived the crossing.
      const rise = elevation[i] - get(elevation)
      const tropical = 1 - smooth(0.055, 0.34, distance)
      const storms = smooth(0.53, 0.78, distance) * (1 - smooth(0.79, 1, distance))
      const lift = 1 - Math.exp(-Math.max(0, rise - 35) / 1300)
      loss[i] = 0.003 + 0.086 * tropical + 0.107 * storms + 0.68 * lift
      // In subtropical basins, water along the west side of the ocean
      // brings heat poleward, while the return current cools the east.
      const current = -0.13 * across * water[i] * smooth(0.1, 0.4, a) * (1 - smooth(0.63, 0.85, a))
      const heat = clamp(1 - 0.87 * a * a + season * lat * (0.21 - 0.15 * sea[i]) + current - elevation[i] / 4300)
      capacity[i] = Math.exp(2.4 * (heat - 1))
      demand[i] = 0.011 + 0.027 * heat * heat
      vapor[i] = capacity[i] * (0.29 + 0.55 * water[i])
    }
    // A separate destination buffer keeps the result independent of
    // traversal direction. Lakes and ocean replenish passing air fastest.
    const passes = 32
    for (let pass = 0; pass < passes; pass++) {
      for (let i = 0; i < x.length; i++) {
        locate(sourceX[i], sourceY[i], sourceZ[i])
        const incoming = get(vapor)
        const rain = Math.max(incoming * loss[i], incoming - capacity[i])
        const remaining = incoming - rain
        const evaporation = (capacity[i] - remaining) * (0.013 + 0.52 * water[i])
        next[i] = remaining + evaporation + 0.28 * rain * (1 - water[i])
        if (pass === passes - 1) {
          rainfall[i] += 0.5 * (1 - Math.exp(-26 * rain))
          // Saturating the soil in one season cannot fully replace rain
          // in the other. Warm sites use their water more quickly.
          supply[i] += 0.5 * (1 - Math.exp(-rain / demand[i]))
        }
      }
      const swap = vapor
      vapor = next
      next = swap
    }
  }

  const moisture = new Float32Array(height.length), precipitation = new Float32Array(height.length)
  for (let i = 0; i < height.length; i++) {
    locate(grid.x[i], grid.y[i], grid.z[i])
    moisture[i] = get(supply)
    precipitation[i] = get(rainfall)
  }
  return { moisture, precipitation }
}
