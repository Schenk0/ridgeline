import type { Block, Junction, Site, Survey } from './cityPlan.ts'
import { hash, mix, noise, smooth } from './noise.ts'
import type { Point } from './roads.ts'

type Bank = Point & { height: number }
export type Front = Point & {
  c: number
  s: number
  half: number
  roll: number
  water: number
  access?: Junction
  shop?: Point & { height: number; tone: number }
  terrace?: Point
  pier?: boolean
}

// Trace the waterline in the town's own frame so the same bank gets
// the same buildings on either side of a flight chart change.
function* shoreline(site: Site, blocks: Block[], sample: Survey) {
  const step = 42
  const cells = new Map<number, Block[]>()
  const key = (i: number, j: number) => i * 65536 + j
  for (const b of blocks) {
    const x = b.x - site.x,
      z = b.z - site.z
    const u = Math.floor((site.c * x + site.s * z) / step),
      v = Math.floor((site.c * z - site.s * x) / step)
    for (let i = u - 5; i <= u + 5; i++)
      for (let j = v - 5; j <= v + 5; j++) {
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
    const x = site.x + step * (site.c * i - site.s * j),
      z = site.z + step * (site.s * i + site.c * j)
    const { h, water } = sample(x, z)
    const p = { x, z, height: h - water }
    lattice.set(k, p)
    return p
  }
  let scanned = 0
  for (const [k, adjacent] of cells) {
    if (++scanned % 128 === 0) yield
    const i = Math.round(k / 65536),
      j = k - i * 65536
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
    const crossings: Point[] = []
    for (let n = 0; n < 4; n++) {
      const p = corners[n],
        q = corners[(n + 1) % 4]
      const dry = p.height > 0
      if (dry === q.height > 0) continue
      const t = p.height / (p.height - q.height)
      crossings.push({ x: mix(p.x, q.x, t), z: mix(p.z, q.z, t) })
    }
    if (a.height <= 0) crossings.push(crossings.shift()!)
    for (let n = 0; n < crossings.length; n += 2) {
      const p = crossings[n],
        q = crossings[n + 1]
      const length = Math.hypot(q.x - p.x, q.z - p.z)
      if (length < 1e-6) continue
      const c = (q.x - p.x) / length,
        s = (q.z - p.z) / length
      const count = Math.ceil(length / 25)
      for (let m = 0; m < count; m++) {
        const t = (m + 0.5) / count
        const x = mix(p.x, q.x, t),
          z = mix(p.z, q.z, t)
        yield { x, z, c, s, half: length / (count * 2), adjacent, i, j, roll: hash(k, m, site.phase) }
      }
    }
  }
}

export function* waterfront(
  site: Site,
  blocks: Block[],
  sample: Survey,
  blocked: (x: number, z: number) => boolean,
) {
  const ends = new Map<number, Front[]>()
  function endpoint(front: Front, sign: number) {
    const x = Math.round(100 * (front.x + sign * front.half * front.c))
    const z = Math.round(100 * (front.z + sign * front.half * front.s))
    const key = x * 1e8 + z
    if (!ends.has(key)) ends.set(key, [])
    return ends.get(key)!
  }
  const served = new Set<Front>()
  const adjacentBlocks = new Map<Front, Block[]>()
  const busy = smooth(500, 40000, site.town.population)
  const shops: Point[] = []
  const piers: Point[] = []
  const entries: Point[] = []
  function near(p: Point, q: Point, r: number) {
    return (p.x - q.x) ** 2 + (p.z - q.z) ** 2 < r * r
  }
  for (const segment of shoreline(site, blocks, sample)) {
    if (!segment) {
      yield
      continue
    }
    const { x, z, c, s, half, adjacent, i, j, roll } = segment
    if (blocked(x, z)) continue
    const land = (v: number) => ({ x: x - s * v, z: z + c * v })
    const { water } = sample(x, z)
    const inside = land(25)
    const h = sample(inside.x, inside.z).h - water
    if (h <= 0 || h > 10) continue
    let gate: Junction | undefined,
      distance = 210 ** 2
    let density = 0
    for (const block of adjacent) {
      if (!near(inside, block, 180)) continue
      density = Math.max(density, block.density)
      for (const node of block.corners) {
        const dx = node.x - x,
          dz = node.z - z
        const d = dx * dx + dz * dz
        if (d >= distance || !node.links.length || dz * c - dx * s < 0) continue
        gate = node
        distance = d
      }
    }
    if (!gate) continue
    const front: Front = { x, z, c, s, half, water, roll }
    endpoint(front, -1).push(front)
    endpoint(front, 1).push(front)
    adjacentBlocks.set(
      front,
      adjacent.filter((b) => near(b, inside, 88)),
    )

    if (
      !entries.some((p) => near(p, front, 185)) &&
      Math.abs(gate.h - water - 2.5) < Math.sqrt(distance) * 0.18
    ) {
      let clear = true
      for (let u = 0.2; u < 1; u += 0.2) {
        const x1 = mix(x, gate.x, u),
          z1 = mix(z, gate.z, u)
        const ground = sample(x1, z1)
        if (ground.h < ground.water || blocked(x1, z1)) clear = false
      }
      if (clear) {
        front.access = gate
        entries.push(front)
        served.add(front)
      }
    }
    // Population supports longer rows of shops. Leave occasional
    // open stretches and clear space for paths down from the street.
    const market = noise(i, j, 5, site.phase) + density * 0.52 + busy * 0.4
    if (
      market > 0.15 &&
      !front.access &&
      h < 6 &&
      !blocked(inside.x, inside.z) &&
      !shops.some((p) => near(p, inside, 21.3))
    ) {
      front.shop = {
        ...inside,
        height: 6 + 3 * ((roll % 3) + Math.floor(2 * density)),
        tone: (roll >>> 8) % 4,
      }
      shops.push(inside)
    }
    // Only project a landing into open water with room beyond the end.
    if (market < 0.38 || piers.some((p) => near(p, front, 440))) continue
    const open = [-14, -40, -72, -110].every((v) => {
      const p = land(v)
      const bed = sample(p.x, p.z)
      return bed.h < bed.water - 0.35 && !blocked(p.x, p.z)
    })
    if (open) {
      front.pier = true
      piers.push(front)
    }
  }
  // Only keep stretches reachable from a street. A headland, a
  // protected site or a cliff can split the contour into separate runs.
  const lots = new Set<Block>()
  for (const front of served) {
    for (const sign of [-1, 1]) for (const next of endpoint(front, sign)) served.add(next)
    for (const b of adjacentBlocks.get(front)!) lots.add(b)
  }
  // Fit a second frontage facing the promenade where the mesh stops
  // short of the water. Reserve it before cutting the terrain into pages.
  for (const f of served) {
    yield
    if (f.access || busy < 0.2) continue
    for (const d of [51, 74, 97]) {
      const p = { x: f.x - f.s * d, z: f.z + f.c * d }
      if (blocked(p.x, p.z) || shops.some((q) => near(p, q, 22))) continue
      if (adjacentBlocks.get(f)!.some((b) => near(p, b, 44))) break
      if (frontsNearBank(p)) continue
      const h = sample(p.x, p.z).h
      if (h < f.water + 1.8 || h > f.water + 14) continue
      f.terrace = p
      shops.push(p)
      break
    }
  }
  function frontsNearBank(p: Point) {
    for (const q of served) if (near(p, q, 38)) return true
    return false
  }
  return { fronts: [...served], lots }
}
