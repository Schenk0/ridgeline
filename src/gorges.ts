import { mix } from './noise.ts'
import type { Line, Point } from './roads.ts'

export type Station = Point & { y: number; span?: number }
type Survey = (x: number, z: number) => { h: number; water: number; reserved?: boolean }

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.z - a.z)

// Find the rims on the raw profile, before grade smoothing hides the drop.
// A water-only survey would leave the approaches climbing the cliff faces.
export function* spanGorges(points: Station[], sample: Survey, grade: number) {
  let first = 4
  for (let low = 4; low < points.length - 4; low++) {
    const floor = points[low].y
    if (floor > points[low - 1].y || floor >= points[low + 1].y) continue
    let best = 0, left = 0, right = 0, lift = 0
    // Keep the four stations used to ease joins between surveys on land.
    for (let i = low - 1; i >= Math.max(first, low - 14); i--) {
      const a = points[i]
      if (a.y - floor < 28) continue
      for (let j = low + 1; j <= Math.min(points.length - 5, i + 18); j++) {
        const b = points[j]
        const depth = Math.min(a.y, b.y) - floor
        if (depth < 28) continue
        const run = distance(a, b)
        if (run < 180 || run > 1100 || depth < run * 0.05 || Math.abs(b.y - a.y) > grade * run) continue
        const score = depth - run * 0.035 - Math.abs(b.y - a.y) * 0.5
        if (score <= best) continue
        // Both approaches must be able to reach their abutment without
        // a hairpin or a sharp climb. Allow a short cut or fill at each end.
        function approach(at: number, step: number, other: Station) {
          const end = points[at], p = points[at + step]
          const forward = (end.x - p.x) * (other.x - end.x) + (end.z - p.z) * (other.z - end.z)
          if (forward < 0.35 * distance(end, p) * run) return false
          let reach = 0
          for (let k = at; k !== at + 3 * step; k += step) {
            reach += distance(points[k], points[k + step])
            if (Math.abs(points[k + step].y - end.y - 2) > grade * reach + 6) return false
          }
          return true
        }
        if (!approach(i, -1, b) || !approach(j, 1, a)) continue
        yield
        // Check the straight chord, including the approaches and any
        // reserved airfield that the curved survey went around.
        const n = Math.ceil(run / 18)
        let drop = 0, clearance = 0
        for (let k = 0; k <= n; k++) {
          const t = k / n
          const { h, water, reserved } = sample(mix(a.x, b.x, t), mix(a.z, b.z, t))
          const gap = mix(a.y, b.y, t) - Math.max(h, water)
          if (reserved || gap < -3 || ((k === 0 || k === n) && h <= water)) {
            drop = 0
            break
          }
          clearance = Math.min(clearance, gap)
          drop = Math.max(drop, gap)
        }
        if (drop < 28) continue
        // Clear any high shoulder between the anchors with the same
        // adjustment at both ends, preserving the planned deck grade.
        lift = 2 - clearance
        best = score
        left = i
        right = j
      }
    }
    if (!best) continue
    const a = points[left], b = points[right]
    for (let k = left; k <= right; k++) {
      const t = (k - left) / (right - left)
      points[k] = { x: mix(a.x, b.x, t), z: mix(a.z, b.z, t), y: mix(a.y, b.y, t) + lift, span: t }
    }
    first = right + 4
    low = right + 1
  }
}

// Cable height is a function of distance across the entire gorge. Page
// boundaries and reversed route legs must never restart the parabola.
export function suspension(
  l: Line,
  range: [number, number],
  decks: number[],
  steel: number[],
  inside: (x: number, z: number) => boolean,
) {
  const length = Math.hypot(l.dx, l.dz)
  const c = l.dx / length, s = l.dz / length
  const start = range[0] < range[1] ? range[0] : 1 - range[0]
  const end = range[0] < range[1] ? range[1] : 1 - range[1]
  const rise = Math.min(87, length / (end - start) * 0.115)
  const half = l.rail ? 4 : 5.5
  const incline = Math.atan(l.dy / length) / Math.PI
  function cable(t: number) {
    const u = Math.min(t, 1 - t)
    return u < 0.2 ? 2 + (rise - 2) * (u / 0.2) ** 1.25 : 5 + (rise - 5) * ((t - 0.5) / 0.3) ** 2
  }
  const n = Math.ceil(length / 12)
  const cuts = Array.from({ length: n + 1 }, (_, i) => mix(start, end, i / n))
  for (const t of [0.2, 0.8]) if (start < t && end > t) cuts.push(t)
  cuts.sort((a, b) => a - b)
  for (let i = 1; i < cuts.length; i++) {
    const a = cuts[i - 1], b = cuts[i]
    const run = length * (b - a) / (end - start)
    if (run < 0.01) continue
    const u = ((a + b) / 2 - start) / (end - start)
    const x = l.x + u * l.dx, z = l.z + u * l.dz, y = l.y + u * l.dy
    if (!inside(x, z)) continue
    decks.push(x, z, run / 2 + 0.06, half, c, s, y, (l.rail ? 10.5 : 9.5) + incline)
    // The railway runs 11 m beside the road. Carry it on
    // transverse girders reaching back under the suspended carriageway.
    if (l.rail) steel.push(x + 5.5 * s, z - 5.5 * c, 0.65, 10, c, s, y - 1.25, 12.5 + 2 / 1024)
    const slope = l.dy / length
    for (const side of [-1, 1]) {
      const px = x - side * s * half, pz = z + side * c * half
      steel.push(px, pz, run / 2 + 0.05, 0.24, c, s, y + 0.86, 11.5 + incline)
      if (l.rail) continue
      const h = cable(a), k = cable(b)
      steel.push(px, pz, run / 2 + 0.08, 0.43, c, s, y + (h + k) / 2 + 0.42,
        11.5 + Math.atan(slope + (k - h) / run) / Math.PI)
      // Encode variable post depth in the unused style band above piers.
      function post(at: number, top: number, depth: number, width: number, across = width) {
        steel.push(px + at * c, pz + at * s, width, across, c, s, y + slope * at + top, 12.5 + depth / 1024)
      }
      if (a === 0 || b === 1) post((a === 0 ? -1 : 1) * run / 2, 3, 21, 4, 1.5)
      if (Math.abs(Math.min(a, 1 - a) - 0.2) < 1e-6) {
        post(-run / 2, rise + 2, rise + 300, 2.2, 1.45)
        if (side === 1) {
          for (const top of [-1, rise * 0.55, rise - 1])
            steel.push(x - c * run / 2, z - s * run / 2, 1.6, half, c, s,
              y - slope * run / 2 + top, 12.5 + 2.5 / 1024)
        }
      } else if (a > 0) post(-run / 2, h, h + 1, 0.16)
    }
  }
}
