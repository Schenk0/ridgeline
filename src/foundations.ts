import type { Block } from './cityPlan.ts'
import { clamp, mix, smooth } from './noise.ts'
import { cell, N, tile, type Page, type World } from './terrain.ts'

// Each page owns a list of oriented pads and an index for each 24 m cell.
// Repeating the few pads that straddle a seam keeps pages independent.
type District = NonNullable<World['districts']>
function address(start: number, id: number) {
  return 4 * (start + ((id - 1) & (tile - 1)) + ((id - 1) >> 6) * N)
}

export function foundations(
  city: District,
  page: Page,
  base: Float32Array,
  datum: Float32Array,
  width: number,
  halo: number,
) {
  const { pads, padIndex, shapes } = city
  const start = ((page.x * tile) & (N - 1)) + ((page.z * tile) & (N - 1)) * N
  const west = page.x * tile * cell,
    north = page.z * tile * cell
  for (let j = 0; j < tile; j++) padIndex.fill(0, 8 * (start + j * N), 8 * (start + j * N + tile))
  let count = 0
  function allocate() {
    if (count === tile * tile) throw Error('Foundation page full')
    return ++count
  }

  return (
    x: number,
    z: number,
    a: number,
    b: number,
    c: number,
    s: number,
    style: number,
    site?: Block | number,
  ) => {
    const u = (x - west) / cell,
      v = (z - north) / cell
    const rx = (Math.abs(c) * (a + 6) + Math.abs(s) * (b + 6)) / cell
    const rz = (Math.abs(s) * (a + 6) + Math.abs(c) * (b + 6)) / cell
    if (u + rx < 0 || u - rx >= tile || v + rz < 0 || v - rz >= tile) return
    const i = Math.floor(u),
      j = Math.floor(v),
      k = i + halo + (j + halo) * width
    const sample = (h: Float32Array) =>
      mix(mix(h[k], h[k + 1], u - i), mix(h[k + width], h[k + width + 1], u - i), v - j)
    const raw = sample(base)
    // Follow the block terrace on gentle slopes. Step down the hill when
    // reaching that terrace would require a large cut or fill.
    const level =
      typeof site === 'number'
        ? site
        : Math.max(sample(datum) + 1.5, clamp(site?.level ?? raw, raw - 4, raw + 4))
    const id = allocate(),
      at = address(start, id)
    pads[at] = x
    pads[at + 1] = z
    pads[at + 2] = Math.round(level * 8) / 8
    // Integer half-extents (5 bits each), direction (10 each), then land use.
    shapes[at + 3] =
      a |
      (b << 5) |
      (Math.round(511 + 511 * c) << 10) |
      (Math.round(511 + 511 * s) << 20) |
      (Math.min(3, Math.floor(style)) << 30)
    const reach = 12 * (Math.abs(c) + Math.abs(s)) + 6
    for (let row = Math.max(0, Math.floor(v - rz)); row <= Math.min(tile - 1, Math.floor(v + rz)); row++)
      for (let col = Math.max(0, Math.floor(u - rx)); col <= Math.min(tile - 1, Math.floor(u + rx)); col++) {
        const dx = (col + 0.5 - u) * cell,
          dz = (row + 0.5 - v) * cell
        if (Math.max(Math.abs(dx * c + dz * s) - a, Math.abs(dz * c - dx * s) - b) > reach) continue
        let slot = 8 * (start + col + row * N)
        // Seven references per texel, with a link for crowded intersections.
        while (padIndex[slot]) {
          if ((slot & 7) === 6) {
            const link = slot + 1
            if (!padIndex[link]) {
              padIndex[link] = allocate()
              const next = 2 * address(start, padIndex[link]) + 8 * N * N
              padIndex.fill(0, next, next + 8)
            }
            slot = 2 * address(start, padIndex[link]) + 8 * N * N
          } else slot++
        }
        padIndex[slot] = id
      }
  }
}

// Exact inside the walls. Between neighbouring pads the closer edge
// dominates, and the outer apron fades into the original terrain.
export function graded(city: District, x: number, z: number, h: number) {
  const i = Math.floor(x / cell) & (N - 1),
    j = Math.floor(z / cell) & (N - 1)
  const { pads, padIndex, shapes } = city
  let slot = 8 * (i + j * N)
  if (!padIndex[slot]) return h
  const start = (i & -tile) + (j & -tile) * N
  let total = 0,
    sum = 0,
    weight = 0
  while (padIndex[slot]) {
    const at = address(start, padIndex[slot])
    if ((slot++ & 7) === 7) {
      slot = 2 * at + 8 * N * N
      continue
    }
    const dx = x - pads[at],
      dz = z - pads[at + 1]
    const shape = shapes[at + 3]
    const c = ((shape >> 10) & 1023) / 511 - 1,
      s = ((shape >> 20) & 1023) / 511 - 1
    const edge = Math.max(
      Math.abs(dx * c + dz * s) - (shape & 31),
      Math.abs(dz * c - dx * s) - ((shape >> 5) & 31),
    )
    if (edge <= 0.1) return pads[at + 2]
    const w = 1 - smooth(0.1, 6, edge)
    const scale = w / Math.max(0.00001, 1 - w)
    total += scale
    sum += scale * pads[at + 2]
    weight = Math.max(weight, w)
  }
  return total ? mix(h, sum / total, weight) : h
}
