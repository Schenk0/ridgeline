import type { Block, Junction, Site, Survey } from './cityPlan.ts'
import { hash, mix, noise, smooth } from './noise.ts'
import type { Point } from './roads.ts'
import { cell } from './terrain.ts'

type Bank = Point & { height: number }
type Crossing = Point & { edge: number }
type Segment = { a: Crossing; b: Crossing; adjacent: Block[] }
export type Front = Point & {
  c: number
  s: number
  half: number
  roll: number
  water: number
  walk: Point[]
  access?: Junction
  shop?: Point & { height: number; style: number }
  terrace?: Point
  pier?: boolean
}

// Trace the actual terrain grid. A narrow reach can be just one wet
// sample across, so a separate survey grid may miss it entirely.
function* shoreline(blocks: Block[], sample: Survey) {
  const cells = new Map<number, Block[]>()
  const key = (i: number, j: number) => i * 65536 + j
  let scanned = 0
  for (const b of blocks) {
    if (++scanned % 128 === 0) yield
    const u = Math.floor(b.x / (2 * cell)), v = Math.floor(b.z / (2 * cell))
    for (let i = u - 4; i <= u + 4; i++)
      for (let j = v - 4; j <= v + 4; j++) {
        const k = key(i, j)
        if (!cells.has(k)) cells.set(k, [])
        cells.get(k)!.push(b)
      }
  }
  const lattice = new Map<number, Bank>()
  function point(i: number, j: number) {
    const k = key(i, j)
    const saved = lattice.get(k)
    if (saved) return saved
    const x = cell * i, z = cell * j
    const { h, water } = sample(x, z)
    const p = { x, z, height: h - water }
    lattice.set(k, p)
    return p
  }
  const segments = new Map<number, Segment>()
  const incoming = new Set<number>()
  // Find water with a coarse survey. Follow every intersected edge at
  // full resolution without sampling the whole inland street grid.
  const queue = new Set<number>()
  for (const k of cells.keys()) {
    if (++scanned % 128 === 0) yield
    const i = Math.round(k / 65536), j = k - i * 65536
    if (point(2 * i, 2 * j).height > 2) continue
    for (const x of [2 * i - 1, 2 * i])
      for (const z of [2 * j - 1, 2 * j]) queue.add(key(x, z))
  }
  for (const k of queue) {
    if (++scanned % 128 === 0) yield
    const i = Math.round(k / 65536), j = k - i * 65536
    const adjacent = cells.get(key(i >> 1, j >> 1))
    if (!adjacent) continue
    const a = point(i, j),
      b = point(i + 1, j),
      d = point(i, j + 1),
      e = point(i + 1, j + 1)
    if (
      Math.min(a.height, b.height, d.height, e.height) > 0 ||
      Math.max(a.height, b.height, d.height, e.height) <= 0
    )
      continue
    // Walk from a dry-to-wet crossing to the next wet-to-dry crossing.
    // The left normal always points inland, including on the opposite bank.
    const corners = [a, b, e, d]
    const crossings: Crossing[] = []
    for (let n = 0; n < 4; n++) {
      const p = corners[n],
        q = corners[(n + 1) % 4]
      const dry = p.height > 0
      if (dry === q.height > 0) continue
      queue.add(k + [-1, 65536, 1, -65536][n])
      // Join by grid edge, independent of floating point coordinates.
      const edge = 2 * key(i + Number(n === 1), j + Number(n === 2)) + (n & 1)
      const t = p.height / (p.height - q.height)
      crossings.push({ x: mix(p.x, q.x, t), z: mix(p.z, q.z, t), edge })
    }
    if (a.height <= 0) crossings.push(crossings.shift()!)
    for (let n = 0; n < crossings.length; n += 2) {
      const a = crossings[n], b = crossings[n + 1]
      segments.set(a.edge, { a, b, adjacent })
      incoming.add(b.edge)
    }
  }
  // Start at open ends, then handle closed contours. Space parcels along
  // the bank by arc length so grid corners don't leave wedge-shaped gaps.
  for (const closed of [false, true]) {
    for (const [start] of segments) {
      if (!closed && incoming.has(start)) continue
      const points: (Point & { part: Segment })[] = []
      let remaining = 0
      let part = segments.get(start)
      while (part) {
        const { a, b } = part
        segments.delete(a.edge)
        const length = Math.hypot(b.x - a.x, b.z - a.z)
        for (; remaining < length; remaining += cell) {
          const t = remaining / length
          points.push({ x: mix(a.x, b.x, t), z: mix(a.z, b.z, t), part })
        }
        remaining -= length
        part = segments.get(b.edge)
      }
      // Ease raster kinks over one parcel on each side.
      yield points.map((p, i) => {
        const a = points[i - 1] ?? p, b = points[i + 1] ?? p
        return { x: (a.x + 2 * p.x + b.x) / 4, z: (a.z + 2 * p.z + b.z) / 4, part: p.part }
      })
    }
  }
}

export function* waterfront(
  site: Site,
  blocks: Block[],
  sample: Survey,
  blocked: (x: number, z: number) => boolean,
) {
  const fronts: Front[] = []
  const lots = new Set<Block>()
  const busy = smooth(500, 40000, site.town.population)
  const shops: Point[] = []
  const piers: Point[] = []
  function near(p: Point, q: Point, r: number) {
    return (p.x - q.x) ** 2 + (p.z - q.z) ** 2 < r * r
  }
  for (const points of shoreline(blocks, sample)) {
    if (!points) {
      yield
      continue
    }
    const run: { front: Front; gate: Junction; part: Segment; market: number }[] = []
    function* finish() {
      if (run.length < 4) return
      // Connect both ends to the street mesh, adding cross paths through
      // longer rows. Check each link on land, including at a tributary.
      let first = -1, last = -1
      for (let k = 0; k < run.length; k++) {
        const { front: f, gate } = run[k]
        if (last >= 0 && k - last < (k === run.length - 1 ? 3 : 6)) continue
        const p = promenade(f)
        const length = Math.hypot(p.x - gate.x, p.z - gate.z)
        if (Math.abs(gate.h - f.water - 2.5) > 2 + length * 0.16) continue
        let clear = true
        for (let u = 0; u < 1; u += 16 / length) {
          const x = mix(p.x, gate.x, u), z = mix(p.z, gate.z, u)
          const ground = sample(x, z)
          if (ground.h <= ground.water || blocked(x, z)) {
            clear = false
            break
          }
        }
        if (!clear) continue
        if (first < 0) first = k
        last = k
        f.access = gate
      }
      if (first < 0 || last === first) return
      // End at the connecting path, narrowing the last panel to its width.
      for (const k of [first, last]) {
        const f = run[k].front, p = promenade(f)
        const i = Number(k === last)
        f.walk[i] = { x: p.x + 2.5 * f.s, z: p.z - 2.5 * f.c }
        f.walk[3 - i] = { x: p.x - 2.5 * f.s, z: p.z + 2.5 * f.c }
      }
      for (let k = first; k <= last; k++) {
        if (k % 32 === 0) yield
        const { front: f, part, market } = run[k]
        fronts.push(f)
        const land = (v: number) => ({ x: f.x - f.s * v, z: f.z + f.c * v })
        const inside = land(29)
        for (const b of part.adjacent) if (near(b, inside, 88)) lots.add(b)
        if (f.access) continue
        if (market > 0.15 && !shops.some((p) => near(p, inside, 21.3))) {
          f.shop = {
            ...inside,
            height: 6 + 3 * ((f.roll % 4) + Math.floor(2 * busy)),
            style: f.roll & 16 ? 1 + (f.roll >>> 8) / 16777216 : 4.35 + ((f.roll >>> 8) % 4) * 0.1,
          }
          shops.push(inside)
        }
        if (market < 0.38 || piers.some((p) => near(p, f, 440))) continue
        if ([-14, -40, -72, -110].every((v) => {
          const p = land(v)
          const bed = sample(p.x, p.z)
          return bed.h < bed.water - 0.35 && !blocked(p.x, p.z)
        })) {
          f.pier = true
          piers.push(f)
        }
      }
    }
    // Both sides of a joint use exactly the same two vertices.
    const section = points.map((p, k) => {
      const a = points[k - 1] ?? p, b = points[k + 1] ?? p
      const length = Math.hypot(b.x - a.x, b.z - a.z)
      const offset = (v: number) => ({
        x: p.x - (b.z - a.z) * v / length,
        z: p.z + (b.x - a.x) * v / length,
      })
      return [offset(12), offset(22)]
    })
    for (let k = 1; k < points.length; k++) {
      if (k % 64 === 0) yield
      const a = points[k - 1], b = points[k]
      const { part } = a
      const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2
      const length = Math.hypot(b.x - a.x, b.z - a.z)
      const c = (b.x - a.x) / length, s = (b.z - a.z) / length
      // Stop before the inside edge folds back on a tight headland.
      const rear = section[k][1], prev = section[k - 1][1]
      const room = (rear.x - prev.x) * c + (rear.z - prev.z) * s
      const inside = { x: x - s * 29, z: z + c * 29 }
      const { water } = sample(x, z)
      const ground = sample(inside.x, inside.z)
      let gate: Junction | undefined, distance = 210 ** 2, density = 0
      if (
        length > 15 && room > 5 &&
        ground.h > Math.max(ground.water, water) && ground.h - water < 11 &&
        !blocked(x, z) && !blocked(inside.x, inside.z)
      ) {
        for (const block of part.adjacent) {
          if (!near(inside, block, 180)) continue
          density = Math.max(density, block.density)
          for (const node of block.corners) {
            const dx = node.x - x, dz = node.z - z
            const d = dx * dx + dz * dz
            if (d >= distance || !node.links.length || dz * c - dx * s < 0) continue
            gate = node
            distance = d
          }
        }
      }
      if (!gate) {
        yield* finish()
        run.length = 0
        continue
      }
      const dx = x - site.x, dz = z - site.z
      const u = (site.c * dx + site.s * dz) / cell, v = (site.c * dz - site.s * dx) / cell
      const roll = hash(Math.round(u), Math.round(v), site.phase)
      const walk = [section[k - 1][0], section[k][0], section[k][1], section[k - 1][1]]
      const front = { x, z, c, s, half: length / 2, water, roll, walk }
      const market = noise(u, v, 9, site.phase) + density * 0.52 + busy * 0.4
      run.push({ front, gate, market, part })
    }
    yield* finish()
  }
  // Face the second row onto gaps in the first, with a footpath to
  // the river instead of paving the whole strip back to the street.
  for (const f of fronts) {
    yield
    if (f.access || f.shop || busy < 0.2) continue
    const p = { x: f.x - f.s * 54, z: f.z + f.c * 54 }
    if (blocked(p.x, p.z) || shops.some((q) => near(p, q, 22))) continue
    const { h, water } = sample(p.x, p.z)
    if (h < Math.max(water, f.water) + 1.8 || h > f.water + 14) continue
    if (fronts.some((q) => near(p, q, 38))) continue
    f.terrace = p
    shops.push(p)
  }
  return { fronts, lots }
}

export function promenade(f: Front) {
  return { x: f.x - f.s * 17, z: f.z + f.c * 17 }
}
