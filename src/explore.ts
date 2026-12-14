import { cell, survey, type World } from './terrain.ts'
import { random } from './noise.ts'

type Site = ReturnType<typeof survey>
type Landscape = {
  name: string
  water?: boolean
  proximity?: (site: Site) => number
  coastal?: boolean
  distance: number
  tilt: number
  score: (site: Site) => number
}

// The presets describe terrain, never coordinates. The search reads the
// unmodified world function so visiting a place cannot change the geology.
export const landscapes: Landscape[] = [
  {
    name: 'Alpine peaks',
    distance: 3500,
    tilt: 22,
    score: (s) => s.h / 1580 - 0.38 * s.temp - 0.44 * s.dry - 1.6 * s.volcanic,
  },
  {
    name: 'River valley',
    water: true,
    distance: 2400,
    tilt: 23,
    score: (s) =>
      s.h < s.water && !s.lake && s.continentality > 0.57 ? 0.35 + 0.46 * s.terrain + 0.22 * s.wet : 0,
  },
  {
    name: 'Lake',
    proximity: (s) => (s.continentality > 0.54 ? s.lakeBank : Infinity),
    water: true,
    distance: 2250,
    tilt: 34,
    score: (s) =>
      s.lake && s.water > s.h && s.continentality > 0.54
        ? 0.5 + 0.006 * (s.water - s.h) + 0.2 * s.terrain - 0.0007 * s.lakeBank
        : 0,
  },
  {
    name: 'Ocean coast',
    water: true,
    coastal: true,
    distance: 4600,
    tilt: 27,
    score: (s) =>
      s.h < 0 && s.continentality < 0.5
        ? 1 - 9 * Math.abs(s.continentality - 0.425) + s.terrain * 0.12
        : 0,
  },
  {
    name: 'Volcano',
    distance: 4450,
    tilt: 51,
    score: (s) =>
      (s.volcanic * 0.74 + s.crater * 1.52) * s.valley -
      0.22 * s.terrain +
      0.18 * (1 - s.continentality),
  },
  { name: 'Sandstone mesas', distance: 3150, tilt: 24, score: (s) => s.dry * (0.68 + 0.001 * s.desert) },
  {
    name: 'Rainforest',
    distance: 930,
    tilt: 24,
    score: (s) =>
      s.temp > 0.74 && s.wet > 0.62 && s.h - s.water > 40
        ? 0.56 * s.wet + 0.44 * s.temp - s.h * 0.00026
        : 0,
  },
  {
    name: 'Pine forest',
    distance: 750,
    tilt: 22,
    score: (s) =>
      s.temp > 0.3 && s.temp < 0.48 && s.wet > 0.58 && s.h - s.water > 40 ? s.wet - 0.00032 * s.h : 0,
  },
  {
    name: 'Grassland',
    distance: 1200,
    tilt: 18,
    score: (s) =>
      1 - 3 * Math.abs(s.wet - 0.365) - s.dry - s.terrain * 0.35 - Math.max(0, 0.35 - s.temp) * 3,
  },
  {
    name: 'Wetlands',
    distance: 860,
    tilt: 29,
    score: (s) =>
      s.water > 0 && s.h > s.water && s.continentality > 0.55
        ? s.marsh - 0.034 * Math.abs(1.1 - (s.h - s.water))
        : 0,
  },
  {
    name: 'Tundra',
    distance: 1850,
    tilt: 20,
    score: (s) => 1 - 5 * Math.abs(s.temp - 0.175) - 0.00046 * s.h,
  },
]

export function findLandscape(world: World, target: Landscape, from: { x: number; z: number }) {
  const rng = random(world.seed)
  let best = 0
  let nearest = 1500
  let site: { x: number; z: number } | undefined
  let hint: typeof site
  // Jittered rings give rare provinces a chance without scanning every
  // intervening tile. Refine the most promising patch down to one cell.
  const consider = (x: number, z: number) => {
    x = Math.round(x / cell) * cell
    z = Math.round(z / cell) * cell
    const s = survey(world, x, z)
    // A small lake can fit between all the samples on a ring. Remember
    // the nearest bank for the local search, even if this point is dry.
    if (target.proximity) {
      const distance = target.proximity(s)
      if (distance < nearest) {
        nearest = distance
        hint = { x, z }
      }
    }
    const submerged = s.h <= s.water
    if (submerged !== !!target.water) return
    const score = target.score(s)
    if (score > best) {
      best = score
      site = { x, z }
    }
  }
  for (let i = 0; i < 6000; i++) {
    const angle = i * 2.39996323
    const r = 2800 + (i + rng()) * 20
    consider(from.x + r * Math.sin(angle), from.z + r * Math.cos(angle))
    if (i > 400 && best > 0.91) break
  }
  for (let step = 768; step >= cell; step /= 2) {
    const point = site ?? hint
    if (!point) break
    const { x, z } = point
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) consider(x + i * step, z + j * step)
  }
  if (!site || best < 0.38) return
  // Prefer an open foreground, looking across the feature into relief.
  const { distance, tilt } = target
  const { x, z } = site
  const center = survey(world, x, z)
  const y = Math.max(center.h, center.water)
  const rise = distance * Math.sin((tilt * Math.PI) / 180)
  let yaw = 0,
    clearance = -Infinity
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6,
      dx = Math.sin(a) * distance,
      dz = -Math.cos(a) * distance
    const look = (t: number) => Math.max(0, survey(world, x + t * dx, z + t * dz).h)
    let score = look(0.8) * 0.34 + 110 * Math.sin(a)
    for (let k = 1; k <= 9; k++) {
      const t = k * 0.1
      const foreground = look(-t)
      score -= 0.14 * foreground + 2 * Math.max(0, foreground - y - rise * t * 0.65)
      if (target.coastal) score += survey(world, x - t * dx, z - t * dz).continentality < 0.435 ? 160 : 0
    }
    if (score > clearance) {
      yaw = a
      clearance = score
    }
  }
  return { ...site, distance, tilt, yaw }
}
