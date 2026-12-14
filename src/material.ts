import { clamp, hash, random, tau } from './noise.ts'

// A seamless height, mineral and grain atlas shared by cliff faces, scree
// and ground cover. Only the two slopes, albedo and grain go to the GPU.
export const resolution = 512
function field(x: number, y: number, nx: number, ny: number, key: number) {
  const n = resolution
  const u = (x * nx) / n,
    v = (y * ny) / n,
    i = Math.floor(u),
    j = Math.floor(v)
  const a = i & (nx - 1),
    b = (i + 1) & (nx - 1),
    c = j & (ny - 1),
    d = (j + 1) & (ny - 1)
  const s = u - i,
    t = v - j
  return (
    ((1 - t) * ((1 - s) * hash(a, c, key) + s * hash(b, c, key)) +
      t * ((1 - s) * hash(a, d, key) + s * hash(b, d, key))) /
      4294967296 -
    0.5
  )
}

export function makeStone() {
  const n = resolution
  const mask = n - 1
  const packed = new Uint8ClampedArray(n * n * 4)
  const height = new Float32Array(n * n)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = x + n * y
      const grit = hash(x, y, 87) / 4294967296 - 0.5
      const fine = field(x, y, 128, 256, 7) + 0.62 * grit
      const chips = field(x, y, 64, 64, 42) + 0.36 * fine
      const u = x + field(x, y, 8, 8, 44) * 14 + chips * 2
      const v = y + field(x, y, 8, 8, 13) * 10 + chips * 2

      // Joint sets die out within the bed. The coarser fracture controls
      // the offset of smaller cross joints, so their ends meet at faults.
      const bed = field(u, v, 8, 32, 815) + 0.11 * chips
      const layer = clamp(0.5 + 9 * bed) - 0.5
      const cross = field(u + layer * 9, v, 32, 8, 43) + 0.14 * fine
      const vein = field(u, v + 3 * cross, 16, 64, 14) + 0.16 * chips
      const joint = Math.max(0, 1 - 14 * Math.abs(bed)) * clamp(0.67 + 1.8 * cross)
      const split = Math.max(0, 1 - 13 * Math.abs(cross)) * clamp(0.52 - 1.8 * vein)
      const cavity = Math.max(joint, split)
      const stone = 0.41 * layer + 0.42 * cross + 0.5 * vein + 0.5 * chips
      height[k] = 3.2 * stone + 0.61 * fine - 1.9 * cavity
      packed[4 * k + 2] = 255 * clamp(0.532 + 0.32 * stone + 0.18 * fine - 0.27 * cavity)
      packed[4 * k + 3] = 255 * clamp(0.5 + chips * 0.43 + fine * 0.33 + 0.24 * grit)
    }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = x + n * y
      packed[4 * k] = 128 + 58 * (height[((x - 1) & mask) + n * y] - height[((x + 1) & mask) + n * y])
      packed[4 * k + 1] =
        128 + 58 * (height[x + n * ((y - 1) & mask)] - height[x + n * ((y + 1) & mask)])
    }
  // Fine fibres in the grain channel resolve dry blades and leaf litter
  // near the camera. The mip chain averages them out at a distance.
  const rng = random(2391)
  for (let i = 0; i < 14000; i++) {
    const x = rng() * n,
      y = rng() * n
    const theta = rng() * tau,
      dx = Math.cos(theta),
      dy = Math.sin(theta)
    const length = 5 + rng() * 19
    const contrast = rng() * 152 - 76
    for (let d = 0; d < length; d++) {
      const col = Math.floor(x + d * dx) & mask
      const row = Math.floor(y + d * dy) & mask
      packed[4 * (col + n * row) + 3] += contrast * (1 - (0.48 * d) / length)
    }
  }
  return packed
}
