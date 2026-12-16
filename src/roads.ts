import { project, type Atlas } from './chart.ts'
import { civilisation, type Route } from './civilisation.ts'
import { hash, mix } from './noise.ts'
import { planetSample } from './planetTerrain.ts'

export type Point = { x: number; z: number }
export type Line = Point & { dx: number; dz: number; rail: boolean; track: boolean }

// A chart needs only the corridors it can reach before the next change of
// origin. Build each shared edge once, including at a fork or a cube seam.
export function roads(atlas: Atlas) {
  const { planet, frame } = atlas
  const { grid, seed } = planet
  const edgeKey = (i: number, j: number) => Math.min(i, j) * grid.x.length + Math.max(i, j)
  const { towns, routes } = civilisation(planet)
  const nodes = new Map<number, Point & { adjacent: Set<number> }>()
  const edges = new Map<number, { i: number; j: number; rail: boolean; points: Point[] }>()
  const lines: Line[] = []
  const verges: { start: Point; end: Point; key: number }[] = []
  function line(a: Point, b: Point, rail = false, track = false) {
    const dx = b.x - a.x,
      dz = b.z - a.z
    if (Math.max(Math.abs(dx), Math.abs(dz)) > 96) {
      const mid = { x: a.x + dx / 2, z: a.z + dz / 2 }
      line(a, mid, rail, track)
      line(mid, b, rail, track)
    } else if (dx * dx + dz * dz > 1) lines.push({ x: a.x, z: a.z, dx, dz, rail, track })
  }
  function node(i: number) {
    let n = nodes.get(i)
    if (!n) {
      n = { ...project(frame, [grid.x[i], grid.y[i], grid.z[i]]), adjacent: new Set() }
      nodes.set(i, n)
    }
    return n
  }
  for (const route of routes) {
    if (route.sea) continue
    for (let k = 1; k < route.path.length; k++) {
      const i = route.path[k - 1],
        j = route.path[k]
      if (frame[6] * grid.x[i] + frame[7] * grid.y[i] + frame[8] * grid.z[i] < 0.97) continue
      const key = edgeKey(i, j)
      const shared = edges.get(key)
      if (shared) shared.rail ||= !!route.rail
      else {
        node(i).adjacent.add(j)
        node(j).adjacent.add(i)
        edges.set(key, { i, j, rail: !!route.rail, points: [] })
      }
    }
  }

  // Ease the grid corners, keeping towns and branching junctions fixed.
  const fixed = new Set(towns.map((t) => t.cell))
  function control(i: number, toward: number) {
    const p = node(i),
      q = node(toward)
    if (p.adjacent.size !== 2 || fixed.has(i)) return { x: p.x, z: p.z, dx: q.x - p.x, dz: q.z - p.z }
    const [u, v] = p.adjacent
    const r = node(u === toward ? v : u)
    return {
      x: 0.64 * p.x + 0.18 * (q.x + r.x),
      z: 0.64 * p.z + 0.18 * (q.z + r.z),
      dx: (q.x - r.x) / 2,
      dz: (q.z - r.z) / 2,
    }
  }
  for (const edge of edges.values()) {
    const { i, j, points, rail } = edge
    const a = control(i, j),
      b = control(j, i)
    const length = Math.hypot(b.x - a.x, b.z - a.z)
    const nx = (a.z - b.z) / length,
      nz = (b.x - a.x) / length
    // Survey alternative alignments through the middle of the reach.
    // Avoid a steep cut or a wet bank where a dry shelf is close by.
    const width = Math.min(210, length * (rail ? 0.065 : 0.15))
    const preferred = (hash(i, j, seed) / 2 ** 32 - 0.5) * width * 1.35
    let best = Infinity,
      bend = 0
    for (const offset of [preferred, -width, width, 0]) {
      const x = (a.x + b.x) / 2 + (a.dx + b.dx) / 8 + nx * offset
      const z = (a.z + b.z) / 2 + (a.dz + b.dz) / 8 + nz * offset
      const { h, water } = planetSample(atlas, x, z)
      const cost =
        Math.abs(h - (planet.height[i] + planet.height[j]) / 2) +
        (h <= water ? 180 : 0) +
        0.11 * Math.abs(offset - preferred)
      if (cost < best) {
        best = cost
        bend = offset
      }
    }
    const steps = Math.max(6, Math.ceil(length / 75))
    for (let k = 0; k <= steps; k++) {
      const t = k / steps,
        s = 1 - t,
        f = t * t * (3 - 2 * t)
      const shift = 16 * t * t * s * s * bend
      const x = mix(a.x, b.x, f) + t * s * (s * a.dx + t * b.dx) + nx * shift
      const z = mix(a.z, b.z, f) + t * s * (s * a.dz + t * b.dz) + nz * shift
      points.push({ x, z })
      if (k) line(points[k - 1], points[k])
    }
    for (let k = 2; k < steps; k += 6) {
      const key = hash(i, j, seed ^ k)
      const n = k - (key & 1)
      verges.push({ start: points[n], end: points[n + 1], key })
    }
  }
  // Place rails on one side of the road for the length of a train route.
  // Share the offset endpoint where two consecutive legs meet.
  const paths = new Map<Route, Map<number, Point[]>>()
  for (const route of routes) {
    if (route.sea) continue
    const { path } = route
    let previous: Point | undefined
    const legs = new Map<number, Point[]>()
    for (let k = 1; k < path.length; k++) {
      const edge = edges.get(edgeKey(path[k - 1], path[k]))
      if (!edge) {
        previous = undefined
        continue
      }
      const leg = path[k - 1] === edge.i ? edge.points : [...edge.points].reverse()
      if (!route.rail) legs.set(k, leg)
      else {
        const track: Point[] = []
        for (let n = 0; n < leg.length; n++) {
          const a = leg[Math.max(0, n - 1)],
            b = leg[Math.min(leg.length - 1, n + 1)]
          const m = 11 / Math.hypot(b.x - a.x, b.z - a.z)
          const next: Point =
            !n && previous ? previous : { x: leg[n].x - (b.z - a.z) * m, z: leg[n].z + (b.x - a.x) * m }
          if (n) line(track[n - 1], next, true)
          track.push(next)
          previous = next
        }
        legs.set(k, track)
      }
    }
    if (legs.size) paths.set(route, legs)
  }
  return { lines, line, paths, verges }
}

export function separation(l: Line, x: number, z: number) {
  const u = x - l.x,
    v = z - l.z
  const t = Math.max(0, Math.min(1, (u * l.dx + v * l.dz) / (l.dx * l.dx + l.dz * l.dz)))
  return (l.dx * t - u) ** 2 + (l.dz * t - v) ** 2
}
