import type { Planet } from './geology.ts'
import { clamp, mix, noise, smooth } from './noise.ts'
import { diagonalBanks, radius, straits } from './sphere.ts'

type Rivers = Pick<Planet, 'grid' | 'drift' | 'lakeDepth' | 'flow' | 'height' | 'receiver' | 'seed'>

// Extend the signed depth up the banks for terrain and biome transitions.
// One dry ridge cell can border two lakes at very different altitudes.
// Keep it in the terrain filter but omit it from the water level average.
export function lakeFields({ grid, height, lakeDepth, ocean }: Planet) {
  const depth = lakeDepth.slice(), level = new Float32Array(depth.length)
  const weight = new Uint8Array(depth.length)
  const water = ocean.slice(), inlets = straits(grid, ocean)
  for (let i = 0; i < depth.length; i++) {
    if (lakeDepth[i]) {
      // Protect shallow lake arms and tributary mouths from the same
      // fine relief that can strand a narrow ocean inlet.
      water[i] = 1
      inlets[i] = 255
    } else {
      let high = -16000, low = Infinity
      for (let k = 0; k < 8; k++) {
        const j = grid.neighbors[i * 8 + k]
        if (!lakeDepth[j]) continue
        const shore = height[j] + lakeDepth[j] - height[i]
        high = Math.max(high, shore)
        low = Math.min(low, shore)
      }
      depth[i] = Math.min(0, high)
      if (high - low > 0.001) continue
    }
    weight[i] = 1
    level[i] = height[i] + depth[i]
  }
  return { depth, level, weight, water, inlets }
}

// Keep the same tangent through a confluence in the globe and every local chart.
const channels = new WeakMap<Planet, Int32Array>()
export function mainTributaries(world: Planet) {
  const cached = channels.get(world)
  if (cached) return cached
  const { receiver, flow, lakeDepth } = world
  const main = new Int32Array(receiver.length).fill(-1)
  for (let i = 0; i < receiver.length; i++) {
    const j = receiver[i]
    if (j < 0 || flow[i] < 28 || lakeDepth[i]) continue
    if (main[j] < 0 || flow[main[j]] < flow[i]) main[j] = i
  }
  channels.set(world, main)
  return main
}

// The map and the terrain use the same displaced junctions. Project world
// directions first so a bend is continuous across cube faces and the poles.
export function channelProjection({ grid: { x, y, z, area }, drift, lakeDepth }: Rivers,
  main: Int32Array, receiver: Int32Array, frame: number[], migration = 0.38) {
  function project(i: number, axis: number) {
    return x[i] * frame[axis] + y[i] * frame[axis + 1] + z[i] * frame[axis + 2]
  }
  return (i: number, axis: number) => {
    // Migration belongs to the old riverbed. Keep the final mouth
    // anchored in water when a lake has flooded that bend.
    const center = project(i, axis)
    if (lakeDepth[i]) return center
    const offset = (drift[3 * i] * frame[axis] + drift[3 * i + 1] * frame[axis + 1]
      + drift[3 * i + 2] * frame[axis + 2]) * migration * Math.sqrt(area[i]) / radius
    const a = main[i], b = receiver[i]
    return offset + (a < 0 || b < 0 ? center
      : (project(a, axis) + 4 * center + project(b, axis)) / 6)
  }
}

// Rasterize a square centered on frame[6..8], increasing east and north.
// R is water coverage, G is bank influence and BA is the water surface in
// quarter metres, high byte first. The flat map instead uses one byte
// per texel for signed distance to the nearest bank. Span is the full width in metres.
export function riverMap(world: Rivers, main: Int32Array) {
  const { grid: { x, y, z, neighbors, size: cells }, receiver, height, lakeDepth, flow, drift, seed } = world
  const reaches: number[] = []
  const junctions = new Set<number>()
  // The two coastal detail bands can expose nearly six metres of shoal.
  // At sea the drainage graph ends, so continue only the local cut
  // toward the deepest wet neighbor.
  const shallows = 6
  for (let i = 0; i < receiver.length; i++) {
    if (flow[i] < 28) continue
    let j = receiver[i]
    if (j < 0 && main[i] >= 0 && height[i] > -shallows) {
      let floor = height[i]
      for (let d = 0; d < 8; d++) {
        const k = neighbors[8 * i + d]
        if (receiver[k] < 0 && height[k] < floor) {
          j = k
          floor = height[k]
        }
      }
    }
    // Inside a lake the receiver chain routes runoff to the spillway.
    // Only the reaches entering and leaving the lake need a channel.
    if (j < 0 || (lakeDepth[i] && lakeDepth[j])) continue
    if (main[j] !== i || lakeDepth[j]) junctions.add(j)
    reaches.push(i, j)
  }
  const metres = radius * 1000
  const level = (i: number) => Math.max(0, height[i] + lakeDepth[i])
  const halfWidth = (i: number) => Math.min(115, 1.9 * flow[i] ** 0.43)
  const shift = (i: number) => Math.hypot(drift[3 * i], drift[3 * i + 1], drift[3 * i + 2])
  let nearest = new Float32Array(0)
  // Road surveys ask for many neighbouring patches. Keep an ordered subset
  // large enough for the next patch, even across a cube face or the poles.
  let centre = [0, 0, 0], reachRadius = 0
  const nearby: number[] = []
  return (frame: number[], span: number, size: number, target: Uint8Array, minRadius = 0, output: 'terrain' | 'banks' = 'terrain') => {
    const map = output === 'banks'
    target.fill(0)
    if (!map) {
      if (nearest.length !== size * size) nearest = new Float32Array(size * size)
      nearest.fill(Infinity)
    }
    const pixel = span / size, scale = metres / pixel, center = (size - 1) / 2
    const project = channelProjection(world, main, receiver, frame)
    const former = channelProjection(world, main, receiver, frame, -0.24)
    // Include the longest displaced reach beyond the patch and discard
    // the opposite hemisphere before projecting individual junctions.
    const bound = (span / 2 + 950 + 3 * pixel) / metres + 6 / cells
    const visible = Math.sqrt(Math.max(0, 1 - 2 * bound * bound))

    const chord = Math.sqrt(2 - 2 * visible)
    const offset = Math.hypot(frame[6] - centre[0], frame[7] - centre[1], frame[8] - centre[2])
    if (chord + offset > reachRadius) {
      centre = frame.slice(6)
      reachRadius = chord + .12
      const limit = 1 - reachRadius ** 2 / 2
      nearby.length = 0
      for (let k = 0; k < reaches.length; k += 2) {
        const i = reaches[k]
        if (x[i] * centre[0] + y[i] * centre[1] + z[i] * centre[2] > limit)
          nearby.push(i, reaches[k + 1])
      }
    }

    // Clip each scanline to the segment's normal planes. At a bend the
    // two strips leave a gap on the outside, covered by the new start cap.
    let prevX = 0, prevY = 0, apron = 0
    function segment(x0: number, y0: number, r0: number, h0: number, bend0: number,
      x1: number, y1: number, r1: number, h1: number, bend1: number, last: boolean, pool = false) {
      const length = Math.hypot(x1 - x0, y1 - y0)
      if (!length) return
      const ex = (x1 - x0) / length, ey = (y1 - y0) / length
      const turn = Math.min(1, Math.hypot(ex - prevX, ey - prevY))
      prevX = ex
      prevY = ey
      const transpose = Math.abs(ey) > Math.abs(ex)
      const nx = transpose ? ex : -ey, ny = transpose ? -ey : ex
      if (transpose) {
        ;[x0, y0] = [y0, x0]
        ;[x1, y1] = [y1, x1]
      }
      const dx = x1 - x0, dy = y1 - y0, inverse = 1 / (length * length)
      // The flat map needs just the banks, not the valley grading apron.
      const margin = map ? 2 : apron + 2.5
      const pad = Math.max(r0, r1) + Math.max(Math.abs(bend0), Math.abs(bend1)) + margin
      const left = Math.max(0, Math.ceil(Math.min(x0, x1) - pad))
      const right = Math.min(size - 1, Math.floor(Math.max(x0, x1) + pad))
      const bottom = Math.max(0, Math.ceil(Math.min(y0, y1) - pad))
      const top = Math.min(size - 1, Math.floor(Math.max(y0, y1) + pad))
      const head = -pad * turn * length / dx, tail = (length + (last ? pad : 0)) * length / dx
      const lo = Math.min(head, tail), hi = Math.max(head, tail)
      for (let row = bottom; row <= top; row++) {
        const v = row - y0
        const origin = x0 - v * dy / dx
        const limit = Math.min(right, Math.floor(origin + hi))
        for (let col = Math.max(left, Math.ceil(origin + lo)); col <= limit; col++) {
          const u = col - x0, k = transpose ? col * size + row : row * size + col
          const t = clamp((u * dx + v * dy) * inverse)
          // Shift the channel across the valley, keeping the downhill grade
          // on the valley axis. Tight bends cannot fold the hillsides over.
          const bend = mix(bend0, bend1, t), r = mix(r0, r1, t)
          const a = u - dx * t - nx * bend, b = v - dy * t - ny * bend
          const d = Math.sqrt(a * a + b * b) - r
          // Extend the level beyond the banks so filtered samples cannot
          // interpolate between the channel height and an empty texel.
          if (d > margin) continue
          if (map) {
            // Signed distance preserves a sharp edge under magnification.
            target[k] = Math.max(target[k], Math.round(255 * clamp(.5 - d * .25)))
            continue
          }
          // A cut-off bend must never overwrite a flowing channel's grade.
          const score = pool ? (d + r) / (apron + r) : d / apron
          if (score >= nearest[k]) continue
          nearest[k] = score
          const h = Math.min(65535, Math.round(mix(h0, h1, t) * 4))
          target[k * 4] = Math.round(255 * clamp(0.5 - d, 0, Math.min(1, 2 * r)))
          target[k * 4 + 1] = Math.round(255 * (1 - smooth(0, apron, d)))
          target[k * 4 + 2] = h >> 8
          target[k * 4 + 3] = h & 255
        }
      }
    }

    for (let reach = 0; reach < nearby.length; reach += 2) {
      const i = nearby[reach], j = nearby[reach + 1]
      if (x[i] * frame[6] + y[i] * frame[7] + z[i] * frame[8] <= visible) continue
      const u = project(i, 0), v = project(i, 3)
      if (Math.abs(u) > bound || Math.abs(v) > bound) continue
      const a = main[i] < 0 || lakeDepth[i] ? i : main[i]
      const b = receiver[j] < 0 || lakeDepth[j] ? j : receiver[j]
      const dx = project(j, 0) - u, dy = project(j, 3) - v
      const length = Math.hypot(dx, dy)
      if (!length) continue
      const start = level(i), end = level(j)
      // Intersect the regional grade with standing water. The receiving
      // cell can sit well beyond the shore of either a lake or the sea.
      let shore = start > end && height[j] < end ? (start - end) / (start - height[j]) : 1
      const banks = shore < 1 && diagonalBanks(neighbors, i, j)
      if (banks) {
        // A bilinear bed follows a quadratic along the diagonal. Solve for
        // the earlier shore if the other two corners deepen this approach.
        const mid = (height[banks[0]] + height[banks[1]]) * 0.5 - end
        const drop = start - end
        shore = Math.min(shore, drop / (drop - mid + Math.sqrt(mid * mid + drop * (end - height[j]))))
      }
      const joins = junctions.has(j), leaves = junctions.has(i)
      const source = main[i] < 0 && !leaves && !lakeDepth[i]
      const width = halfWidth(i), next = Math.min(1.3 * width, halfWidth(j))
      const steps = Math.max(4, Math.ceil(length * metres / Math.max(16, 1.5 * pixel)))
      // The cubic tangents match the globe's Bézier controls.
      const ax = 0.5 * (u - project(a, 0) - dx), ay = 0.5 * (v - project(a, 3) - dy)
      const bx = dx - 0.5 * (project(b, 0) - u), by = dy - 0.5 * (project(b, 3) - v)
      const slope = (start - end) / (length * radius)
      const run = (receiver[j] < 0 ? shore : 1) * length * metres, reachSeed = seed ^ i
      const wavelength = clamp(9 * width, 110, 285)
      const pin = joins || leaves || lakeDepth[i] ? run * 0.25 : Math.min(run * 0.3, wavelength)
      const amplitude = Math.min(run * 0.06, wavelength * (0.28 + 0.2 * smooth(75, 4, slope)))
      const narrow = 0.32 * smooth(25, 180, slope)
      // Slow the descent near confluences. At a free end the Bézier
      // tangent is half length, so halve the grade there as well.
      const entry = leaves ? 0.85 : source ? 0.5 : 0
      const exit = joins ? 0.85 : b === j ? 0.5 : 0
      let x0 = center + u * scale, y0 = center + v * scale
      let r0 = source ? 0 : Math.max(minRadius, width / pixel), h0 = start, bend0 = 0
      prevX = prevY = 0
      apron = (115 + 2.4 * width + 365 * smooth(10, 112, slope)) / pixel
      // Level off within one bank width of the shore so small coves
      // stay open. Carry the cut across any exposed shallows beyond it.
      const finish = shore < 1 ? Math.max(0.5 * shore, shore - apron * pixel / (length * metres)) : 1
      for (let k = 1; k <= steps; k++) {
        const t = k / steps, q = t * (1 - t), distance = t * length * metres
        const x1 = center + scale * (u + dx * t + q * mix(ax, bx, t))
        const y1 = center + scale * (v + dy * t + q * mix(ay, by, t))
        // Broader channels sweep around longer bends. Pin only the ends
        // near junctions so even the headwater trickle follows small bends.
        const free = smooth(0, pin, Math.min(distance, run - distance))
        const bend = free * amplitude * (noise(distance, 73, wavelength, reachSeed)
          + 0.18 * noise(distance, 17, wavelength * 0.39, reachSeed)) / pixel
        const variation = 1 + free * (0.35 * noise(distance, 41, wavelength * 0.63, reachSeed + 1) - narrow)
        const s = Math.min(1, t / finish)
        const taper = source ? 0.4 * smooth(0, 0.13, s) + 0.6 * smooth(0, 0.58, s) : 1
        const r1 = Math.max(minRadius, mix(width, next, t) * variation / pixel) * taper
        const h1 = mix(start, end, s + s * (1 - s) * mix(-entry, exit, s))
        segment(x0, y0, r0, h0, bend0, x1, y1, r1, h1, bend, k === steps)
        x0 = x1
        y0 = y1
        h0 = h1
        r0 = r1
        bend0 = bend
      }

      // A large bend can leave a pool on the old floodplain. Trace the
      // former bed opposite the migration vector, with silt plugging both
      // ends. Only keep the strongest bend in a run of moving reaches.
      if (width < 24 || a === i || lakeDepth[a] || lakeDepth[i] || lakeDepth[j] || receiver[j] < 0 ||
          start - end > 3 || level(a) - start > 3) continue
      const sweep = shift(i)
      if (sweep < 0.55 || sweep <= shift(a) || sweep < shift(j)) continue
      const ox = former(i, 0) - u, oy = former(i, 3) - v
      const ux = project(a, 0) - u, uy = project(a, 3) - v
      prevX = prevY = 0
      apron = (75 + width) / pixel
      for (let k = 0; k <= steps; k++) {
        const t = k / steps, arc = 4 * t * (1 - t)
        const x1 = center + scale * (u + 0.52 * mix(ux, dx, t) + ox * arc)
        const y1 = center + scale * (v + 0.52 * mix(uy, dy, t) + oy * arc)
        const r1 = width * sweep * arc * (0.46 + 0.18 * noise(t, 3, 0.29, reachSeed)) / pixel
        if (k) segment(x0, y0, r0, start, 0, x1, y1, r1, start, 0, k === steps, true)
        x0 = x1
        y0 = y1
        r0 = r1
      }
    }
  }
}
