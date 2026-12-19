import { complete } from './generation.ts'
import { waterfront, type Front } from './waterfront.ts'
import { cityMesh } from './cityMesh.ts'
import { frontier } from './migration.ts'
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
export type Site = Point & {
  town: Pick<Town, 'traffic' | 'population' | 'port' | 'industry' | 'mine'>
  radius: number
  c: number
  s: number
  phase: number
}
export type Survey = (x: number, z: number) => { h: number; water: number }
export type Junction = Point & {
  id: number
  density: number
  h: number
  wet: boolean
  blocked: boolean
  links: Street[]
}
type Street = { a: Junction; b: Junction; avenue: boolean; bridge: boolean; length: number }
export type Block = Point & {
  corners: Junction[]
  key: number
  density: number
  level: number
  zone: Zone
}
export function contains(b: { corners: Point[] }, x: number, z: number) {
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

function* collapseZones(blocks: Parcel[], hospital?: Parcel) {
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
    if (i % 128 === 0) yield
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
function* collapseStreets(nodes: Junction[], phase: number) {
  type Tile = { node: Junction; choices: Street[][]; density: number; key: number }
  const tiles = new Map<Junction, Tile>()
  const degree = nodes.reduce((max, a) => Math.max(max, a.links.length), 0)
  const buckets = Array.from({ length: 1 << degree }, () => new Set<Tile>())
  const pending = new Set<Tile>()
  function restrict(tile: Tile, choices: Street[][]) {
    buckets[tile.choices.length].delete(tile)
    tile.choices = choices
    if (choices.length > 1) buckets[choices.length].add(tile)
    pending.add(tile)
  }
  for (const node of nodes) {
    if (node.id % 256 === 0) yield
    if (!node.links.length) continue
    const key = hash(node.id, 71, phase)
    const density = node.density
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
  let processed = 0
  while (true) {
    // Propagate fixed exits and closed sides to a fixed point before
    // choosing another tile, including constraints forced by the shore.
    for (const tile of pending) {
      if (++processed % 256 === 0) yield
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
      if (exits.length > 4) return 0.2 * density + 0.01
      if (exits.length === 4) return 0.4 + 20 * density ** 3
      if (exits.length === 3) return 1 + 2 * density
      if (exits.length === 1) return 0.55
      // Prefer long continuous streets to alternating right-angle turns.
      const a = opposite(exits[0], tile.node),
        b = opposite(exits[1], tile.node)
      const cosine =
        ((a.x - tile.node.x) * (b.x - tile.node.x) + (a.z - tile.node.z) * (b.z - tile.node.z)) /
        (exits[0].length * exits[1].length)
      return cosine < -0.8 ? 4 - 3 * density : 0.42
    })
    restrict(tile, [chosen])
  }
  for (const tile of tiles.values()) tile.node.links = tile.choices[0]
}

function opposite(l: Street, a: Junction) {
  return l.a === a ? l.b : l.a
}

export function nearestJunction(p: Point, nodes: Junction[], reach = Infinity) {
  let gate: Junction | undefined,
    best = reach ** 2
  for (const a of nodes) {
    const d = (a.x - p.x) ** 2 + (a.z - p.z) ** 2
    if (d < best) {
      best = d
      gate = a
    }
  }
  return gate
}

// Widen a connected run of existing streets from an entrance to the
// first avenue. Trucks follow these junctions without laying extra asphalt.
export function feed(gate: Junction) {
  const queue = [gate]
  const parent = new Map<Junction, Junction>()
  for (const a of queue) {
    if (a.links.some((l) => l.avenue)) {
      const path: Junction[] = []
      for (let b = a; b !== gate;) {
        path.push(b)
        const prev = parent.get(b)!
        b.links.find((l) => l.a === prev || l.b === prev)!.avenue = true
        b = prev
      }
      return path.reverse()
    }
    for (const l of a.links) {
      const b = opposite(l, a)
      if (b === gate || parent.has(b)) continue
      parent.set(b, a)
      queue.push(b)
    }
  }
  return []
}

function connected(nodes: Junction[]) {
  const seen = new Set<Junction>()
  let largest: Junction[] = []
  for (const start of nodes) {
    if (!start.links.length || seen.has(start)) continue
    const group = [start]
    seen.add(start)
    for (const a of group)
      for (const l of a.links) {
        const b = opposite(l, a)
        if (!seen.has(b)) {
          seen.add(b)
          group.push(b)
        }
      }
    if (group.length > largest.length) largest = group
  }
  return largest
}

// Trace several through streets between opposite edges of the settlement.
// Offset their endpoints so they serve different neighbourhoods. A turn
// costs a little extra, and nearby routes can share a stretch of avenue.
function* avenues(nodes: Junction[], site: Site, c: number, s: number) {
  const group = connected(nodes)
  if (!group.length) return
  const r = site.radius
  const count = Math.max(1, Math.round(r / 410))
  for (let axis = 0; axis < 2; axis++) {
    for (let i = 0; i < count; i++) {
      yield
      const end = (sign: number) => {
        const offset = r * (1.64 * ((i + 0.5) / count - 0.5) + 0.13 * sign * noise(i, axis, 1.7, site.phase))
        return nearestJunction(
          { x: site.x + sign * r * c - offset * s, z: site.z + sign * r * s + offset * c },
          group,
        )!
      }
      const start = end(-1),
        goal = end(1)
      const prev: Street[] = []
      const { offer, take, distance } = frontier(nodes.length)
      offer(start.id, 0)
      for (let k = take(); k >= 0 && k !== goal.id; k = take()) {
        const a = nodes[k],
          last = prev[k]
        const from = last && opposite(last, a)
        for (const l of a.links) {
          const b = opposite(l, a)
          const bend = from
            ? 1 - ((a.x - from.x) * (b.x - a.x) + (a.z - from.z) * (b.z - a.z)) / (last.length * l.length)
            : 0
          if (
            offer(b.id, distance[k] + l.length * (l.avenue ? 0.86 : 1) + 86 * bend + Math.abs(a.h - b.h) * 2)
          )
            prev[b.id] = l
        }
      }
      for (let a = goal; a !== start;) {
        const l = prev[a.id]
        l.avenue = true
        a = opposite(l, a)
      }
    }
    const turn = -s
    s = c
    c = turn
  }
}

// Plan a whole settlement once, independent of the order terrain pages arrive.
export function cityPlan(...args: Parameters<typeof planCity>) {
  return complete(planCity(...args))
}

export function* planCity(
  site: Site,
  sample: Survey,
  blocked: (x: number, z: number) => boolean,
  corridor: (x: number, z: number) => number,
): Generator<void, { streets: Street[]; blocks: Block[]; junctions: Junction[]; fronts: Front[] }> {
  const { town, phase, radius } = site
  const elevation = (u: number, v: number) =>
    sample(site.x + site.c * u - site.s * v, site.z + site.s * u + site.c * v).h
  const dx = elevation(180, 0) - elevation(-180, 0),
    dz = elevation(0, 180) - elevation(0, -180)
  const turn = Math.hypot(dx, dz) > 14 ? Math.atan2(-dx, dz) : 0
  const c = site.c * Math.cos(turn) - site.s * Math.sin(turn)
  const s = site.s * Math.cos(turn) + site.c * Math.sin(turn)
  const mesh = yield* cityMesh(1.24 * radius, phase)
  const nodes: Junction[] = []
  const surveyed: Junction[] = []
  function junction(i: number) {
    if (surveyed[i]) return surveyed[i]
    const { x: u, z: v } = mesh.vertices[i]
    const x = site.x + c * u - s * v,
      z = site.z + s * u + c * v
    const { h, water } = sample(x, z)
    const a: Junction = {
      id: nodes.length,
      x,
      z,
      h: Math.max(h, water),
      wet: h <= water,
      blocked: blocked(x, z),
      density: 0,
      links: [],
    }
    nodes.push(a)
    surveyed[i] = a
    return a
  }
  const sites: Parcel[] = []
  const low = new Set<Block>()
  const tier = smooth(9000, 230000, town.population)
  const freight = clamp(Math.log1p(town.traffic) / 9)
  for (const [i, face] of mesh.blocks.entries()) {
    if (i % 64 === 0) yield
    const u = face.reduce((sum, k) => sum + mesh.vertices[k].x, 0) / 4,
      v = face.reduce((sum, k) => sum + mesh.vertices[k].z, 0) / 4
    const r = Math.hypot(u, v) / radius
    if (r > 1.24) continue
    const x = site.x + c * u - s * v,
      z = site.z + s * u + c * v
    if (blocked(x, z)) continue
    const { h, water } = sample(x, z)
    if (h < water + 2.5) continue
    const corners = face.map(junction)
    const slope = Math.max(...corners.map((p) => Math.abs(h - p.h))) / 78
    if (slope > 0.26) continue
    const access = corridor(x, z)
    const distance = r + 0.26 * noise(u, v, 570, phase) * r + slope * 0.58 - (access < 120 ? 0.12 : 0)
    if (distance > 1) continue

    const district = noise(v, u, 620, phase)
    const density =
      clamp(1 - smooth(0.08, 1, distance) + 0.1 * freight - 0.32 * district) *
      (0.25 + 0.75 * smooth(250, 11000, town.population))
    const shore = corners.some((p) => p.wet) || h - water < 6
    const works = town.mine || town.industry || town.port
    const weights = {
      Houses: density < 0.88 ? 2.2 * (1 - density) : 0,
      Apartments: 0.16 + density,
      'High-rise': density > 0.57 && slope < 0.1 ? tier * density ** 5 : 0,
      Industry: works && (access < 185 || shore || district > 0.24) && r > 0.18 ? 1.5 + 2 * freight : 0,
      Park: 0.09 + slope + (shore ? 0.17 : 0),
      Waterfront: 0,
      Hospital: 0,
    }
    const key = hash(i, 23, phase)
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
    if (shore || h - water < 24) low.add(parcel)
    sites.push(parcel)
    for (const a of corners) a.density = Math.max(a.density, density)
  }

  function connect(a: Junction, b: Junction, bridge = false) {
    if (a.blocked || b.blocked || a.wet || b.wet) return
    const length = Math.hypot(b.x - a.x, b.z - a.z)
    if (Math.abs(a.h - b.h) > length * 0.16) return
    const x = (a.x + b.x) / 2,
      z = (a.z + b.z) / 2
    const { h, water } = sample(x, z)
    const wet = h <= water
    if (blocked(x, z) || bridge !== wet || Math.abs(Math.max(h, water) - (a.h + b.h) / 2) > 12) return
    const edge = { a, b, length, avenue: bridge, bridge }
    a.links.push(edge)
    b.links.push(edge)
    return edge
  }
  const owners = new Map<number, Parcel>()
  const shore = new Set<Junction>()
  for (const [i, parcel] of sites.entries()) {
    if (i % 128 === 0) yield
    parcel.corners.forEach((a, i) => {
      const b = parcel.corners[(i + 1) % 4]
      const key = Math.min(a.id, b.id) * nodes.length + Math.max(a.id, b.id)
      const neighbor = owners.get(key)
      if (neighbor) {
        parcel.neighbors.push(neighbor)
        neighbor.neighbors.push(parcel)
        owners.delete(key)
      } else {
        owners.set(key, parcel)
        if (a.wet !== b.wet) shore.add(a.wet ? b : a)
        else if (!a.wet && !connect(a, b)) {
          const q = sample((a.x + b.x) / 2, (a.z + b.z) / 2)
          if (q.h <= q.water) {
            shore.add(a)
            shore.add(b)
          }
        }
      }
    })
  }
  // A wide river can remove an entire row of blocks, leaving dry
  // corners on both sides. Include the exposed edges of that gap.
  for (const key of owners.keys()) {
    shore.add(nodes[Math.floor(key / nodes.length)])
    shore.add(nodes[key % nodes.length])
  }
  // Prefer short spans between developed banks. Reject pairs running
  // along a shore or sharing a landing with an existing crossing.
  const banks = [...shore].filter((a) => a.links.length)
  const spans: { a: Junction; b: Junction; length: number }[] = []
  for (const [i, a] of banks.entries()) {
    if (i % 64 === 0) yield
    for (let j = 0; j < i; j++) {
      const b = banks[j]
      const length = Math.hypot(a.x - b.x, a.z - b.z)
      if (length < 345) spans.push({ a, b, length })
    }
  }
  function facesBank(a: Junction, b: Junction, length: number) {
    return a.links.every((l) => {
      const q = opposite(l, a)
      return (q.x - a.x) * (b.x - a.x) + (q.z - a.z) * (b.z - a.z) < 0.7 * length * l.length
    })
  }
  const bridges: Street[] = []
  for (const { a, b, length } of spans.sort((u, v) => u.length - v.length)) {
    if (bridges.some((l) => Math.hypot(l.a.x + l.b.x - a.x - b.x, l.a.z + l.b.z - a.z - b.z) < 920)) continue
    if (!facesBank(a, b, length) || !facesBank(b, a, length)) continue
    if (
      blocked((3 * a.x + b.x) / 4, (3 * a.z + b.z) / 4) ||
      blocked((a.x + 3 * b.x) / 4, (a.z + 3 * b.z) / 4)
    )
      continue
    const span = connect(a, b, true)
    if (span) {
      // The quay stands 2.65 m above water. Grade every street sharing
      // the landing to the same elevation as the bridge approach.
      for (const p of [a, b]) p.h = Math.max(p.h, sample(p.x, p.z).water + 3.2)
      bridges.push(span)
    }
  }
  yield* avenues(nodes, site, c, s)
  yield* collapseStreets(nodes, phase)
  yield
  const reached = new Set(connected(nodes))
  const streets = new Set<Street>()
  for (const a of nodes) {
    if (!reached.has(a)) a.links = []
    else for (const l of a.links) streets.add(l)
  }
  const blocks: Parcel[] = []
  let hospital: Parcel | undefined,
    best = Infinity
  for (const b of sites) {
    const frontage = b.corners.flatMap((a) =>
      a.links.filter((l) => streets.has(l) && l.a === a && b.corners.includes(l.b)),
    )
    if (!frontage.length) continue
    const main = frontage.some((l) => l.avenue)
    b.weights['High-rise'] *= main ? 2 : 0.7
    blocks.push(b)
    if (
      town.population < 5500 ||
      !main ||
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
  yield
  const { fronts, lots } = yield* waterfront(
    site,
    blocks.filter((b) => low.has(b)),
    sample,
    blocked,
  )
  for (const b of blocks)
    if (lots.has(b)) {
      b.options = ['Waterfront']
      b.weights.Waterfront = 1
    }
  yield* collapseZones(blocks, hospital)
  return { streets: [...streets], blocks, junctions: [...reached], fronts }
}

export type Plot = Point & { a: number; d: number; c: number; s: number }

// Project both rectangles onto each pair of edges, including skew corners.
export function overlaps(p: Plot, q: Plot, gap = 0) {
  const x = p.x - q.x,
    z = p.z - q.z
  const u = Math.abs(p.c * q.c + p.s * q.s),
    v = Math.abs(p.s * q.c - p.c * q.s)
  return (
    Math.abs(x * p.c + z * p.s) < p.a + q.a * u + q.d * v + gap &&
    Math.abs(z * p.c - x * p.s) < p.d + q.d * u + q.a * v + gap &&
    Math.abs(x * q.c + z * q.s) < q.a + p.a * u + p.d * v + gap &&
    Math.abs(z * q.c - x * q.s) < q.d + p.d * u + p.a * v + gap
  )
}

// Subdivide the street frontage. Perimeter buildings leave a shared
// courtyard, while mills and the hospital occupy larger parcels.
export function lots(
  b: Block,
  population: number,
  build: (x: number, z: number, a: number, d: number, c: number, s: number, h: number, style: number) => void,
) {
  const { zone, density, corners } = b
  if (zone === 'Park') return
  const mill = zone === 'Industry',
    house = zone === 'Houses',
    towers = zone === 'High-rise'
  const placed: Plot[] = []
  function fits(x: number, z: number, a: number, d: number, c: number, s: number) {
    for (const side of [-1, 1])
      for (const end of [-1, 1]) {
        if (!contains(b, x + side * a * c - end * d * s, z + side * a * s + end * d * c)) return false
      }
    return true
  }
  for (const [j, p] of corners.entries()) {
    const q = corners[(j + 1) % 4]
    const road = p.links.find((l) => opposite(l, p) === q)
    if (!road) continue
    const c = (q.x - p.x) / road.length,
      s = (q.z - p.z) / road.length
    if (zone === 'Hospital') {
      build(b.x, b.z, 13, 10, c, s, 22, 4.99)
      for (const side of [-1, 1])
        for (const k of [-1, 0, 1]) {
          const x = b.x + side * 23 * c - k * 19 * s,
            z = b.z + side * 23 * s + k * 19 * c
          if (fits(x, z, 11, 11, c, s)) build(x, z, 9, 9, c, s, 14, 4.91)
        }
      return
    }
    // Lots along this face are already separated by their frontage.
    const otherFaces = placed.length
    const width = house ? 19 : mill || towers ? 29 : 18
    const count = Math.max(1, Math.floor((road.length - 14) / width))
    const step = (road.length - 14) / count
    for (let i = 0; i < count; i++) {
      const key = hash(i, j, b.key)
      if ((key & 255) / 256 > (house ? 0.59 + 0.4 * density : 0.98)) continue
      // Retain a passage into the block on one frontage.
      if (j === (b.key & 3) && count > 2 && i === Math.floor(count / 2)) continue
      const a = house
        ? 5 + ((key >> 8) & 3)
        : Math.min(12, Math.floor((step - 1) / 2) - ((key >> 8) & (mill || towers ? 3 : 1)))
      const d = (house ? 5 : 8) + ((key >> 10) & 3)
      const u = 7 + step * (i + 0.5),
        v = d + (road.avenue ? 11 : 6) + (house ? (key >> 12) & 3 : 0)
      const x = p.x + c * u - s * v,
        z = p.z + s * u + c * v
      const plot = { x, z, a, d, c, s }
      if (!fits(x, z, a + 3, d + 3, c, s) || placed.some((l, k) => k < otherFaces && overlaps(l, plot, 1.3)))
        continue
      const variation = (key >>> 16) / 65536
      const tower = towers && variation > 0.32
      const height = tower
        ? 28 + (variation - 0.32) * (52 + 84 * smooth(50000, 950000, population))
        : mill
          ? 9 + 8 * variation
          : house
            ? 5 + 5 * variation
            : 8 + 9 * density + 12 * variation
      const style = (mill ? 3 : house ? 0 : tower ? 2 : 1) + variation
      placed.push(plot)
      build(x, z, a, d, c, s, height, style)
    }
  }

  if (!placed.length || house) return
  if (mill) {
    // Face the storage rows along the sheds. Keep a truck aisle behind each
    // loading door and leave the centre of the yard open for turning.
    const sheds = placed.length
    for (let i = 0; i < sheds; i++) {
      const p = placed[i]
      const n = hash(i, 41, b.key)
      if (n % 3 === 0) continue
      const tanks = (n & 3) === 0
      for (const u of tanks ? [-6, 6] : [-8, -3, 2, 7]) {
        const v = p.d + 14
        const x = p.x + p.c * u - p.s * v,
          z = p.z + p.s * u + p.c * v
        const a = tanks ? 5 : 2,
          d = tanks ? 5 : 6
        const slot = { ...p, x, z, a, d }
        if (!fits(x, z, a + 7, d + 7, p.c, p.s) || placed.some((l) => overlaps(l, slot, 0.9))) continue
        const roll = hash(u, i, n)
        placed.push(slot)
        build(
          x,
          z,
          a,
          d,
          p.c,
          p.s,
          tanks ? 14 + (n & 4) : 3 + (roll % 3) * 3,
          tanks ? 4.75 : 4.25 + (roll & 3) / 100,
        )
      }
    }
    return
  }
  // On large blocks, line the inside of a missing street edge with a
  // lower row facing the common court. Leave gaps at both ends for access.
  for (const [j, p] of corners.entries()) {
    const q = corners[(j + 1) % 4]
    if (p.links.some((l) => opposite(l, p) === q)) continue
    const length = Math.hypot(p.x - q.x, p.z - q.z)
    const c = (p.x - q.x) / length,
      s = (p.z - q.z) / length
    const count = Math.floor((length - 26) / 18)
    for (let i = 0; i < count; i++) {
      const n = hash(j, i, b.key + 77)
      const u = (length * (i + 0.5)) / count,
        v = 11 + ((n >> 3) & 3)
      const x = q.x + u * c + s * v,
        z = q.z + u * s - c * v
      const a = 6 + (n & 1),
        d = 6 + ((n >> 1) & 1)
      const plot = { x, z, a, d, c, s }
      if (!fits(x, z, a + 3, d + 3, c, s) || placed.some((l) => overlaps(plot, l, 3))) continue
      placed.push(plot)
      build(x, z, a, d, c, s, 8 + ((n >> 7) & 7), 1 + (0.67 * (n >>> 10)) / 4194304)
    }
  }
}
