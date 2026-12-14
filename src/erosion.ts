import { hash, mix, smooth } from './noise.ts'

// One cell of water transport per step, plus one for the flow split
// and one for the final 3×3 filter. The apron makes the solution
// independent of page boundaries and load order. Store only the finished interior.
const steps = 13
const apron = steps + 2
type Rock = { h: number; water: number; temp: number; dry: number; wet: number }

type Block = { x: number; z: number; cut: Float32Array; horizon: Uint8Array; water: Uint8Array }

// Resolve regional drainage once. The horizon uses the resulting elevations
// directly. Local tiles interpolate only the change in height so their finer
// folds and coastlines survive the regional erosion pass.
export function regionalErosion(
  seed: number,
  spacing: number,
  side: number,
  sample: (x: number, z: number) => Rock,
) {
  const n = side + 2 * apron
  const offsets = [-1, 1, -n, n, -n - 1, -n + 1, n - 1, n + 1]
  const mask = side - 1

  function* solve(x: number, z: number): Generator<void, Block> {
    const original = new Float32Array(n * n)
    const floor = original.slice(),
      rain = original.slice()
    let h = original.slice(),
      next = original.slice()
    let flow = original.slice(),
      incoming = original.slice()
    const cut = new Float32Array(side * side)
    const horizon = new Uint8Array(4 * side * side)
    const water = new Uint8Array(2 * side * side)
    for (let j = 0; j < n; j++) {
      if (j % 4 === 0) yield
      for (let i = 0; i < n; i++) {
        const a = x * side + i - apron,
          b = z * side + j - apron
        const s = sample(a * spacing, b * spacing)
        const k = j * n + i
        original[k] = h[k] = s.h
        floor[k] = s.water
        rain[k] = (0.63 + (hash(a, b, seed) / 4294967296) * 0.74) * (1 - 0.76 * s.dry)
        if (i < apron || j < apron || i >= n - apron || j >= n - apron) continue
        const p = 4 * (i - apron + (j - apron) * side)
        horizon[p + 2] = s.temp * 255
        // Aridity is zero above 0.365 soil moisture. Share this channel
        // between dry and green terrain so the horizon uses the same basins.
        horizon[p + 3] = 128 + Math.round(127 * (Math.max(0, s.wet - 0.365) / 0.635 - s.dry))
        const datum = Math.round(s.water * 32)
        water[p / 2] = datum >> 8
        water[p / 2 + 1] = datum & 255
      }
    }
    const weights = new Float32Array(8)
    for (let pass = 0; pass < steps; pass++) {
      yield
      incoming.fill(0)
      for (let j = pass + 1; j < n - pass - 1; j++)
        for (let k = j * n + pass + 1; k < (j + 1) * n - pass - 1; k++) {
          const y = h[k]
          next[k] = y
          if (y <= floor[k] + 3) continue
          // Split runoff in proportion to the sixth power of downhill
          // grade. A single winning neighbour carves parallel grid lines.
          let sum = 0,
            drop = -Infinity,
            lowest = Infinity
          for (let d = 0; d < 8; d++) {
            const q = k + offsets[d]
            const dy = (y - h[q]) * (d < 4 ? 1 : Math.SQRT1_2)
            lowest = Math.min(lowest, h[q])
            drop = Math.max(drop, dy)
            const f = Math.max(0, dy)
            const c = f * f * f
            weights[d] = c * c
            sum += weights[d]
          }
          if (drop <= 0) {
            next[k] = lowest
            continue
          }
          const area = rain[k] + flow[k]
          const scale = area / sum
          for (let d = 0; d < 8; d++) incoming[k + offsets[d]] += scale * weights[d]
          // Stream power grows with drainage area and channel slope.
          // Rapid failure of oversteep banks widens the cuts into spurs.
          const power = 0.152 * Math.max(0, Math.sqrt(area) - 0.65)
          const fluvial = (drop * power) / (1 + power)
          const collapse = 0.58 * Math.max(0, drop - spacing * (0.91 + 0.23 * rain[k]))
          next[k] = Math.max(floor[k] + 3, y - Math.max(collapse, fluvial))
        }
      ;[flow, incoming] = [incoming, flow]
      ;[h, next] = [next, h]
    }
    for (let j = 0; j < side; j++)
      for (let i = 0; i < side; i++) {
        const k = (j + apron) * n + i + apron
        const p = i + side * j
        const around = h[k - 1] + h[k + 1] + h[k - n] + h[k + n]
        const corners = h[k - n - 1] + h[k + n - 1] + h[k - n + 1] + h[k + n + 1]
        cut[p] = 0.45 * h[k] + 0.11 * around + 0.0275 * corners - original[k]
        const y = original[k] + adjust(cut[p], original[k] - floor[k])
        const packed = Math.min(65535, Math.round((y + 256) * 12))
        horizon[p * 4] = packed >> 8
        horizon[p * 4 + 1] = packed & 255
      }
    return { x, z, cut, horizon, water }
  }

  // Cache a little more than the visible horizon, tagging absolute
  // coordinates so eviction during a teleport never changes the answer.
  const blocks = new Array<Block | undefined>(16 * 16)
  const index = (x: number, z: number) => (x & 15) + 16 * (z & 15)
  function* block(x: number, z: number) {
    const k = index(x, z)
    const old = blocks[k]
    if (old?.x === x && old.z === z) return old
    const result = yield* solve(x, z)
    blocks[k] = result
    return result
  }

  // Include the outer neighbour for bilinear sampling along the seams.
  function* prepare(x: number, z: number, width: number) {
    for (let b = Math.floor(z / side); b <= Math.floor((z + width) / side); b++)
      for (let a = Math.floor(x / side); a <= Math.floor((x + width) / side); a++) yield* block(a, b)
  }
  function at(i: number, j: number) {
    return blocks[index(Math.floor(i / side), Math.floor(j / side))]!.cut[(i & mask) + side * (j & mask)]
  }
  function adjust(cut: number, bank: number) {
    return smooth(5, 115, bank) * Math.max(-0.89 * Math.max(0, bank - 5), cut)
  }
  function incision(x: number, z: number, bank: number) {
    if (bank <= 5) return 0
    const u = x / spacing,
      v = z / spacing
    const i = Math.floor(u),
      j = Math.floor(v)
    return adjust(
      mix(mix(at(i, j), at(i + 1, j), u - i), mix(at(i, j + 1), at(i + 1, j + 1), u - i), v - j),
      bank,
    )
  }
  return { block, prepare, incision }
}
