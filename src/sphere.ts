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
