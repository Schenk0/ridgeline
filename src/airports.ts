import { hash, random, smooth, tau } from './noise.ts'

export type Airport = {
  x: number
  y: number
  z: number
  heading: number
  trueHeading?: number
  sin: number
  cos: number
  halfWidth: number
  halfLength: number
  dirt?: boolean
  code: number
  name: string
  town?: number // cell of the settlement served
  military?: boolean
  parallel?: number // second runway, metres to the right of the primary
}

type Survey = (
  x: number,
  z: number,
) => {
  h: number
  water: number
  volcanic: number
  marsh: number
  temp: number
}

// Five terrain pages per sector. Keep earthworks and the erosion apron
// inside the sector so neighbouring pages always make the same decision.
export const sectorSize = 7680
export const sectorOffset = 4608
export const sector = (x: number) => Math.floor((x + sectorOffset) / sectorSize)
type Runway = Pick<Airport, 'heading' | 'trueHeading' | 'parallel'>
export const runwayNumber = (a: Runway, reverse = false) =>
  (Math.round(((a.trueHeading ?? a.heading) * 36) / tau) + (reverse ? 18 : 0)) % 36 || 36
export const runwayPair = (a: Runway, secondary = false) =>
  [runwayNumber(a), runwayNumber(a, true)].map((n, i) =>
    String(n).padStart(2, '0') + (a.parallel ? (Boolean(i) === secondary ? 'L' : 'R') : '')).join('/')

export function localPoint(a: Airport, x: number, z: number) {
  const dx = x - a.x,
    dz = z - a.z
  return { across: dx * a.cos + dz * a.sin, aft: dz * a.cos - dx * a.sin }
}

export const pavedLength = 1200
export const finalDistance = 360
export function approachStart(a: Airport) {
  const d = a.halfLength + finalDistance
  return { x: a.x - d * a.sin, z: a.z + d * a.cos, y: a.y, heading: a.heading }
}

// Parallel fields mirror their taxiways about the midfield terminal.
export function runwayOffset(a: Airport, across: number) {
  return a.parallel && across > a.parallel / 2 ? a.parallel - across : across
}

// Signed distance to the runway reservation and the adjoining apron.
// The graded overrun is narrower than the clearing on final approach.
export function fieldMargin(a: Airport, across: number, aft: number) {
  across = runwayOffset(a, across)
  // Keep the entire infield free of buildings and trees, including the
  // access road between the two taxiways.
  if (a.parallel) return Math.max(-across - 90, Math.abs(aft) - a.halfLength - 75)
  const strip = Math.max(Math.abs(across) - 90, Math.abs(aft) - a.halfLength - 75)
  return a.dirt ? strip : Math.min(strip, Math.max(Math.abs(across - 117) - 105, Math.abs(aft) - 190))
}

// Keep buildings and larger works clear of both approaches, including parallel runways.
export function reserved(airport: Airport | undefined, x: number, z: number, radius = 0) {
  if (!airport) return false
  const { across, aft } = localPoint(airport, x, z)
  return (
    fieldMargin(airport, across, aft) < 46 + radius ||
    (across > -205 - radius &&
      across < (airport.parallel ?? 0) + 205 + radius &&
      Math.abs(aft) < airport.halfLength + 1900 + radius)
  )
}

function outside(dx: number, dz: number) {
  return Math.sqrt(Math.max(0, dx) ** 2 + Math.max(0, dz) ** 2)
}

// Round off the shoulders. Beyond the runway ends, cut only terrain
// rising into the glide path and leave lower valleys and rivers alone.
export function gradeSite(a: Airport, x: number, z: number, h: number, water: number) {
  const point = localPoint(a, x, z)
  const across = runwayOffset(a, point.across), aft = point.aft
  const dx = Math.abs(across),
    dz = Math.abs(aft) - a.halfLength
  const shoulder = Math.min(
    outside(dx - 64, dz - 35),
    a.dirt ? Infinity : outside(Math.abs(across - 117) - 102, Math.abs(aft) - (a.parallel ? 348 : 188)),
  )
  const runway = 1 - smooth(40, 213, shoulder)
  const approach = 1 - smooth(36, 184, outside(dx - 18, dz - finalDistance))
  const cut = Math.max(0, h - a.y - 0.018 * Math.max(0, dz - 80)) * approach
  const dry = smooth(0, 5, Math.min(h, a.y) - water)
  return {
    height: h + ((a.y - h) * runway - (1 - runway) * cut) * dry,
    weight: 1 - Math.max(runway, approach) * dry,
  }
}

export function airportName(code: number) {
  const letters = String.fromCharCode(65 + (code % 26), 65 + (Math.floor(code / 26) % 26))
  return letters + String(Math.floor(code / 676) % 100).padStart(2, '0')
}

function* choose(
  seed: number,
  i: number,
  j: number,
  survey: Survey,
  cell: number,
): Generator<void, Airport | undefined> {
  const code = hash(i, j, seed ^ 0x5bc1)
  const rng = random(code)
  const cx = i * sectorSize - sectorOffset + sectorSize / 2
  const cz = j * sectorSize - sectorOffset + sectorSize / 2
  const name = airportName(code)
  const candidates: { site: Airport; cost: number }[] = []
  // Scout on the original landform, before any construction or streaming.
  // Longer strips need a broader basin. Try different headings along the
  // local contour as well as unconstrained headings on open flats.
  trials: for (let attempt = 0; attempt < 96; attempt++) {
    if (attempt % 24 === 0) yield
    const halfLength = 600 + 100 * Math.floor(rng() ** 1.6 * 8)
    const room = sectorSize / 2 - halfLength - 1020
    const x = cx + (rng() * 2 - 1) * room,
      z = cz + (rng() * 2 - 1) * room
    const here = survey(x, z)
    if (here.h < here.water + 12 || here.h > 1130 || here.volcanic > 0.1 || here.temp < 0.12) continue
    const dx = survey(x + 135, z).h - survey(x - 135, z).h
    const dz = survey(x, z + 135).h - survey(x, z - 135).h
    if (dx * dx + dz * dz > 65 * 65) continue
    const heading =
      (attempt % 3
        ? Math.atan2(dz, dx) + (rng() - 0.5) * 0.46 + Math.PI * Math.round(rng())
        : rng() * tau) + tau
    const sin = Math.sin(heading),
      cos = Math.cos(heading)
    let low = here.h,
      high = here.h
    for (const t of [-1, 1, -0.5, 0.5]) {
      const d = (halfLength + 50) * t
      const p = survey(x - sin * d, z + cos * d)
      low = Math.min(low, p.h)
      high = Math.max(high, p.h)
      if (p.h < p.water + 9 || high - low > 53) continue trials
    }
    const y = Math.round((low + high) / 2)
    const halfWidth = halfLength >= 1100 ? 25 : halfLength >= 800 ? 22 : 17
    const site = { x, z, y, heading: heading % tau, sin, cos, halfWidth, halfLength, code, name }
    candidates.push({
      site,
      cost: high - low + Math.hypot(dx, dz) * 0.4 + rng() * 8 - (halfLength - 600) * 0.026,
    })
  }

  // Require a longer clear path on the practice approach than on departure.
  // Do not fill rivers, drain wetlands or carve a runway through a ridge.
  sites: for (const { site } of candidates.sort((a, b) => a.cost - b.cost)) {
    yield
    const { x, y, z, sin, cos, halfLength } = site
    for (const sign of [-1, 1]) {
      for (let d = 320; d <= (sign > 0 ? 2080 : 800); d += 160) {
        const offset = sign * (halfLength + d)
        const p = survey(x - sin * offset, z + cos * offset)
        if (Math.max(p.h, p.water) > y + 0.059 * d - (d < 800 ? 1 : 19)) continue sites
        if (d <= 480 && (p.h < y - 68 || p.water > y - 9)) continue sites
      }
    }
    // Check the actual terrain vertices, including one interpolation cell
    // around the pavement. Thin tributaries can hide between scouting probes.
    const extent = halfLength + finalDistance + 64
    for (let row = Math.floor((z - extent) / cell); row * cell <= z + extent; row++) {
      if (row % 12 === 0) yield
      for (let col = Math.floor((x - extent) / cell); col * cell <= x + extent; col++) {
        const { across, aft } = localPoint(site, col * cell, row * cell)
        if (
          fieldMargin(site, across, aft) > 20 &&
          (Math.abs(across) > 38 || Math.abs(aft) > halfLength + finalDistance + 35)
        )
          continue
        const p = survey(col * cell, row * cell)
        if (p.h <= p.water + 6 || y <= p.water + 9 || p.marsh > 0.2 || Math.abs(p.h - y) > 45)
          continue sites
      }
    }
    return site
  }
}

// Bounded, absolute-coordinate cache. An empty sector is a valid result.
export function airportNetwork(seed: number, cell: number, survey: Survey) {
  const cache = new Array<{ i: number; j: number; site?: Airport } | undefined>(16 * 16)
  const index = (i: number, j: number) => (i & 15) + 16 * (j & 15)
  function* prepare(x: number, z: number) {
    const i = sector(x),
      j = sector(z)
    const k = index(i, j)
    const old = cache[k]
    if (old?.i === i && old.j === j) return old.site
    const site = yield* choose(seed, i, j, survey, cell)
    cache[k] = { i, j, site }
    return site
  }
  function lookup(i: number, j: number) {
    const old = cache[index(i, j)]
    if (old?.i === i && old.j === j) return old.site
    // Explicit user actions such as finding the nearest airport can
    // also scout sectors beyond the currently resident terrain.
    const job = prepare(i * sectorSize, j * sectorSize)
    let step = job.next()
    while (!step.done) step = job.next()
    return step.value
  }
  function at(x: number, z: number) {
    return lookup(sector(x), sector(z))
  }
  function nearby(x: number, z: number, range: number, scout = false) {
    const sites: Airport[] = []
    for (let j = sector(z - range); j <= sector(z + range); j++)
      for (let i = sector(x - range); i <= sector(x + range); i++) {
        const old = cache[index(i, j)]
        const site = scout ? lookup(i, j) : old?.i === i && old.j === j ? old.site : undefined
        if (site) sites.push(site)
      }
    return sites
  }
  function nearest(x: number, z: number, minLength = 0) {
    const distance = (a: Airport) => Math.hypot(a.x - x, a.z - z)
    for (let r = sectorSize; ; r += sectorSize) {
      const best = nearby(x, z, r, true)
        .filter((site) => site.halfLength * 2 >= minLength)
        .sort((a, b) => distance(a) - distance(b))[0]
      if (best && distance(best) <= r) return best
    }
  }
  return { prepare, at, nearby, nearest }
}
