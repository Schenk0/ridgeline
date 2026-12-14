import { N, cell, clamp, hash, noise, size, wrap, tile, type Page, type World } from './terrain.ts'

export const blockSize = cell * 16
const blocks = size / blockSize
export const blockIndex = (x: number, z: number) => (x & (blocks - 1)) + (z & (blocks - 1)) * blocks
export const shadeSize = 4 * N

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

        // Local gaps and groves vary within the site's growth limit.
        const meadow = noise(px, pz, 455, world.seed + 317)
        const grove = noise(px, pz, 128, world.seed + 311)
        const clump = noise(px, pz, 36, world.seed + 313)
        const shelter = 1.18 * grove + 0.63 * clump
        const cover =
          clamp((wet - 0.405) * 3.65 + shelter + 0.53 * meadow) *
          clamp(1.14 + 1.94 * meadow + 0.49 * clump - world.maps.flow[k] * 0.0016) *
          growth
        world.maps.treeChance[slot] = Math.round(cover * 255)
        const key = hash(col, row, world.seed + 247)
        if ((key & 65535) / 65536 >= cover) continue

        const trait = (key >>> 16) / 65536
        const broad =
          temp + 0.14 * grove + 0.075 * meadow + 0.19 * (trait - 0.5) - 0.07 * (1 - growth) > 0.49
        const age = clamp(0.55 + 0.23 * cover + 0.36 * grove + 0.18 * clump + 0.59 * (trait - 0.5))
        const tropics = clamp((temp - 0.64) * 6) * clamp((wet - 0.46) * 4)
        const mature = 5 + (broad ? 17 + 6 * tropics : 23) * age * (0.33 + 0.67 * growth)
        // Mature groves have a second, younger layer. Keep it across the
        // same dry cell from the parent, with space between the trunks.
        const dx = (col + 0.5) * cell - 2 * px,
          dz = (row + 0.5) * cell - 2 * pz
        const pair = cover > 0.74 && dx * dx + dz * dz > 28
        for (let sibling = 0; sibling < (pair ? treesPerCell : 1); sibling++) {
          const u = px + sibling * dx,
            v = pz + sibling * dz
          const x = u - size * Math.floor(u / size),
            z = v - size * Math.floor(v / size)
          const height = sibling ? Math.max(5, mature * (0.55 + 0.32 * trait)) : mature
          scratch[count++] = x
          scratch[count++] = z
          scratch[count++] = height
          scratch[count++] = (broad ? 1 : 0) + (((sibling ? loc >>> 16 : loc) ^ key) & 65535) / 65536
          // Accumulate the densest shadow independently of planting order.
          const length = height * 0.22
          for (let d = 0; d < length; d++) {
            const a = Math.floor((x * shadeSize) / size) + d,
              b = Math.floor((z * shadeSize) / size + d * 0.5)
            if (a >= left + 4 * tile || b >= top + 4 * tile) break
            const at = a + b * shadeSize
            shade[at] = Math.max(shade[at], 242)
            if (a + 1 < left + 4 * tile) shade[at + 1] = Math.max(shade[at + 1], 138)
            if (b + 1 < top + 4 * tile) shade[at + shadeSize] = Math.max(shade[at + shadeSize], 113)
          }
        }
      }
      world.forest[blockIndex(bx, bz)] = scratch.slice(0, count)
    }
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
