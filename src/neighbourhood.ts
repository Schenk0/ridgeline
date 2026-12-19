import { contains, overlaps, type Block, type Plot } from './cityPlan.ts'
import { hash } from './noise.ts'
import type { Point } from './roads.ts'

// Shared by the map and the terrain material lookup in shaders.ts.
export const lawn = 1,
  paving = 2,
  path = 3,
  garden = 4,
  vegetables = 5,
  patio = 6,
  play = 7,
  crossing = 8,
  loading = 9,
  parking = 10
// Small scenery shares the building renderer. Its styles follow the wharf pieces.
export const hedge = 13,
  shed = 14,
  bench = 15,
  planter = 16,
  stall = 17,
  fountain = 18,
  parasol = 19,
  counter = 20,
  chimney = 21,
  trailer = 22,
  cab = 23,
  lampPost = 24

function local(p: Plot, u: number, v: number) {
  return { x: p.x + p.c * u - p.s * v, z: p.z + p.s * u + p.c * v }
}
export function corners(p: Plot) {
  return [local(p, -p.a, -p.d), local(p, p.a, -p.d), local(p, p.a, p.d), local(p, -p.a, p.d)]
}

export type Home = Plot & { style: number; yard?: { depth: number; material: number } }

export function landscape(
  block: Block,
  homes: Home[],
  clear: (p: Plot) => boolean,
  paint: (points: Point[], material: number) => void,
  detail: (p: Plot, h: number, style: number) => void,
  tree: (p: Point, key: number) => void,
) {
  const { zone, key } = block,
    park = zone === 'Park',
    dense = zone !== 'Houses' && !park
  const industry = zone === 'Industry'
  if (!park && !industry && zone !== 'Waterfront' && !homes.length) return
  const reserved: Plot[] = [...homes]
  const fits = (p: Plot, gap = 1) =>
    corners(p).every((q) => contains(block, q.x, q.z)) &&
    !reserved.some((q) => overlaps(p, q, gap)) &&
    clear(p)
  function put(p: Plot, u: number, v: number, a: number, d: number, h: number, style: number) {
    const q = { ...local(p, u, v), a, d, c: p.c, s: p.s }
    detail(q, h, style)
    if (style >= stall && style < 18) detail({ ...q, a: a * 0.76, d: d * 0.72 }, 1.24, counter)
    if (style >= parasol && style < 20) detail({ ...q, a: 0.16, d: 0.16 }, h, counter)
  }
  // A waterfront block can straddle the river. Its walk supplies the
  // paving, leaving open banks and the opposite shore untouched.
  if (zone !== 'Waterfront') paint(block.corners, industry ? loading : dense ? paving : lawn)
  // Fit each garden to its own rear wall. Shorten it at a neighbour, a
  // street, or the inside of a corner before giving up the plot.
  for (const p of homes) {
    const n = Math.floor(p.style * 65536)
    if (p.style >= 2 || (dense && (n & 3) >= (zone === 'High-rise' ? 1 : 2))) continue
    for (let d = (dense ? 5 : 7) + ((n >> 2) & 3); d >= 3; d -= 2) {
      const a = p.a - 0.4
      const yard = { ...local(p, 0, p.d + d + 0.05), a, d, c: p.c, s: p.s }
      if (!fits(yard, 0.01)) continue
      reserved.push(yard)
      const material = [garden, vegetables, patio][(n >> 6) % 3]
      p.yard = { depth: d * 2, material }
      paint(corners(yard), material)
      for (const sign of [-1, 1]) put(yard, sign * (a - 0.35), 0, 0.35, d, 1.3, hedge)
      put(yard, 0, d - 0.35, a, 0.35, 1.25, hedge)
      if (material === garden || material === patio) tree(local(yard, a * 0.52, d * 0.35), n)
      if (material === garden && d > 5) tree(local(yard, -a * 0.5, -d * 0.33), n >> 1)
      if (material === patio) put(yard, -a * 0.45, -d * 0.4, 1.5, 1.5, 2.4, parasol + (n % 3) / 4)
      else if (d >= 5 && n & 8) put(yard, -a + 2.35, d - 2.25, 1.55, 1.45, 2.25, shed)
      break
    }
  }

  // Route walks through actual gaps in the frontage. Joined paths share
  // a landing inside the block. The surrounding park stays available for trees.
  const sides = block.corners
  let axis: Plot | undefined
  const walks: Plot[] = []
  for (let j = 0; j < 4; j++) {
    const i = (j + key) & 3,
      p = sides[i],
      q = sides[(i + 1) % 4]
    const road = p.links.find((l) => l.a === q || l.b === q)
    if (!road) continue
    const c = (q.x - p.x) / road.length,
      s = (q.z - p.z) / road.length
    const verge = road.avenue ? 11 : 6
    for (const f of [0.5, 0.31, 0.69]) {
      const x = p.x + (q.x - p.x) * f - s * verge,
        z = p.z + (q.z - p.z) * f + c * verge
      const dx = block.x - x,
        dz = block.z - z,
        len = Math.hypot(dx, dz)
      if (len < 5) continue
      const walk = {
        x: x + dx / 2,
        z: z + dz / 2,
        c: dx / len,
        s: dz / len,
        a: len / 2,
        d: park ? 1.85 : 1.35,
      }
      if (!fits(walk, 0.25)) continue
      paint(corners({ ...walk, a: walk.a + 1.6 }), path)
      if ((park || dense || road.avenue) && !p.wet && !q.wet) {
        paint(
          corners({ x: x + s * verge, z: z - c * verge, c, s, a: 1.75, d: road.avenue ? 7.8 : 3.1 }),
          crossing,
        )
      }
      walks.push(walk)
      axis ??= { x: block.x, z: block.z, c, s, a: 0, d: 0 }
      for (let u = 7 - walk.a; u < walk.a - 17; u += 10) {
        const point = local(walk, u, 4)
        const pocket = { ...walk, ...point, a: 2.1, d: 2.1 }
        if (fits(pocket)) {
          reserved.push(pocket)
          tree(point, hash(j, Math.floor(u), key))
          if (dense) put(pocket, 0, 0, 1.75, 1.75, 0.65, planter)
          else if (u < 0) put(pocket, 0, -1.4, 1.5, 0.42, 0.7, bench)
        }
      }
      break
    }
  }
  // The biggest clear sites get market stalls, a play court or a fountain.
  // Leave the central approach open on both sides.
  if (!axis && dense && homes.length) {
    // A paved courtyard can also be entered between corner buildings.
    const { c, s } = homes[0]
    axis = { x: block.x, z: block.z, c, s, a: 0, d: 0 }
  }
  if (axis && !industry && zone !== 'Hospital') {
    const type = (key >>> 5) % 7
    for (const size of [16, 12, 8, 5]) {
      const p = { ...axis, a: size, d: size * 0.78 }
      if (!fits(p)) continue
      reserved.push(p)
      const market = dense && type < 3 && size >= 8
      const green = !park && size >= 8 && (!dense || type === 6)
      const court = park && size >= 9 && type < 3
      paint(corners(p), court ? play : path)
      if (green) {
        // A shared green with a shaded seat and long planted borders.
        for (const side of [-1, 1]) {
          const v = side * (p.d - 3)
          put(p, 0, v, size * 0.82, 1.9, 0.55, planter)
          put(p, 0, v - side * 2.35, 1.7, 0.4, 0.7, bench)
          for (const u of [-size * 0.55, size * 0.55]) tree(local(p, u, v), hash(key, side, u))
        }
        break
      }
      if (court) {
        for (const side of [-1, 1]) put(p, side * (p.a - 1), 0, 0.28, 2.4, 1.4, bench)
      } else if (type === 4 || (park && type === 5)) {
        put(p, 0, 0, Math.min(4, size * 0.4), Math.min(4, size * 0.4), 0.84, fountain)
      }
      for (const side of [-1, 1]) {
        for (let i = 0; i < Math.floor(size / 4); i++) {
          const u = (i - (Math.floor(size / 4) - 1) / 2) * 5,
            v = side * (p.d - 2)
          if (market) put(p, u, v, 2, 1.45, 2.9, stall + ((key + i + side) & 3) * 0.25)
          else if (!court && size >= 9 && type === 3)
            put(p, u, v, 1.8, 1.8, 2.5, parasol + ((key + i) & 3) * 0.25)
          else if (!court) put(p, u, v, 1.65, 0.42, 0.7, bench)
        }
      }
      break
    }
  }
  reserved.push(...walks)
  // Follow each actual kerb with a broken row of trees. Keep entrances clear.
  for (const [i, p] of sides.entries()) {
    const q = sides[(i + 1) % 4]
    const road = p.links.find((l) => l.a === q || l.b === q)
    if (!road) continue
    const c = (q.x - p.x) / road.length,
      s = (q.z - p.z) / road.length
    const v = road.avenue ? 14 : 9
    for (let u = 14; u < road.length - 11; u += park ? 9 : 13) {
      const plot = { x: p.x + c * u - s * v, z: p.z + s * u + c * v, c, s, a: 2.4, d: 2.4 }
      if (!fits(plot, 1.2)) continue
      reserved.push(plot)
      tree(plot, hash(i, u, key))
      if (dense) put(plot, 0, 0, 1.8, 1.8, 0.5, planter)
      if (park && u % 2) put(plot, 0, 2.1, 1.5, 0.4, 0.7, bench)
    }
  }
  if (industry) {
    // Fit marked lorry bays around the perimeter, leaving a turning aisle
    // on the inner side. The cab faces the yard, clear of the street.
    for (const [j, p] of sides.entries()) {
      const q = sides[(j + 1) % 4]
      const length = Math.hypot(q.x - p.x, q.z - p.z)
      const c = (q.x - p.x) / length,
        s = (q.z - p.z) / length
      for (let u = 19; u < length - 14; u += 13) {
        const row = { x: p.x + c * u - s * 25, z: p.z + s * u + c * 25, c, s, a: 10, d: 9 }
        if (!fits(row, 2)) continue
        reserved.push(row)
        paint(corners(row), parking)
        for (const offset of [-7.5, -2.5, 2.5, 7.5]) {
          const roll = hash(u + offset, j, key)
          if (roll % 3 === 0) continue
          put(row, offset, -2, 1.4, 5.5, 3.9, trailer + (roll & 3) / 4)
          put(row, offset, 5.1, 1.35, 1.4, 3.2, cab + ((roll >> 2) & 3) / 4)
        }
      }
    }
    return
  }
  // Plant in the remaining pockets, away from walks, buildings and each other.
  for (let i = 0; i < (park ? 68 : dense ? 24 : 28); i++) {
    const n = hash(key, i, 339),
      q = sides[n & 3],
      r = sides[(n + 1) & 3]
    const u = ((n >> 2) & 255) / 256,
      v = 0.21 + (0.71 * (n >>> 10)) / 4194304
    const x = block.x + ((q.x - block.x) * (1 - u) + (r.x - block.x) * u) * v
    const z = block.z + ((q.z - block.z) * (1 - u) + (r.z - block.z) * u) * v
    const p = { x, z, a: 3, d: 3, c: 1, s: 0 }
    if (!fits(p, 2)) continue
    reserved.push(p)
    tree(p, n)
    if (dense) {
      put(p, 0, 0, 2.75, 2.75, 0.65, planter)
      if (n & 1) put(p, 0, -3.3, 1.8, 0.47, 0.77, bench)
    }
  }
}
