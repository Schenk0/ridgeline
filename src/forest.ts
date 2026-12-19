import { castShadows } from './districts.ts'
import { clamp, hash, noise, smooth } from './noise.ts'
import { N, cell, size, wrap, tile, pageIndex, type Page, type World } from './terrain.ts'

export const blockSize = cell * 16
const blocks = size / blockSize
export const blockIndex = (x: number, z: number) => (x & (blocks - 1)) + (z & (blocks - 1)) * blocks
export const shadeSize = 4 * N

// A stable eighth of each block carries the skyline after the other
// crowns merge into the ground texture. The same test runs in firVert.
const silhouettes = new WeakMap<Float32Array, Float32Array>()
export function distantTrees(batch: Float32Array) {
  let subset = silhouettes.get(batch)
  if (!subset) {
    let count = 0
    for (let i = 0; i < batch.length; i += 4) {
      if ((batch[i + 3] * 16) % 1 >= 0.125) continue
      for (let j = 0; j < 4; j++) scratch[count++] = batch[i + j]
    }
    subset = scratch.slice(0, count)
    silhouettes.set(batch, subset)
  }
  return subset
}

export const treesPerCell = 2
const scratch = new Float32Array(32 * 32 * 4 * treesPerCell)
export function plant(world: World, page: Page) {
  const rows = plantRows(world, page)
  while (!rows.next().done) {
    /* Initial load plants the whole page. */
  }
}

export function* plantRows(world: World, page: Page) {
  const { climate, shade, maps } = world
  const gardens = world.districts?.gardens[pageIndex(page.x, page.z)]
  const left = ((page.x * tile) & (N - 1)) * 4,
    top = ((page.z * tile) & (N - 1)) * 4
  for (let z = top; z < top + 4 * tile; z++)
    shade.fill(0, z * shadeSize + left, z * shadeSize + left + 4 * tile)
  for (let j = 0; j < tile / 16; j++)
    for (let i = 0; i < tile / 16; i++) {
      if (i === 0 && j > 0) yield
      const bx = page.x * (tile / 16) + i,
        bz = page.z * (tile / 16) + j
      let count = 0
      function tree(u: number, v: number, height: number, kind: number) {
        const x = u - size * Math.floor(u / size), z = v - size * Math.floor(v / size)
        scratch[count++] = x
        scratch[count++] = z
        scratch[count++] = height
        scratch[count++] = kind
        // Store the crown footprint once. Project it toward the ground in the shader.
        const a = Math.floor(x * shadeSize / size), b = Math.floor(z * shadeSize / size)
        const at = a + b * shadeSize
        shade[at] = Math.max(shade[at], Math.min(255, height * 14))
        if (a + 1 < left + 4 * tile) shade[at + 1] = Math.max(shade[at + 1], 120)
        if (b + 1 < top + 4 * tile) shade[at + shadeSize] = Math.max(shade[at + shadeSize], 120)
      }
      for (let n = 0; n < 1024; n++) {
        const col = 32 * bx + (n % 32),
          row = 32 * bz + (n >> 5)
        const k = ((col >> 1) & (N - 1)) + ((row >> 1) & (N - 1)) * N
        const slot = (col & (2 * N - 1)) + (row & (2 * N - 1)) * 2 * N
        world.maps.treeChance[slot] = 0
        const growth = maps.suitability[k] / 255
        if (!world.dryFooting[k] || !growth) continue
        const temp = climate[4 * k] / 255,
          wet = climate[4 * k + 1] / 255

        // Stable candidate positions keep changes to one drainage basin
        // from reshuffling neighbouring stands, even within the same page.
        const loc = hash(col, row, world.seed + 137)
        const px = (col + 0.08 + (loc & 65535) * (0.84 / 65536)) * cell * 0.5,
          pz = (row + 0.08 + (loc >>> 16) * (0.84 / 65536)) * cell * 0.5

        // Moist slopes close over. Local gaps matter most where forest
        // gives way to grassland, or runoff scours a gully.
        const closed = smooth(0.41, 0.64, wet) * growth
        const stand = noise(px, pz, 185, world.seed + 311)
        const gap = noise(px, pz, 42, world.seed + 313)
        const variation = (0.82 * stand + 0.32 * gap) * (1 - 0.82 * closed)
        const cover = growth * clamp(0.38 + 0.63 * closed + variation - 0.16 * maps.flow[k] / 255)
        maps.treeChance[slot] = Math.round(cover * 255)
        const key = hash(col, row, world.seed + 247)
        if ((key & 65535) / 65536 >= cover) continue

        const trait = (key >>> 16) / 65536
        // Stands share a growing season and age, with mixed species at
        // their margins. Cooler, exposed slopes favour conifers.
        const broad = temp + 0.15 * stand + 0.09 * (wet - 0.5) + 0.25 * (trait - 0.5) - 0.09 * (1 - growth) > 0.49
        const age = clamp(0.52 + 0.18 * cover + 0.42 * stand + 0.31 * gap + 0.74 * (trait - 0.5))
        const tropics = clamp((temp - 0.64) * 6) * clamp((wet - 0.46) * 4)
        const mature = 5 + (broad ? 17 + 6 * tropics : 23) * age * (0.33 + 0.67 * growth)
        // Mature groves have a second, younger layer. Keep it across the
        // same dry cell from the parent, with space between the trunks.
        const dx = (col + 0.5) * cell - 2 * px,
          dz = (row + 0.5) * cell - 2 * pz
        const pair = cover > 0.74 && dx * dx + dz * dz > 50
        for (let sibling = 0; sibling < (pair ? treesPerCell : 1); sibling++) {
          const u = px + sibling * dx,
            v = pz + sibling * dz
          const height = sibling ? Math.max(5, mature * (0.55 + 0.32 * trait)) : mature
          tree(u, v, height, (broad ? 1 : 0) + (((sibling ? loc >>> 16 : loc) ^ key) & 65535) / 65536)
        }
      }
      if (gardens) for (let k = 0; k < gardens.length && count < scratch.length; k += 4) {
        const u = gardens[k], v = gardens[k + 1]
        if (Math.floor(u / blockSize) !== bx || Math.floor(v / blockSize) !== bz) continue
        tree(u, v, gardens[k + 2], gardens[k + 3])
      }
      world.forest[blockIndex(bx, bz)] = scratch.slice(0, count)
    }
  castShadows(world, page)
}

export function hitsTree(world: World, x: number, z: number, agl: number) {
  if (agl > 29 || !world.forest.length) return false
  for (let i = Math.floor((x - 5) / blockSize); i <= Math.floor((x + 5) / blockSize); i++)
    for (let j = Math.floor((z - 5) / blockSize); j <= Math.floor((z + 5) / blockSize); j++) {
      const patch = world.forest[blockIndex(i, j)]
      for (let k = 0; k < patch.length; k += 4) {
        if (agl > patch[k + 2]) continue
        const dx = wrap(x - patch[k]),
          dz = wrap(z - patch[k + 1])
        if (dx * dx + dz * dz < 9) return true
      }
    }
  return false
}
