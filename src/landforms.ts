import { route } from './drainage.ts'
import { smooth } from './noise.ts'
import { radius, reachLength, type sphere } from './sphere.ts'

type Grid = ReturnType<typeof sphere>

// Flood from the abyssal basins. A rift floor or a glacial trough can lie
// below sea level and still be separated from the ocean by a rock sill.
export function oceanMask(height: Float32Array, neighbors: Int32Array) {
  const sea = new Uint8Array(height.length)
  const queue = new Int32Array(height.length)
  let tail = 0
  for (let i = 0; i < height.length; i++) {
    if (height[i] >= -2000) continue
    sea[i] = 1
    queue[tail++] = i
  }
  for (let k = 0; k < tail; k++) {
    for (let d = 0; d < 8; d++) {
      const j = neighbors[8 * queue[k] + d]
      if (sea[j] || height[j] > 0) continue
      sea[j] = 1
      queue[tail++] = j
    }
  }
  return sea
}

// Estimate the surviving thickness of an older layer of resistant rock.
// Route over the exposed platform first. Large valleys and drowned floors
// have lost their cover, while the divides between them retain it.
export function remnants(grid: Grid, height: Float32Array, cover: Float32Array) {
  const { neighbors, area } = grid
  const { flow, receiver, order, erosion: spill } = route(height, neighbors, area, oceanMask(height, neighbors), grid)
  for (const i of order) {
    const level = spill[receiver[i]] ?? 0
    spill[i] = Math.max(height[i], level)
    if (height[i] <= level) cover[i] = 0
    else cover[i] *= 1 - smooth(6, 48, flow[i])
  }
  // Round the valley shoulders over a few kilometres. Limit the result
  // to the original thickness so a river cannot be dammed by its banks.
  for (let pass = 0; pass < 3; pass++) {
    for (const i of order) {
      if (!cover[i]) continue
      let sum = 0
      for (let d = 0; d < 8; d++) sum += cover[neighbors[8 * i + d]]
      spill[i] = 0.4 * cover[i] + 0.075 * sum
    }
    for (const i of order) cover[i] = Math.min(cover[i], spill[i])
  }
}

// Reuse preglacial valleys as ice paths. Flux is effective accumulation area
// in km², with melt below the snowline. This represents one past cold period.
export function carveIce(grid: Grid, height: Float32Array, moisture: Float32Array, erodibility: Float32Array) {
  const { y, area, neighbors } = grid
  const { receiver, order } = route(height, neighbors, area, oceanMask(height, neighbors))
  // The spill surface keeps the downhill ordering valid even at a basin.
  const surface = new Float32Array(height.length)
  for (const i of order) surface[i] = Math.max(height[i], surface[receiver[i]] ?? 0)
  const weights = new Float64Array(8)
  const ice = new Float32Array(height.length)
  const cut = new Float32Array(height.length)
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k], j = receiver[i]
    const snowline = 3450 - 3120 * y[i] ** 2
    const snow = smooth(-320, 420, height[i] - snowline)
    const balance = snow * moisture[i] - (1 - snow) * 0.43
    ice[i] = Math.max(0, ice[i] + area[i] * balance)
    if (!ice[i] || j < 0) continue
    // An ice sheet can feed several downslope neighbors. Weight by slope
    // so the flow still converges where a valley confines it.
    let total = 0
    for (let d = 0; d < 8; d++) {
      const b = neighbors[8 * i + d]
      // At a cube corner a diagonal repeats an edge neighbor.
      if (d >= 4 && neighbors.indexOf(b, 8 * i) < 8 * i + d) {
        weights[d] = 0
        continue
      }
      const drop = surface[i] - surface[b]
      weights[d] = drop > 0 ? drop / reachLength(grid, i, b) : 0
      total += weights[d]
    }
    if (total) {
      for (let d = 0; d < 8; d++) ice[neighbors[8 * i + d]] += ice[i] * weights[d] / total
    } else ice[j] += ice[i]
  }

  // At the coast a thick trunk can scour below sea level. Decrease the
  // maximum depth inland and widen at confluences, leaving hanging valleys.
  const length = new Float32Array(height.length)
  for (const i of order) {
    const j = receiver[i]
    if (j < 0) continue
    const km = reachLength(grid, i, j)
    length[i] = length[j] + km
    if (ice[i] <= 5) continue
    const strength = 1 - Math.exp((5 - ice[i]) / 48)
    const reach = 1 - smooth(18, 60, length[i])
    // Slow ice over a level basin does little work. Preserve some of
    // the original grade even where a thick trunk reaches its depth limit.
    const slope = (surface[i] - surface[j]) / km
    const scour = strength * (0.78 + 0.24 * erodibility[i]) * (1 - Math.exp(-slope / 22))
    const floor = 0.28 * height[i] - 475 * scour * reach
    const depth = Math.min(height[i] - floor, scour * (570 + 950 * reach))
    if (depth <= 0) continue
    cut[i] = Math.max(cut[i], depth)
    const width = 2.2 + 1.45 * smooth(10, 160, ice[i])
    for (let k = 0; k < 8; k++) {
      const b = neighbors[i * 8 + k]
      if (height[b] <= 0) continue
      const r = reachLength(grid, i, b)
      const wall = 1 - smooth(0.35 * width, width, r)
      cut[b] = Math.max(cut[b], Math.min(depth, height[b] - floor) * wall)
    }
  }
  for (const i of order) height[i] -= cut[i]
  return cut
}

// Height range of the visible surface in a 10 km diameter disk. Distances
// are measured on the sphere so a face corner has the same scale as its center.
export function localRelief(grid: Grid, height: Float32Array, lakes: Float32Array) {
  const { x, y, z, neighbors } = grid
  const n = height.length
  const range = new Float32Array(n)
  const visit = new Uint32Array(n)
  const queue = new Int32Array(n)
  const limit = (2 * Math.sin(5 / (2 * radius))) ** 2
  for (let i = 0; i < n; i++) {
    if (height[i] <= 0 && !lakes[i]) continue
    let low = Infinity, high = 0, tail = 1
    queue[0] = i
    visit[i] = i + 1
    for (let k = 0; k < tail; k++) {
      const j = queue[k]
      const h = Math.max(0, height[j] + lakes[j])
      low = Math.min(low, h)
      high = Math.max(high, h)
      for (let d = 0; d < 4; d++) {
        const b = neighbors[8 * j + d]
        if (visit[b] === i + 1) continue
        visit[b] = i + 1
        const dist = (x[b] - x[i]) ** 2 + (y[b] - y[i]) ** 2 + (z[b] - z[i]) ** 2
        if (dist <= limit) queue[tail++] = b
      }
    }
    range[i] = high - low
  }
  return range
}
