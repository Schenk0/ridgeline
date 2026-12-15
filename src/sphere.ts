import { mix, smooth } from './noise.ts'

export const radius = 320 // km

// WebGL cubemap order (+X, -X, +Y, -Y, +Z, -Z). Rows run in increasing texture t.
function direction(face: number, u: number, v: number): [number, number, number] {
  switch (face) {
    case 0: return [1, -v, -u]
    case 1: return [-1, -v, u]
    case 2: return [u, 1, v]
    case 3: return [u, -1, -v]
    case 4: return [u, -v, 1]
    default: return [-u, -v, -1]
  }
}

// Project a nonzero direction onto the face perpendicular to its dominant axis.
export function cellAt(size: number, x: number, y: number, z: number) {
  const major = Math.max(Math.abs(x), Math.abs(y), Math.abs(z))
  const texel = (v: number) => Math.min(size - 1, Math.floor((1 + v / major) * size / 2))
  const index = (face: number, u: number, v: number) => (face * size + texel(v)) * size + texel(u)
  if (major === Math.abs(x)) return x > 0 ? index(0, -z, -y) : index(1, z, -y)
  if (major === Math.abs(y)) return y > 0 ? index(2, x, z) : index(3, x, -z)
  return z > 0 ? index(4, x, -y) : index(5, -x, -y)
}

// Signed solid angle of the rectangle from the face center to a corner.
const angle = (u: number, v: number) => Math.atan2(u * v, Math.sqrt(1 + u * u + v * v))

export function sphere(size: number) {
  const count = 6 * size * size
  const x = new Float32Array(count),
    y = new Float32Array(count),
    z = new Float32Array(count),
    area = new Float32Array(count),
    neighbors = new Int32Array(8 * count)
  const center = (i: number) => (2 * i + 1 - size) / size
  function at(face: number, col: number, row: number) {
    if (col >= 0 && col < size && row >= 0 && row < size) return (face * size + row) * size + col
    // At a cube corner the outward diagonal repeats one of the two edge neighbors.
    return cellAt(size, ...direction(face, center(col), center(row)))
  }
  for (let row = 0; row < size; row++) {
    const v = center(row)
    const strip = (u: number) => angle(u, v + 1 / size) - angle(u, v - 1 / size)
    let left = strip(-1)
    for (let col = 0; col < size; col++) {
      const u = center(col),
        right = strip(u + 1 / size),
        km2 = (right - left) * radius * radius,
        scale = 1 / Math.sqrt(1 + u * u + v * v)
      left = right
      for (let face = 0; face < 6; face++) {
        const i = (face * size + row) * size + col
        const [a, b, c] = direction(face, u, v)
        x[i] = a * scale
        y[i] = b * scale
        z[i] = c * scale
        area[i] = km2
        let k = 8 * i
        neighbors[k++] = at(face, col - 1, row)
        neighbors[k++] = at(face, col + 1, row)
        neighbors[k++] = at(face, col, row - 1)
        neighbors[k++] = at(face, col, row + 1)
        neighbors[k++] = at(face, col - 1, row - 1)
        neighbors[k++] = at(face, col + 1, row - 1)
        neighbors[k++] = at(face, col - 1, row + 1)
        neighbors[k] = at(face, col + 1, row + 1)
      }
    }
  }
  return { size, x, y, z, area, neighbors }
}

// Chord length in kilometres between neighboring cell centers.
export function reachLength({ x, y, z }: ReturnType<typeof sphere>, i: number, j: number) {
  return radius * Math.hypot(x[i] - x[j], y[i] - y[j], z[i] - z[j])
}

// Other two corners of a diagonal step, including across a face seam.
// The repeated neighbor at a cube corner is an ordinary cardinal step.
export function diagonalBanks(neighbors: Int32Array, i: number, j: number) {
  const start = 8 * i
  for (let d = 0; d < 4; d++) {
    if (neighbors[start + 4 + d] !== j) continue
    const a = neighbors[start + (d & 1)], b = neighbors[start + 2 + (d >> 1)]
    if (a !== j && b !== j) return [a, b] as const
  }
}

// Mark the wet ends of diagonal passages between two dry banks. On
// their centerlines the interpolated mask is at least half strength.
export function straits({ neighbors }: ReturnType<typeof sphere>, ocean: Uint8Array) {
  const mask = new Uint8Array(ocean.length)
  for (let i = 0; i < ocean.length; i++) {
    if (!ocean[i]) continue
    for (let d = 0; d < 4; d++) {
      if (ocean[neighbors[8 * i + (d & 1)]] || ocean[neighbors[8 * i + 2 + (d >> 1)]]) continue
      if (ocean[neighbors[8 * i + 4 + d]]) mask[i] = 255
    }
  }
  return mask
}

// Bilinear lookup in the same cubemap as globe.ts. Neighbors are already
// connected across faces, including where crossing an edge swaps the axes.
export function cubemap({ size: n, neighbors }: ReturnType<typeof sphere>) {
  let a = 0, b = 0, c = 0, d = 0, u = 0, v = 0, w = 0
  function locate(x: number, y: number, z: number) {
    const m = Math.max(Math.abs(x), Math.abs(y), Math.abs(z))
    const face = m === Math.abs(x) ? Number(x < 0) : m === Math.abs(y) ? 2 + Number(y < 0) : 4 + Number(z < 0)
    const s = face === 0 ? -z : face === 1 ? z : face === 5 ? -x : x
    const t = face === 2 ? z : face === 3 ? -z : -y
    const col = (s / m + 1) * n * 0.5, row = (t / m + 1) * n * 0.5
    const i = Math.min(n - 1, Math.floor(col)), j = Math.min(n - 1, Math.floor(row))
    const left = col < i + 0.5, top = row < j + 0.5
    const east = left ? 0 : 1, south = top ? 0 : 1
    a = (face * n + j) * n + i
    b = neighbors[8 * a + east]
    c = neighbors[8 * a + 2 + south]
    d = neighbors[8 * a + 4 + east + 2 * south]
    u = Math.abs(col - i - 0.5)
    v = Math.abs(row - j - 0.5)
    w = u * v
    // At a cube corner the missing diagonal is the mean of the three faces.
    if (d === b || d === c) {
      u -= w / 3
      v -= w / 3
      w = 0
    }
  }
  function get(field: ArrayLike<number>) {
    return field[a] * (1 - u - v + w) + field[b] * (u - w) + field[c] * (v - w) + field[d] * w
  }

  // The ocean flood crosses diagonals. At a saddle, bilinear filtering
  // gives the two dry banks half the weight right in the channel. Recover
  // the submerged grade on the axis and meet the original bed on all edges.
  function bed(height: Float32Array, ocean: Uint8Array) {
    const h = get(height)
    if (ocean[a] !== ocean[d] || ocean[b] !== ocean[c] || ocean[a] === ocean[b] || !w) return h
    const along = ocean[a]
    const left = along ? u - w : 1 - u - v + w
    const right = along ? v - w : w
    const floor = along
      ? mix(height[a], height[d], (u + v) / 2)
      : mix(height[b], height[c], (1 - u + v) / 2)
    const across = Math.abs(left - right) / (left + right)
    return mix(floor, h, smooth(0, 1, across))
  }
  return { locate, get, bed }
}
