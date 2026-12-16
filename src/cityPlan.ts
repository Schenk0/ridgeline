import type { Town } from './civilisation.ts'
import { clamp, hash, noise, smooth } from './noise.ts'
import type { Point } from './roads.ts'

export const zones = [
  'Houses',
  'Apartments',
  'High-rise',
  'Industry',
  'Park',
  'Waterfront',
  'Hospital',
] as const
export type Zone = (typeof zones)[number]
type Site = Point & {
  town: Pick<Town, 'traffic' | 'population' | 'port' | 'industry' | 'mine'>
  radius: number
  c: number
  s: number
  phase: number
}
type Survey = (x: number, z: number) => { h: number; water: number }
type Junction = Point & { h: number; wet: boolean; blocked: boolean; links: Street[] }
type Street = { a: Junction; b: Junction; avenue: boolean; across: boolean }
export type Block = Point & {
  corners: Junction[]
  key: number
  density: number
  level: number
  zone: Zone
}
export function contains(b: Block, x: number, z: number) {
  return b.corners.every((a, k) => {
    const d = b.corners[(k + 1) % 4]
    return (d.x - a.x) * (z - a.z) >= (d.z - a.z) * (x - a.x)
  })
}

type Parcel = Block & { options: Zone[]; weights: Record<Zone, number>; neighbors: Parcel[] }

// Collapse the most constrained blocks first. Apartments and open space
// can border anything, so propagation always leaves a legal transition.
function compatible(a: Zone, b: Zone) {
  if (a === 'Industry' || b === 'Industry')
    return ![a, b].some((z) => z === 'Hospital' || z === 'High-rise' || z === 'Houses')
  return !((a === 'Houses' && b === 'High-rise') || (a === 'High-rise' && b === 'Houses'))
}

function choose<T>(options: T[], key: number, weight: (option: T) => number) {
  const weights = options.map(weight)
  let pick = (key / 4294967296) * weights.reduce((sum, w) => sum + w, 0)
  return options.find((_, k) => (pick -= weights[k]) <= 0) ?? options[0]
}

function collapseZones(blocks: Parcel[], hospital?: Parcel) {
  const buckets = zones.map(() => new Set<Parcel>())
  function queue(b: Parcel) {
    buckets[b.options.length - 1].add(b)
  }
  if (hospital) {
    hospital.options = ['Hospital']
    hospital.weights.Hospital = 1
  }
  for (const b of blocks) queue(b)
  for (let i = 0; i < blocks.length; i++) {
    const bucket = buckets.find((s) => s.size)!
    const b = bucket.values().next().value!
    bucket.delete(b)
    b.zone = choose(b.options, b.key, (z) => {
      const cluster = b.neighbors.filter((n) => n.options.length === 0 && n.zone === z).length
      return b.weights[z] * (1 + cluster * (z === 'Park' ? 0.6 : 2))
    })
    b.options = []
    for (const n of b.neighbors) {
      if (!n.options.length || n.options.every((z) => compatible(b.zone, z))) continue
      buckets[n.options.length - 1].delete(n)
      n.options = n.options.filter((z) => compatible(b.zone, z))
      queue(n)
    }
  }
}

// A junction tile is a subset of its surveyed exits. Opposite ends of
// each street must agree. Keep the avenues and normally require at least
// two exits. These are lower bounds, so opening every still-possible exit
// is always a solution and we never need a random restart.
function collapseStreets(
  nodes: Map<number, Junction>,
  sites: Map<number, Parcel>,
  width: number,
  phase: number,
) {
  type Tile = { node: Junction; choices: Street[][]; density: number; key: number }
  const tiles = new Map<Junction, Tile>()
  // Four directions give at most sixteen exit masks.
  const buckets = Array.from({ length: 16 }, () => new Set<Tile>())
  const pending = new Set<Tile>()
  function restrict(tile: Tile, choices: Street[][]) {
    buckets[tile.choices.length].delete(tile)
    tile.choices = choices
    if (choices.length > 1) buckets[choices.length].add(tile)
    pending.add(tile)
  }
  for (const [id, node] of nodes) {
    if (!node.links.length) continue
    const key = hash(id, 71, phase)
    const density = Math.max(
      ...[id, id - 1, id - width, id - width - 1].map((k) => sites.get(k)?.density ?? 0),
    )
    const minimum = density < 0.5 && key % 7 === 0 ? 1 : Math.min(2, node.links.length)
    const options: Street[][] = []
    for (let mask = 1; mask < 1 << node.links.length; mask++) {
      const exits = node.links.filter((_, k) => mask & (1 << k))
      if (exits.length < minimum || node.links.some((l) => l.avenue && !exits.includes(l))) continue
      options.push(exits)
    }
    const tile: Tile = { node, choices: [], density, key }
    tiles.set(node, tile)
    restrict(tile, options)
  }
  while (true) {
    // Propagate fixed exits and closed sides to a fixed point before
    // choosing another tile, including constraints forced by the shore.
    for (const tile of pending) {
      pending.delete(tile)
      for (const edge of tile.node.links) {
        const open = tile.choices[0].includes(edge)
        if (tile.choices.some((c) => c.includes(edge) !== open)) continue
        const other = tiles.get(edge.a === tile.node ? edge.b : edge.a)!
        const choices = other.choices.filter((c) => c.includes(edge) === open)
        if (choices.length !== other.choices.length) restrict(other, choices)
      }
    }
    const bucket = buckets.find((b) => b.size)
    if (!bucket) break
    const tile = bucket.values().next().value!
    const { choices, density, key } = tile
    const chosen = choose(choices, key, (exits) => {
      if (exits.length === 4) return 0.4 + 28 * density ** 3
      if (exits.length === 3) return 1 + 2 * density
      if (exits.length === 1) return 0.55
      // Prefer long continuous streets to alternating right-angle turns.
      return exits[0].across === exits[1].across ? 4 - 3 * density : 0.42
    })
    restrict(tile, [chosen])
  }
  for (const tile of tiles.values()) tile.node.links = tile.choices[0]
}

// Plan a whole settlement once, independent of the order terrain pages arrive.
// The common origin joins the regional road survey. On hills the grid turns
// along the contour, leaving the steepest cross streets unbuilt.
export function cityPlan(
  site: Site,
  sample: Survey,
  blocked: (x: number, z: number) => boolean,
  corridor: (x: number, z: number) => number,
): { streets: Street[]; blocks: Block[]; hub?: Point } {
  const { town, phase, radius } = site
  const elevation = (u: number, v: number) =>
    sample(site.x + site.c * u - site.s * v, site.z + site.s * u + site.c * v).h
  const dx = elevation(180, 0) - elevation(-180, 0),
    dz = elevation(0, 180) - elevation(0, -180)
  const turn = Math.hypot(dx, dz) > 14 ? Math.atan2(-dx, dz) : 0
  const c = site.c * Math.cos(turn) - site.s * Math.sin(turn)
  const s = site.s * Math.cos(turn) + site.c * Math.sin(turn)
  const reach = Math.ceil((1.25 * radius) / 100) + 2,
    width = 2 * reach + 1
  // Every survey line is straight. Vary block lengths once per row
  // or column and keep the regional junction at the origin.
  const spacing = 4 + ((phase >> 6) & 3)
  function surveyAxis(base: number, salt: number) {
    const positions = new Int32Array(width)
    for (let n = 1; n <= reach; n++)
      for (const sign of [-1, 1]) {
        const k = reach + sign * n
        positions[k] = positions[k - sign] + sign * (base + (hash(sign * n, salt, phase) % 33))
      }
    return positions
  }
  const east = surveyAxis(105, 1),
    south = surveyAxis(86, 2)
  const nodes = new Map<number, Junction>()
  function junction(i: number, j: number) {
    const id = i + j * width
    const saved = nodes.get(id)
    if (saved) return saved
    const u = east[i + reach],
      v = south[j + reach]
    const x = site.x + c * u - s * v,
      z = site.z + s * u + c * v
    const { h, water } = sample(x, z)
    const node: Junction = { x, z, h: Math.max(h, water), wet: h <= water, blocked: blocked(x, z), links: [] }
    nodes.set(id, node)
    return node
  }
  const sites = new Map<number, Parcel>()
  const tier = smooth(9000, 230000, town.population)
  const freight = clamp(Math.log1p(town.traffic) / 9)
  for (let j = -reach; j < reach; j++)
    for (let i = -reach; i < reach; i++) {
      const u = (east[reach + i] + east[reach + i + 1]) / 2,
        v = (south[reach + j] + south[reach + j + 1]) / 2
      const r = Math.hypot(u, v) / radius
      if (r > 1.24) continue
      const a = junction(i, j),
        b = junction(i + 1, j),
        d = junction(i, j + 1),
        e = junction(i + 1, j + 1)
      const x = (a.x + b.x + d.x + e.x) / 4,
        z = (a.z + b.z + d.z + e.z) / 4
      if (blocked(x, z)) continue
      const { h, water } = sample(x, z)
      if (h < water + 2.5) continue
      const corners = [a, b, e, d]
      const slope = Math.max(...corners.map((p) => Math.abs(h - p.h))) / 78
      if (slope > 0.26) continue
      const access = corridor(x, z)
      const distance = r + 0.26 * noise(u, v, 570, phase) * r + slope * 0.58 - (access < 120 ? 0.12 : 0)
      if (distance > 1) continue
      const main = !(i % spacing && (i + 1) % spacing && j % spacing && (j + 1) % spacing)
      const district = noise(v, u, 620, phase)
      const density =
        clamp(1 - smooth(0.08, 1, distance) + (main ? 0.06 : 0) + 0.1 * freight - 0.32 * district) *
        (0.25 + 0.75 * smooth(250, 11000, town.population))
      const shore = corners.some((p) => p.wet) || h - water < 6
      const works = town.mine || town.industry || town.port
      const weights = {
        Houses: density < 0.88 ? 2.2 * (1 - density) : 0,
        Apartments: 0.16 + density,
        'High-rise': density > 0.57 && slope < 0.1 ? tier * density ** 5 * (main ? 2 : 0.7) : 0,
        Industry: works && (access < 185 || shore || district > 0.24) && r > 0.18 ? 1.5 + 2 * freight : 0,
        Park: 0.09 + slope + (shore ? 0.17 : 0),
        Waterfront: shore ? 4 : 0,
        Hospital: 0,
      }
      const key = hash(i, j, phase)
      const parcel: Parcel = {
        x,
        z,
        corners,
        key,
        density,
        weights,
        neighbors: [],
        zone: 'Park',
        options: zones.filter((z) => weights[z] > 0),
        level: Math.max(water + 3, 3 * Math.round(h / 3)),
      }
      sites.set(i + j * width, parcel)
    }

  // Survey shared block edges once. Only an avenue may skip a wet junction,
  // and it has to land on another dry, developable bank.
  function connect(a: Junction, b: Junction, avenue: boolean, across: boolean) {
    if (a.blocked || b.blocked || a.wet || b.wet) return
    const run = Math.hypot(b.x - a.x, b.z - a.z)
    if (Math.abs(a.h - b.h) > run * 0.16) return
    const x = (a.x + b.x) / 2,
      z = (a.z + b.z) / 2
    const { h, water } = sample(x, z)
    if (blocked(x, z) || (!avenue && h <= water) || Math.abs(Math.max(h, water) - (a.h + b.h) / 2) > 12)
      return
    const street = { a, b, avenue, across }
    a.links.push(street)
    b.links.push(street)
  }
  for (const [id, a] of nodes) {
    const j = Math.round(id / width),
      i = id - j * width
    for (const step of [1, width]) {
      const side = step === 1 ? width : 1
      const avenue = (step === 1 ? j : i) % spacing === 0
      const developed = (k: number) => sites.has(k) || sites.has(k - side)
      let end = id + step
      let b = nodes.get(end)
      if (avenue && b?.wet && !b.blocked) {
        for (let skip = 0; skip < 2 && b?.wet && !b.blocked; skip++) {
          end += step
          b = nodes.get(end)
        }
        // A river can consume the whole intervening plot. In that case
        // require frontage behind each landing instead of over the water.
        if (!developed(id - step) || !developed(end)) continue
      } else if (!developed(id)) continue
      if (b) connect(a, b, avenue, step === 1)
    }
  }
  collapseStreets(nodes, sites, width, phase)
  let hub = nodes.get(0)
  if (!hub?.links.length) {
    let best = Infinity
    for (const a of nodes.values()) {
      const d = (a.x - site.x) ** 2 + (a.z - site.z) ** 2
      if (a.links.length && d < best) {
        best = d
        hub = a
      }
    }
  }
  const reached = new Set(hub?.links.length ? [hub] : [])
  const streets = new Set<Street>()
  for (const a of reached)
    for (const street of a.links) {
      streets.add(street)
      reached.add(street.a)
      reached.add(street.b)
    }
  for (const node of nodes.values()) if (!reached.has(node)) node.links = []
  const blocks: Parcel[] = []
  let hospital: Parcel | undefined,
    best = Infinity
  for (const [id, b] of sites) {
    const frontage = b.corners.flatMap((a) =>
      a.links.filter((l) => streets.has(l) && l.a === a && b.corners.includes(l.b)),
    )
    if (!frontage.length) continue
    blocks.push(b)
    for (const step of [1, -1, width, -width]) {
      const neighbor = sites.get(id + step)
      if (neighbor) b.neighbors.push(neighbor)
    }
    if (
      town.population < 5500 ||
      !frontage.some((l) => l.avenue) ||
      corridor(b.x, b.z) < 52 ||
      b.corners.some((p) => p.blocked || p.wet || Math.abs(p.h - b.level) > 8)
    )
      continue
    const score = Math.abs(Math.hypot(b.x - site.x, b.z - site.z) - 0.32 * radius) + (b.key / 4294967296) * 90
    if (score < best) {
      best = score
      hospital = b
    }
  }
  const served = new Set(blocks)
  for (const b of blocks) b.neighbors = b.neighbors.filter((n) => served.has(n))
  collapseZones(blocks, hospital)
  return { streets: [...streets], blocks, hub: streets.size ? hub : undefined }
}

// Subdivide the street frontage. Perimeter buildings leave a shared
// courtyard, while mills and the hospital occupy larger parcels.
export function lots(
  b: Block,
  population: number,
  build: (x: number, z: number, a: number, d: number, c: number, s: number, h: number, style: number) => void,
) {
  const {
    zone,
    density,
    corners: [p, q, r, t],
  } = b
  if (zone === 'Park') return
  const width = Math.hypot(q.x - p.x, q.z - p.z),
    depth = Math.hypot(t.x - p.x, t.z - p.z)
  const c = (q.x - p.x) / width,
    s = (q.z - p.z) / width
  if (zone === 'Hospital') {
    for (const side of [-1, 1])
      for (const k of [-1, 0, 1])
        build(b.x + side * 22 * c - k * 18 * s, b.z + side * 22 * s + k * 18 * c, 9, 9, c, s, 14, 4.91)
    build(b.x, b.z, 13, 10, c, s, 22, 4.99)
    return
  }
  const mill = zone === 'Industry',
    house = zone === 'Houses',
    towers = zone === 'High-rise'
  const frontage = (a: Junction, b: Junction) => a.links.some((l) => l.a === a && l.b === b)
  const north = frontage(p, q),
    south = frontage(t, r),
    west = frontage(p, t),
    east = frontage(q, r)
  const nx = mill || towers ? 3 : house && width > 125 ? 5 : 4
  const nz = mill || towers || (house && b.key % 3 === 0) ? 2 : 3
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      // Keep rear gardens where the solver has joined two blocks.
      if (!((north && !j) || (south && j === nz - 1) || (west && !i) || (east && i === nx - 1))) continue
      const key = hash(i, j, b.key)
      if ((key & 255) / 256 > (house ? 0.47 + 0.52 * density : zone === 'Waterfront' ? 0.61 : 0.97)) continue
      const u = 0.09 + (0.82 * (i + 0.5)) / nx + (house ? (((key >> 12) & 3) - 1.5) * 0.006 : 0)
      const v = 0.1 + (0.8 * (j + 0.5)) / nz + (house ? (((key >> 14) & 3) - 1.5) * 0.014 : 0)
      const x = p.x + c * u * width - s * v * depth,
        z = p.z + s * u * width + c * v * depth
      const variation = (key >>> 16) / 65536
      // Keep an open strip along the water for public access.
      if (
        zone === 'Waterfront' &&
        b.corners.some((corner) => corner.wet && Math.hypot(x - corner.x, z - corner.z) < 63)
      )
        continue
      const tower = towers && variation > 0.32
      const height = tower
        ? 28 + (variation - 0.32) * (52 + 84 * smooth(50000, 950000, population))
        : mill
          ? 9 + 8 * variation
          : house
            ? 5 + 5 * variation
            : 8 + 9 * density + 12 * variation
      const style = (mill ? 3 : house ? 0 : tower ? 2 : 1) + variation
      const a = Math.min(12, (width * 0.35) / nx, house ? 5 + ((key >> 8) & 3) : 9 + ((key >> 8) & 3))
      const d = Math.min(12, (depth * 0.34) / nz, house ? 6 + ((key >> 10) & 3) : 9 + ((key >> 10) & 3))
      build(x, z, a, d, c, s, height, style)
    }
}
