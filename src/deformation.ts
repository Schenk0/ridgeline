import type { Vector } from './geology.ts'
import { radius, type sphere } from './sphere.ts'

type Grid = ReturnType<typeof sphere>
type Points = Pick<Grid, 'x' | 'y' | 'z'>
type Block = { center: Vector; rotation: Vector }

// A plate rotates around an Euler pole. Its angular velocity includes the
// radius factor here so the result is in relative surface speed units.
export function velocity([a, b, c]: Vector, x: number, y: number, z: number): Vector {
  return [b * z - c * y, c * x - a * z, a * y - b * x]
}

export function contactNormal(grid: Grid, warped: Points, i: number, a: Block, b: Block) {
  const { x, y, z, neighbors } = grid
  const l = neighbors[i * 8], r = neighbors[i * 8 + 1], u = neighbors[i * 8 + 2], v = neighbors[i * 8 + 3]
  const ax = b.center[0] - a.center[0], ay = b.center[1] - a.center[1], az = b.center[2] - a.center[2]
  const score = (j: number) => warped.x[j] * ax + warped.y[j] * ay + warped.z[j] * az
  // The local gradient of the difference in warped Voronoi scores
  // points across the boundary from plate A toward plate B.
  const dx = x[r] - x[l], dy = y[r] - y[l], dz = z[r] - z[l]
  const ex = x[v] - x[u], ey = y[v] - y[u], ez = z[v] - z[u]
  const dd = dx * dx + dy * dy + dz * dz, ee = ex * ex + ey * ey + ez * ez
  const de = dx * ex + dy * ey + dz * ez
  const ds = score(r) - score(l), es = score(v) - score(u)
  const m = (ds * ee - es * de) / (dd * ee - de * de)
  const t = (es * dd - ds * de) / (dd * ee - de * de)
  const nx = dx * m + ex * t, ny = dy * m + ey * t, nz = dz * m + ez * t
  const len = Math.max(1e-6, Math.sqrt(nx * nx + ny * ny + nz * nz))
  return [nx / len, ny / len, nz / len, len] as const
}

// Visit a circular neighborhood in km, including across cube seams.
// Reuse the queue and mark each cell once per source.
function neighborhoods(grid: Grid) {
  const { x, y, z, neighbors } = grid
  const seen = new Int32Array(x.length), queue = new Int32Array(x.length)
  let mark = 0
  return (center: number, km: number, visit: (i: number, r2: number) => void) => {
    const scale = (radius / km) ** 2
    let tail = 1
    queue[0] = center
    seen[center] = ++mark
    for (let k = 0; k < tail; k++) {
      const i = queue[k]
      const r2 = scale * ((x[i] - x[center]) ** 2 + (y[i] - y[center]) ** 2 + (z[i] - z[center]) ** 2)
      if (r2 >= 1) continue
      visit(i, r2)
      for (let d = 0; d < 8; d++) {
        const j = neighbors[8 * i + d]
        if (seen[j] === mark) continue
        seen[j] = mark
        queue[tail++] = j
      }
    }
  }
}

// One earlier episode of continental assembly. The fragments weld into
// today's crust. No elevation, drainage or present plate boundaries enter
// this calculation. Only motion closing a continental contact adds rock.
export function formerCollisions(grid: Grid, crust: Float32Array, blocks: Block[], warped: Points = grid) {
  const { x, y, z, neighbors, area } = grid
  const visit = neighborhoods(grid)
  const owner = new Uint16Array(x.length), rise = new Float32Array(x.length)
  for (let i = 0; i < x.length; i++) {
    if (crust[i] < 0.5) continue
    const u = warped.x[i], v = warped.y[i], w = warped.z[i]
    let best = -Infinity
    for (let k = 0; k < blocks.length; k++) {
      const p = blocks[k].center
      const score = u * p[0] + v * p[1] + w * p[2]
      if (score > best) {
        best = score
        owner[i] = k
      }
    }
  }
  for (let i = 0; i < x.length; i++) {
    if (crust[i] < 0.5) continue
    const a = blocks[owner[i]]
    for (let d = 0; d < 4; d++) {
      const j = neighbors[i * 8 + d]
      if (i >= j || owner[i] === owner[j] || crust[j] < 0.5) continue
      const b = blocks[owner[j]]
      const [nx, ny, nz] = contactNormal(grid, warped, i, a, b)
      const va = velocity(a.rotation, x[i], y[i], z[i]), vb = velocity(b.rotation, x[i], y[i], z[i])
      const vx = va[0] - vb[0], vy = va[1] - vb[1], vz = va[2] - vb[2]
      const closing = vx * nx + vy * ny + vz * nz
      // Ignore sliding contacts within 20 degrees of the strike.
      if (closing <= 0.342 * Math.hypot(vx, vy, vz)) continue
      // Project each grid crossing onto the normal to avoid counting a
      // diagonal contact twice. Spread its shortened section over both sides.
      const edge = radius * Math.abs(nx * (x[i] - x[j]) + ny * (y[i] - y[j]) + nz * (z[i] - z[j]))
      const width = Math.max(8 + 5 * closing, 2 * Math.sqrt(area[i]))
      const volume = 43400 * closing * edge
      const peak = volume * 3 / (Math.PI * width * width)
      visit(i, width, (k, r2) => { rise[k] += peak * (1 - r2) ** 2 })
    }
  }
  return rise
}

// Concentrate melt at local supply maxima. A vent drains a neighborhood,
// so the number of edifices does not grow with the sampling resolution.
export function volcanoes(grid: Grid, supply: Float32Array) {
  const { neighbors } = grid
  const visit = neighborhoods(grid)
  const vents = new Uint8Array(supply.length), drained = vents.slice()
  const volcanism = new Float32Array(supply.length)
  const candidates: number[] = []
  sites: for (let i = 0; i < supply.length; i++) {
    if (supply[i] < 0.4) continue
    for (let d = 0; d < 8; d++) if (supply[neighbors[8 * i + d]] > supply[i]) continue sites
    candidates.push(i)
  }
  candidates.sort((a, b) => supply[b] - supply[a])
  for (const i of candidates) {
    if (drained[i]) continue
    vents[i] = 1
    const flux = Math.min(1.35, supply[i])
    const width = 4 + 4 * flux
    visit(i, 2 * width, (j, r2) => {
      drained[j] = 1
      // Repeated flows build a steep cone over a broad, tapering apron.
      const flank = Math.max(0, 1 - 2 * Math.sqrt(r2))
      volcanism[j] += 2280 * flux * flank ** 1.5
    })
  }
  return { vents, volcanism }
}
