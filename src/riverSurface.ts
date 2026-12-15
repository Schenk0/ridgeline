import type { Planet } from './geology.ts'
import { clamp, mix, noise, smooth } from './noise.ts'
import { radius } from './sphere.ts'

type Rivers = Pick<Planet, 'grid' | 'drift' | 'lakeDepth' | 'flow' | 'height' | 'receiver' | 'seed'>

// The map and the terrain use the same displaced junctions. Project world
// directions first so a bend is continuous across cube faces and the poles.
export function channelProjection({ grid: { x, y, z, area }, drift, lakeDepth }: Rivers,
  main: Int32Array, receiver: Int32Array, frame: number[]) {
  function project(i: number, axis: number) {
    return x[i] * frame[axis] + y[i] * frame[axis + 1] + z[i] * frame[axis + 2]
  }
  return (i: number, axis: number) => {
    const offset = (drift[3 * i] * frame[axis] + drift[3 * i + 1] * frame[axis + 1]
      + drift[3 * i + 2] * frame[axis + 2]) * 0.38 * Math.sqrt(area[i]) / radius
    const a = main[i], b = receiver[i], center = project(i, axis)
    return offset + (a < 0 || b < 0 || lakeDepth[i] >= 1 ? center
      : (project(a, axis) + 4 * center + project(b, axis)) / 6)
  }
}

// Rasterize a square centered on frame[6..8], increasing east and north.
// R is water coverage, G is bank influence and BA is the water surface in
// quarter metres, high byte first. Span is the full width in metres.
export function riverMap(world: Rivers, main: Int32Array) {
  const { grid: { x, y, z, size: cells }, receiver, height, lakeDepth, flow, seed } = world
  const reaches: number[] = []
  const junctions = new Set<number>()
  for (let i = 0; i < receiver.length; i++) {
    const j = receiver[i]
    // Keep the outlet of a lake connected to its river, but leave its
    // submerged interior free of channels.
    if (j < 0 || flow[i] < 28 || (lakeDepth[i] >= 1 && lakeDepth[j] >= 1)) continue
    if (main[j] !== i || lakeDepth[j] >= 1) junctions.add(j)
    reaches.push(i)
  }
  const metres = radius * 1000
  const level = (i: number) => Math.max(0, height[i] + lakeDepth[i])
  const halfWidth = (i: number) => Math.min(115, 1.9 * flow[i] ** 0.43)
  let nearest = new Float32Array(0)
  return (frame: number[], span: number, size: number, target: Uint8Array) => {
    target.fill(0)
    if (nearest.length !== size * size) nearest = new Float32Array(size * size)
    nearest.fill(Infinity)
    const pixel = span / size, scale = metres / pixel, center = (size - 1) / 2
    const project = channelProjection(world, main, receiver, frame)
    // Include the longest displaced reach beyond the patch and discard
    // the opposite hemisphere before projecting individual junctions.
    const bound = (span / 2 + 950 + 3 * pixel) / metres + 6 / cells
    const visible = Math.sqrt(Math.max(0, 1 - 2 * bound * bound))

    // Clip each scanline to the segment's normal planes. At a bend the
    // two strips leave a gap on the outside, covered by the new start cap.
    let prevX = 0, prevY = 0, apron = 0
    function segment(x0: number, y0: number, r0: number, h0: number,
      x1: number, y1: number, r1: number, h1: number, last: boolean) {
      const length = Math.hypot(x1 - x0, y1 - y0)
      if (!length) return
      const ex = (x1 - x0) / length, ey = (y1 - y0) / length
      const turn = Math.min(1, Math.hypot(ex - prevX, ey - prevY))
      prevX = ex
      prevY = ey
      const transpose = Math.abs(ey) > Math.abs(ex)
      if (transpose) {
        ;[x0, y0] = [y0, x0]
        ;[x1, y1] = [y1, x1]
      }
      const dx = x1 - x0, dy = y1 - y0, inverse = 1 / (length * length)
      const pad = Math.max(r0, r1) + apron + 2.5
      const left = Math.max(0, Math.ceil(Math.min(x0, x1) - pad))
      const right = Math.min(size - 1, Math.floor(Math.max(x0, x1) + pad))
      const bottom = Math.max(0, Math.ceil(Math.min(y0, y1) - pad))
      const top = Math.min(size - 1, Math.floor(Math.max(y0, y1) + pad))
      const head = -(pad * turn + 1) * length / dx, tail = (length + (last ? pad : 1)) * length / dx
      const lo = Math.min(head, tail), hi = Math.max(head, tail)
      for (let row = bottom; row <= top; row++) {
        const v = row - y0
        const origin = x0 - v * dy / dx
        const limit = Math.min(right, Math.floor(origin + hi))
        for (let col = Math.max(left, Math.ceil(origin + lo)); col <= limit; col++) {
          const u = col - x0, k = transpose ? col * size + row : row * size + col
          const t = clamp((u * dx + v * dy) * inverse)
          const a = u - dx * t, b = v - dy * t, r = mix(r0, r1, t)
          const d = Math.sqrt(a * a + b * b) - r
          // Extend the level beyond the banks so filtered samples cannot
          // interpolate between the channel height and an empty texel.
          if (d > apron + 2.5 || d / apron >= nearest[k]) continue
          nearest[k] = d / apron
          const h = Math.min(65535, Math.round(mix(h0, h1, t) * 4))
          target[k * 4] = Math.round(255 * clamp(0.5 - d, 0, Math.min(1, 2 * r)))
          target[k * 4 + 1] = Math.round(255 * (1 - smooth(0, apron, d)))
          target[k * 4 + 2] = h >> 8
          target[k * 4 + 3] = h & 255
        }
      }
    }

    for (const i of reaches) {
      if (x[i] * frame[6] + y[i] * frame[7] + z[i] * frame[8] <= visible) continue
      const u = project(i, 0), v = project(i, 3)
      if (Math.abs(u) > bound || Math.abs(v) > bound) continue
      const j = receiver[i], a = main[i] < 0 ? i : main[i], b = receiver[j] < 0 ? j : receiver[j]
      const dx = project(j, 0) - u, dy = project(j, 3) - v
      const length = Math.hypot(dx, dy)
      if (!length) continue
      const start = level(i), end = level(j)
      // Stop where the descending bed reaches sea level. Extending to the
      // center of an ocean cell would build an elevated spit underwater.
      const finish = receiver[j] < 0 && height[j] < 0 ? start / (start - height[j]) : 1
      if (!finish) continue
      const joins = junctions.has(j), leaves = junctions.has(i)
      const source = main[i] < 0 && !leaves && lakeDepth[i] < 1
      const width = halfWidth(i), next = Math.min(1.3 * width, halfWidth(j))
      const steps = Math.max(4, Math.ceil(length * metres / Math.max(25, 1.5 * pixel)))
      // The cubic tangents match the globe's Bézier controls. Short lateral
      // bends favor gentle slopes and decay to zero at both junctions.
      const ax = 0.5 * (u - project(a, 0) - dx), ay = 0.5 * (v - project(a, 3) - dy)
      const bx = dx - 0.5 * (project(b, 0) - u), by = dy - 0.5 * (project(b, 3) - v)
      const amplitude = 6 + 31 * smooth(40, 2, (start - end) / (length * radius))
      let x0 = center + u * scale, y0 = center + v * scale
      let r0 = source ? 0 : width / pixel, h0 = start
      prevX = prevY = 0
      apron = (115 + 2.4 * width + 365 * smooth(10, 112, (start - end) / (length * radius))) / pixel
      for (let k = 1; k <= Math.ceil(steps * finish); k++) {
        const t = Math.min(finish, k / steps), q = t * (1 - t), distance = t * length * metres
        const bend = 16 * q * q * amplitude * noise(distance, i, 210, seed) / (length * metres)
        const x1 = center + scale * (u + dx * t + q * mix(ax, bx, t) - dy * bend)
        const y1 = center + scale * (v + dy * t + q * mix(ay, by, t) + dx * bend)
        const variation = 1 + 0.6 * q * noise(distance, i, 137, seed + 1)
        const s = t / finish
        const r1 = mix(width, next, t) * variation * (source ? smooth(0, 0.25, s) : 1) / pixel
        // Ease the grade at confluences. The tributaries meet the trunk
        // at the same elevation even where their upstream slopes differ.
        const grade = (joins ? s : 0) - (leaves ? 1 - s : 0)
        const h1 = mix(start, end, s + 0.85 * s * (1 - s) * grade)
        segment(x0, y0, r0, h0, x1, y1, r1, h1, t === finish)
        x0 = x1
        y0 = y1
        h0 = h1
        r0 = r1
      }
    }
  }
}
