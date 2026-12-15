import { clamp, mix, noise, smooth } from './noise.ts'

// Growing-season cooling expressed in metres of equivalent elevation.
// The long high-latitude days leave room for tundra below the snowline.
export function latitudeCooling(y: number) {
  const u = y * y
  const v = u * u * u
  return 2850 * u + 625 * v * v
}

export const latitudeGLSL = `
float latitudeCooling(float y){
  float u=y*y,v=u*u*u;
  return 2850.*u+625.*v*v;
}`

// Normalized growing-season warmth, water supply relative to evaporative
// demand, and the long-term weathering province beneath the vegetation.
export type Air = { heat: number; moisture: number; sandstone: number; aridity: number }
type Station = Air & { x: number; z: number; height: number; sea: number }
type Weather = Station & { deficit: number; core: number; basin: number }
type Ground = { h: number; water: number; continentality: number }

const spacing = 960
const index = (x: number, z: number) => (x & 127) + (z & 127) * 128

// Warmth limits evaporative demand. The same response applies to the
// regional water balance and to soil water at the individual site.
export const waterDeficit = (heat: number, moisture: number) =>
  smooth(0.29, 0.55, heat) * (1 - smooth(0.105, 0.365, moisture))

export const warmth = (heat: number, height: number) =>
  clamp(heat - 0.000154 * Math.max(0, height - 80))
export const waterSupply = (moisture: number, height: number) =>
  moisture + 0.075 * smooth(100, 1150, height)

export const treeline = (temp: number) => 1050 + 900 * temp

// Potential growth before individual groves, clearings and seed dispersal.
// Cold and exposure shorten the growing season even on moist ground.
export function treeSuitability(
  temp: number,
  wet: number,
  dry: number,
  exposure: number,
  height: number,
  bank: number,
) {
  const season = smooth(0.17, 0.34, temp) * smooth(0, 310, treeline(temp) - height)
  const soil = smooth(0.3, 0.58, wet) * (1 - smooth(0.015, 0.51, dry))
  const marsh = smooth(0.755, 0.98, wet) * (1 - smooth(1, 13, bank))
  return season * soil * (1 - smooth(0.42, 0.71, exposure)) * smooth(1, 9, bank) * (1 - 0.9 * marsh)
}

// The three legend colours represent tundra, scattered conifers and
// closed forest. The HUD names the closest stage on the same gradient.
export const forestStage = (growth: number) => smooth(0, 0.27, growth) + smooth(0.27, 1, growth)

// Grassland, steppe and desert share a second continuous legend range.
export const drylandStage = (dry: number) => clamp(dry / 0.44) + clamp((dry - 0.44) / 0.28)

// Sample the actual relief on a coarse grid before local soil and river
// effects. Sedimentary basins respond only to the long-term climate, so
// a wet patch or a passing ridge shadow cannot turn a mountain into a mesa.
export function regionalClimate(seed: number, ground: (x: number, z: number, air: Air) => Ground) {
  const stations = new Array<Station>(128 * 128)
  const weather = new Array<Weather>(128 * 128)
  function station(x: number, z: number) {
    const k = index(x, z)
    const old = stations[k]
    if (old?.x === x && old.z === z) return old
    const u = x * spacing,
      v = z * spacing
    const heat = clamp(
      0.56 +
        0.57 * noise(u - 4822, v + 802, 38500, seed + 366) +
        0.15 * noise(u + 2720, v - 790, 18400, seed + 814),
    )
    const rain =
      0.49 +
      0.5 * noise(u + 4902, v - 8521, 31800, seed + 452) +
      0.14 * noise(u - 832, v + 5510, 14900, seed + 9)
    const moisture = rain - 0.21 * (heat - 0.5)
    const sandstone = smooth(0.31, 0.59, heat) * (1 - smooth(0.16, 0.405, moisture))
    const air = { heat, moisture, sandstone, aridity: 0 }
    const site = ground(u, v, air)
    const sea = (1 - smooth(0.46, 0.555, site.continentality)) * (1 - smooth(5, 95, site.h))
    return (stations[k] = { x, z, ...air, height: Math.max(site.h, site.water), sea })
  }

  function wind(x: number, z: number) {
    const k = index(x, z)
    const old = weather[k]
    if (old?.x === x && old.z === z) return old
    const here = station(x, z)
    // A crosswind average lets an air mass pass through a broad valley
    // without treating a lone spire as a wall across the whole watershed.
    function profile(i: number) {
      return (
        0.5 * station(i, z).height + 0.25 * (station(i, z - 1).height + station(i, z + 1).height)
      )
    }
    const local = profile(x)
    const west = profile(x - 2)
    const rise = 0.5 * (local + profile(x + 1)) - west
    // Westerly flow gradually recovers moisture on the lee side.
    // Sample every intervening ridge so a narrow divide casts one
    // continuous shadow instead of several isolated dry strips.
    let shadow = 0
    for (let distance = 1; distance < 17; distance++) {
      const relief = profile(x - distance) - local
      shadow = Math.max(shadow, smooth(110, 1160, relief) * (1 - smooth(1, 17, distance)))
    }
    const sea =
      0.34 * here.sea +
      0.11 * (station(x, z - 2).sea + station(x, z + 2).sea) +
      0.11 * station(x + 2, z).sea +
      0.19 * station(x - 2, z).sea +
      0.14 * station(x - 6, z).sea
    const heat = mix(here.heat, 0.53, 0.52 * sea)
    const moisture =
      mix(here.moisture, 0.62, 0.84 * sea) +
      0.17 * smooth(0, 840, rise) -
      0.245 * shadow * (1 - 0.65 * sea)
    const deficit = waterDeficit(warmth(heat, here.height), waterSupply(moisture, here.height))
    return (weather[k] = { ...here, heat, moisture, deficit, core: -1, basin: -1 })
  }

  // Integrate the long-term deficit over a 3.84 km radius. A single
  // sheltered valley can dry out without developing a desert climate.
  // Sample before rivers water their banks so a river can cross a desert.
  function core(site: Weather) {
    if (site.core >= 0) return site.core
    let sum = 0
    let count = 0
    for (let dz = -4; dz <= 4; dz++)
      for (let dx = -4; dx <= 4; dx++) {
        if (dx * dx + dz * dz > 16) continue
        sum += wind(site.x + dx, site.z + dz).deficit
        count++
      }
    return (site.core = smooth(0.57, 0.63, sum / count))
  }

  // Let dry ground around a core join the same basin. Averages alone
  // can leave a tiny spot where only one station crossed the threshold.
  function basin(site: Weather) {
    if (site.basin >= 0) return site.basin
    let extent = core(site)
    for (let dz = -3; dz <= 3 && extent < 1; dz++)
      for (let dx = -3; dx <= 3; dx++) {
        const r2 = dx * dx + dz * dz
        if (r2 === 0 || r2 > 12) continue
        const reach = 1 - smooth(1, 13, r2)
        if (reach > extent) extent = Math.max(extent, reach * core(wind(site.x + dx, site.z + dz)))
      }
    return (site.basin = extent)
  }

  // Bounded caches use absolute world coordinates, including when a
  // survey crosses the texture seam or returns from another continent.
  return (x: number, z: number): Air => {
    const u = x / spacing,
      v = z / spacing
    const i = Math.floor(u),
      j = Math.floor(v)
    const a = wind(i, j),
      b = wind(i + 1, j),
      c = wind(i, j + 1),
      d = wind(i + 1, j + 1)
    const s = u - i,
      t = v - j
    const heat = mix(mix(a.heat, b.heat, s), mix(c.heat, d.heat, s), t)
    const moisture = mix(mix(a.moisture, b.moisture, s), mix(c.moisture, d.moisture, s), t)
    return {
      heat,
      moisture,
      aridity:
        heat > 0.29 && moisture < 0.365
          ? mix(mix(basin(a), basin(b), s), mix(basin(c), basin(d), s), t)
          : 0,
      sandstone: mix(mix(a.sandstone, b.sandstone, s), mix(c.sandstone, d.sandstone, s), t),
    }
  }
}
