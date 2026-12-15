import { clamp, smooth } from './noise.ts'
import { radius, type sphere } from './sphere.ts'

type Grid = ReturnType<typeof sphere>

export function reachLength({ x, y, z }: Grid, i: number, j: number) {
  return radius * Math.hypot(x[i] - x[j], y[i] - y[j], z[i] - z[j])
}

// One lateral migration step. Vectors point toward the eroding outer bank.
// Express them in world space so the two sides don't swap at a cube edge.
export function bends(grid: Grid, height: Float32Array, erodibility: Float32Array,
  receiver: Int32Array, order: Int32Array, runoff: Float32Array) {
  const { x, y, z, neighbors } = grid
  const main = new Int32Array(height.length).fill(-1)
  const drift = new Float32Array(height.length * 3)
  for (const i of order) {
    const j = receiver[i]
    if (j >= 0 && (main[j] < 0 || runoff[i] > runoff[main[j]])) main[j] = i
  }
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k], a = main[i], b = receiver[i]
    if (a < 0 || b < 0 || runoff[i] <= 20 || height[i] <= 0) continue
    const fall = height[i] - Math.max(0, height[b])
    if (fall < 0) continue
    const mobility = smooth(20, 140, runoff[i]) * smooth(24, 2, fall / reachLength(grid, i, b))
      * smooth(0.25, 1.35, erodibility[i])
    if (!mobility) continue

    // Measure over several cells to avoid amplifying the stair steps of
    // an oblique channel. Follow the main stem through a confluence.
    const up = main[a] >= 0 ? main[a] : a
    const down = receiver[b] >= 0 ? receiver[b] : b
    const dx = x[down] - x[up], dy = y[down] - y[up], dz = z[down] - z[up]
    const nx = y[i] * dz - z[i] * dy, ny = z[i] * dx - x[i] * dz, nz = x[i] * dy - y[i] * dx
    const len = Math.hypot(nx, ny, nz)
    const ux = x[i] - x[up], uy = y[i] - y[up], uz = z[i] - z[up]
    const turn = (nx * ux + ny * uy + nz * uz) / (len * Math.hypot(ux, uy, uz))
    // The strongest attack lags the bend. Carry some of the upstream
    // deflection into this reach, with little movement in hard or steep beds.
    const upstream = (nx * drift[3 * a] + ny * drift[3 * a + 1] + nz * drift[3 * a + 2]) / len
    // Uneven banks can start a bend even in a straight reach. A high
    // wall on the outside confines it. Compare the two opposing banks.
    let left = i, right = i, high = 0, low = 0
    for (let d = 0; d < 8; d++) {
      const j = neighbors[8 * i + d]
      const facing = (nx * (x[j] - x[i]) + ny * (y[j] - y[i]) + nz * (z[j] - z[i])) / reachLength(grid, i, j)
      if (facing > high) {
        high = facing
        left = j
      }
      if (facing < low) {
        low = facing
        right = j
      }
    }
    const bias = 0.35 * Math.tanh((height[right] - height[left]) / 4)
    const force = clamp(2.5 * turn + 0.68 * upstream + bias, -1, 1)
    const rise = height[force > 0 ? left : right] - height[i]
    const shift = mobility * force * smooth(70, 5, rise) / len
    drift[3 * i] = nx * shift
    drift[3 * i + 1] = ny * shift
    drift[3 * i + 2] = nz * shift
  }
  return drift
}

// Positive on the cut bank, negative on the inside of a bend.
export function bankSide(grid: Grid, drift: Float32Array, i: number, bank: number) {
  const { x, y, z } = grid
  const dx = x[bank] - x[i], dy = y[bank] - y[i], dz = z[bank] - z[i]
  return (dx * drift[3 * i] + dy * drift[3 * i + 1] + dz * drift[3 * i + 2]) / Math.hypot(dx, dy, dz)
}
