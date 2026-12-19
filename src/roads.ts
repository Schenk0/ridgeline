import { complete } from './generation.ts'
import { feed, nearestJunction, type Junction } from './cityPlan.ts'
import { fieldMargin, localPoint, reserved, type Airport } from './airports.ts'
import { direction, frameAt, project, radiusM, type Atlas } from './chart.ts'
import { civilisation, type Route } from './civilisation.ts'
import { spanGorges, type Station } from './gorges.ts'
import { frontier } from './migration.ts'
import { clamp, hash, mix } from './noise.ts'
import { planetSample, riverChannels } from './planetTerrain.ts'

export type Point = { x: number; z: number }
export type Entrance = Point & { port?: { c: number; s: number } }
type Marker = Point & { span?: number }
export type Line = Point & {
  dx: number
  dz: number
  y: number
  dy: number
  rail: boolean
  track: boolean
  bridge?: { a: Point; b: Point }
  suspension?: [number, number]
  street?: 'local' | 'avenue' | 'walk'
}
type Survey = (x: number, z: number) => { h: number; water: number; valley?: number; reserved?: boolean }

// A* on a strip aligned with the two intersections. The queue contains
// construction cost so far plus the straight-line distance still to go.
// Allow sideways and backward steps so the road can double back on a slope.
export function alignment(from: Point, to: Point, sample: Survey, rail = false) {
  return complete(traceAlignment(from, to, sample, rail))
}

function* traceAlignment(
  from: Entrance,
  to: Point,
  sample: Survey,
  rail: boolean,
  channel = (x: number, z: number) => {
    const { h, water } = sample(x, z)
    return h <= water
  },
) {
  const { port } = from
  const length = Math.hypot(to.x - from.x, to.z - from.z)
  if (length < 1) return []
  const c = (to.x - from.x) / length,
    s = (to.z - from.z) / length
  const steps = Math.max(5, Math.ceil(length / (port ? 55 : 155))),
    unit = length / steps
  const half = Math.min(11, Math.ceil(steps * 0.37))
  const width = steps + 5,
    count = width * (half * 2 + 1)
  const start = half * width + 2,
    end = start + steps
  const position = (i: number) => {
    const u = ((i % width) - 2) * unit,
      v = (Math.floor(i / width) - half) * unit
    return { x: from.x + c * u - s * v, z: from.z + s * u + c * v }
  }
  const { offer, take, distance } = frontier(count)
  const parent = new Int32Array(count).fill(-1)
  const heights = new Float32Array(count).fill(NaN),
    wet = new Float32Array(count)
  const nearRiver = new Uint8Array(count)
  const remaining = new Float64Array(count)
  function probe(i: number) {
    if (!Number.isNaN(heights[i])) return
    const { x, z } = position(i)
    const { h, water, reserved, valley } = sample(x, z)
    // The river apron extends farther than half a diagonal step.
    nearRiver[i] = +(valley !== 1)
    const seaward = port && (x - from.x) * port.c + (z - from.z) * port.s > 0
    heights[i] = port && i === start ? 3 : Math.max(h, water)
    wet[i] = reserved || seaward ? 1000 : h <= water ? 4 + Math.min(18, (water - h) * 0.5) : 0
    remaining[i] = Math.hypot(to.x - x, to.z - z)
  }
  // Trace at half the 24 m raster spacing to catch narrow channels
  // between dry stakes. Charge once on entry, even on a long span.
  function bridges(a: Point, b: Point, run: number) {
    const n = Math.ceil(run / 12)
    let wet = channel(a.x, a.z)
    let count = 0
    for (let k = 1; k <= n; k++) {
      const next = channel(mix(a.x, b.x, k / n), mix(a.z, b.z, k / n))
      if (next && !wet) count++
      wet = next
    }
    return count
  }
  probe(start)
  offer(start, remaining[start])
  let visited = 0
  for (let i = take(); i !== end && i >= 0; i = take()) {
    if (++visited % 128 === 0) yield
    const spent = distance[i] - remaining[i]
    const origin = position(i)
    for (let b = -1; b <= 1; b++)
      for (let a = -1; a <= 1; a++) {
        const j = i + b * width + a
        if (j < 0 || j >= count || (i % width) + a < 0 || (i % width) + a >= width || distance[j] <= spent)
          continue
        const run = unit * (a && b ? Math.SQRT2 : 1)
        if (spent + run >= distance[j]) continue
        probe(j)
        const grade = Math.abs(heights[i] - heights[j]) / run
        const cost =
          run * (1 + wet[j] + (rail ? 740 : 440) * grade ** 2 + 1800 * Math.max(0, grade - 0.075) ** 2)
        const estimate = spent + cost + remaining[j]
        if (estimate >= distance[j]) continue
        // Starting a bridge costs as much as 800 m of level road.
        // Lakes and the sea have no river raster, so use the wet stakes there.
        const entries = nearRiver[i] || nearRiver[j]
          ? bridges(origin, position(j), run)
          : +(!wet[i] && wet[j] > 0 && wet[j] < 1000)
        if (offer(j, estimate + 800 * entries)) parent[j] = i
      }
  }
  let path = [to]
  for (let i = parent[end]; i >= 0 && i !== start; i = parent[i]) path.push(position(i))
  path.push(from)
  path.reverse()
  function crossings(points: Point[]) {
    let count = 0
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i]
      count += bridges(a, b, Math.hypot(b.x - a.x, b.z - a.z))
    }
    return count
  }
  // Rounding a bend can cut back through the river. Keep the smoothest
  // survey that doesn't add crossings.
  let rounded = path
  let best = crossings(path)
  for (let pass = 0; pass < (rail ? 5 : 3); pass++) {
    rounded = rounded.map((p, i) => {
      const a = rounded[i - 1],
        b = rounded[i + 1]
      return a && b ? { x: (a.x + 2 * p.x + b.x) / 4, z: (a.z + 2 * p.z + b.z) / 4 } : p
    })
    const spans = crossings(rounded)
    if (spans <= best) {
      path = rounded
      best = spans
    }
  }
  const stations: Station[] = []
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i]
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 86))
    for (let k = i === 1 ? 0 : 1; k <= n; k++) {
      const x = mix(a.x, b.x, k / n),
        z = mix(a.z, b.z, k / n)
      const { h, water } = sample(x, z)
      stations.push({ x, z, y: Math.max(h, water + 1) })
    }
  }
  const landingGrade = rail ? 0.045 : 0.075
  yield* spanGorges(stations, sample, landingGrade)
  // Diffuse short rises and dips into longer grades. Both ends are shared
  // with other roads and must stay at the surveyed junction elevation.
  const profile = stations.map((p) => p.y)
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 1; i < stations.length - 1; i++) {
      const a = stations[i - 1],
        b = stations[i],
        d = stations[i + 1]
      if (b.span !== undefined) continue
      const left = Math.hypot(b.x - a.x, b.z - a.z),
        right = Math.hypot(d.x - b.x, d.z - b.z)
      profile[i] = mix(b.y, mix(a.y, d.y, left / (left + right)), 0.55)
      // Diffusion can pull a landing back down towards the valley.
      if (a.span !== undefined || d.span !== undefined) {
        const anchor = a.span !== undefined ? a : d
        const rise = landingGrade * (anchor === a ? left : right)
        profile[i] = clamp(profile[i], anchor.y - rise, anchor.y + rise)
      }
    }
    for (let i = 1; i < stations.length - 1; i++) stations[i].y = profile[i]
  }
  return stations
}

// Preserve the preceding chart's surveys for the overlap on long flights.
const surveys = new WeakMap<Atlas['planet'], Map<number, Station[]>>()

// Build the shared network before surveying. A through road may move away
// from regional cell centres, while towns and branching junctions stay fixed.
export function* roads(atlas: Atlas, fields: Airport[], mapRange?: number) {
  const { planet, frame } = atlas
  const { grid, seed } = planet
  const edgeKey = (i: number, j: number) => Math.min(i, j) * grid.x.length + Math.max(i, j)
  const { towns, routes } = civilisation(planet)
  const previousSurveys = surveys.get(planet)
  const currentSurveys = new Map<number, Station[]>()
  // A small map survey must not evict the flight chart's cached routes.
  if (!mapRange) surveys.set(planet, currentSurveys)
  const horizon = mapRange ? Math.cos((mapRange + 6000) / radiusM) : 0.98
  const nodes = new Map<number, Set<number>>()
  const edges = new Map<number, { i: number; j: number; rail: boolean; points: Station[] }>()
  const lines: Line[] = []
  // A page or farmstead only needs nearby segments. Index each start once
  // and include the longest possible segment in the search margin.
  const sectors = new Map<number, Line[]>()
  const sector = (v: number) => Math.floor(v / 1600)
  function nearby(x: number, z: number, radius: number) {
    const reach = radius + 96
    const found: Line[] = []
    for (let i = sector(x - reach); i <= sector(x + reach); i++)
      for (let j = sector(z - reach); j <= sector(z + reach); j++) {
        const bucket = sectors.get(i * 65536 + j)
        if (bucket) for (const l of bucket) if (separation(l, x, z) < radius ** 2) found.push(l)
      }
    return found
  }
  const verges: { start: Station; end: Station; key: number }[] = []
  function line(
    a: Marker,
    b: Marker,
    rail = false,
    track = false,
    y = NaN,
    end = NaN,
    street?: Line['street'],
    bridge?: Line['bridge'],
  ) {
    const dx = b.x - a.x,
      dz = b.z - a.z
    const suspension: Line['suspension'] = a.span !== undefined && b.span !== undefined ? [a.span, b.span] : undefined
    if (Math.max(Math.abs(dx), Math.abs(dz)) > 96) {
      const mid = { x: a.x + dx / 2, z: a.z + dz / 2, span: suspension && (suspension[0] + suspension[1]) / 2 }
      line(a, mid, rail, track, y, (y + end) / 2, street, bridge)
      line(mid, b, rail, track, (y + end) / 2, end, street, bridge)
    } else if (dx * dx + dz * dz > 1) {
      const segment = { x: a.x, z: a.z, dx, dz, y, dy: end - y, rail, track, street, bridge, suspension }
      lines.push(segment)
      const key = sector(a.x) * 65536 + sector(a.z)
      const bucket = sectors.get(key)
      if (bucket) bucket.push(segment)
      else sectors.set(key, [segment])
    }
  }
  function* survey(local: Atlas, from: Entrance, to: Point, rail = false, key?: number) {
    const world = (x: number, z: number) =>
      local === atlas ? { x, z } : project(frame, direction(local.frame, x, z))
    const centre = world((from.x + to.x) / 2, (from.z + to.z) / 2)
    const range = Math.hypot(to.x - from.x, to.z - from.z) * 0.84 + 2500
    const nearby = fields.filter((a) => (a.x - centre.x) ** 2 + (a.z - centre.z) ** 2 < range ** 2)
    const rivers = riverChannels(local)
    const stations =
      (key !== undefined ? previousSurveys?.get(key) : undefined) ??
      (yield* traceAlignment(
        from,
        to,
        (x, z) => {
          const q = planetSample(local, x, z)
          if (!nearby.length) return q
          const p = world(x, z)
          for (const field of nearby) {
            const { across, aft } = localPoint(field, p.x, p.z)
            if (fieldMargin(field, across, aft) < 72) return { h: q.h, water: q.water, reserved: true }
          }
          return q
        },
        rail,
        (x, z) => rivers(x, z).coverage > 0,
      ))
    if (key !== undefined) currentSurveys.set(key, stations)
    return stations.map((p) => ({ ...world(p.x, p.z), y: p.y, span: p.span }))
  }
  function pave(points: Station[]) {
    for (let n = 1; n < points.length; n++)
      line(points[n - 1], points[n], false, false, points[n - 1].y, points[n].y)
  }
  function* access(from: Entrance, town: Point, nodes: Junction[]) {
    const { port } = from
    if (!port) {
      const gate = nearestJunction(from, nodes)
      pave(yield* survey(atlas, from, gate ?? town))
      if (gate) feed(gate)
      return
    }
    // Try the closest inland junction first. A winding approach may have
    // enough run even when a straight ramp would be too steep.
    const limit = 0.12
    const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
    const inland = nodes.filter(p => (p.x - from.x) * port.c + (p.z - from.z) * port.s < -18)
    const nearest = nearestJunction(from, inland)
    const fallback = nearestJunction(from, inland.filter(p => Math.abs(p.h - 3) <= limit * distance(p, from)))
    for (const gate of new Set([nearest, fallback])) {
      if (!gate) continue
      const points = yield* survey(atlas, from, gate)
      const run = points.reduce((sum, p, i) => sum + (i ? distance(p, points[i - 1]) : 0), 0)
      if (Math.abs(gate.h - 3) > limit * run) continue
      points[0].y = 3
      points[points.length - 1].y = gate.h
      // Clip from both fixed endpoints, following the terrain between them.
      for (const step of [1, -1]) {
        for (let i = step > 0 ? 1 : points.length - 2; i > 0 && i < points.length - 1; i += step) {
          const a = points[i - step], b = points[i]
          const rise = limit * distance(a, b)
          b.y = clamp(b.y, a.y - rise, a.y + rise)
        }
      }
      pave(points)
      feed(gate)
      return
    }
  }
  function connect(i: number, j: number) {
    if (!nodes.has(i)) nodes.set(i, new Set())
    nodes.get(i)!.add(j)
  }
  for (const route of routes) {
    yield
    if (route.sea) continue
    for (let k = 1; k < route.path.length; k++) {
      const i = route.path[k - 1],
        j = route.path[k]
      const key = edgeKey(i, j),
        shared = edges.get(key)
      if (shared) shared.rail ||= !!route.rail
      else {
        connect(i, j)
        connect(j, i)
        edges.set(key, { i, j, rail: !!route.rail, points: [] })
      }
    }
  }
  const fixed = new Set(towns.map((t) => t.cell))
  for (const [i, adjacent] of nodes) if (adjacent.size !== 2) fixed.add(i)
  const visited = new Set<number>()
  const unit = (i: number) => [grid.x[i], grid.y[i], grid.z[i]]
  const sections: Station[][] = []
  const joins = new Map<number, Station[]>()
  // Only town and fork endpoints are fixed during the survey. Ease the join between searches
  // on longer roads before the pavement, verges and freight paths are read.
  function join(cell: number, points: Station[]) {
    if (fixed.has(cell)) return
    const other = joins.get(cell)
    if (!other) {
      joins.set(cell, points)
      return
    }
    const path = [...other.reverse().slice(0, -1), ...points]
    const mid = other.length - 1
    for (let pass = 0; pass < 6; pass++) {
      for (const field of ['x', 'z', 'y'] as const) {
        let prev = path[mid - 4][field]
        for (let i = mid - 3; i <= mid + 3; i++) {
          const here = path[i][field]
          path[i][field] = 0.5 * here + 0.25 * (prev + path[i + 1][field])
          prev = here
        }
      }
    }
    Object.assign(other[mid], path[mid])
  }
  function* section(cells: number[]) {
    const i = cells[0],
      j = cells[cells.length - 1]
    if (frame[6] * grid.x[i] + frame[7] * grid.y[i] + frame[8] * grid.z[i] < horizon) return
    const legs = cells.slice(1).map((cell, k) => edges.get(edgeKey(cells[k], cell))!)
    // Use a reproducible tangent frame so re-centring the flight chart
    // can't move a road to the other side of a hill.
    const local = { planet, frame: frameAt(unit(i)) }
    const points = yield* survey(
      local,
      { x: 0, z: 0 },
      project(local.frame, unit(j)),
      legs.some((l) => l.rail),
      edgeKey(i, cells[1]),
    )
    sections.push(points)
    join(i, points.slice(0, 5))
    join(j, points.slice(-5).reverse())
    for (let k = 2; k < points.length - 1; k += 6) {
      const key = hash(i, j, seed ^ k),
        n = k - (key & 1)
      verges.push({ start: points[n], end: points[n + 1], key })
    }
    // Preserve each route's regional travel clock and direction.
    const index = (k: number) => Math.round((k * (points.length - 1)) / legs.length)
    legs.forEach((edge, k) => {
      edge.points = points.slice(index(k), index(k + 1) + 1)
      if (edge.i !== cells[k]) edge.points.reverse()
    })
  }
  for (const start of fixed)
    for (const next of nodes.get(start) ?? []) {
      if (visited.has(edgeKey(start, next))) continue
      let chain = [start],
        previous = start,
        i = next
      while (true) {
        visited.add(edgeKey(previous, i))
        chain.push(i)
        if (chain.length === 5 || fixed.has(i)) {
          if (i === chain[0]) {
            yield* section(chain.slice(0, -1))
            yield* section(chain.slice(-2))
          } else yield* section(chain)
          yield
          chain = [i]
        }
        if (fixed.has(i)) break
        const [a, b] = nodes.get(i)!
        const next = a === previous ? b : a
        previous = i
        i = next
      }
    }
  for (const section of sections) {
    pave(section)
    yield
  }
  // The uncut surveys above inform zoning and the siting of works. Only
  // pave the portions outside the towns once we know the actual streets.
  function* finish(entrances: Map<number, Junction[]>) {
    lines.length = 0
    sectors.clear()
    const paths = new Map<Route, Map<number, Point[]>>()
    const railEnds: { gate: Point; stop: Point; next: Point; side: number }[] = []
    // Shared portions can be traversed in either direction.
    const paved = new Map<Station, Set<Station>>()
    function covered(a: Station, b: Station) {
      return paved.get(a)?.has(b) || paved.get(b)?.has(a)
    }
    for (const route of routes) {
      yield
      if (route.sea) continue
      const { path } = route
      const legs = new Map<number, Station[]>()
      for (let k = 1; k < path.length; k++) {
        const edge = edges.get(edgeKey(path[k - 1], path[k]))
        if (edge?.points.length)
          legs.set(k, path[k - 1] === edge.i ? edge.points : [...edge.points].reverse())
      }
      if (!legs.size) continue
      const feeders = new Map<Station, Junction[]>()
      // Walk from the countryside towards each town. A fork can be
      // several regional cells inside the footprint of a large city.
      function* enter(start: boolean) {
        const nodes = entrances.get(start ? path[0] : path[path.length - 1])
        if (!nodes?.length) return
        const local = nodes[0]
        const radius = nodes.reduce((r, a) => Math.max(r, Math.hypot(a.x - local.x, a.z - local.z)), 0) + 110
        const step = start ? -1 : 1
        for (let k = start ? path.length - 1 : 1; k > 0 && k < path.length; k += step) {
          const leg = legs.get(k)
          if (!leg) continue
          for (let n = start ? leg.length - 2 : 1; n >= 0 && n < leg.length; n += step) {
            const p = leg[n]
            if (p.span !== undefined || leg[n - step].span !== undefined) continue
            const last = start ? k === 1 && n === 0 : k === path.length - 1 && n === leg.length - 1
            if (!last && Math.hypot(p.x - local.x, p.z - local.z) > radius) continue
            const gate = nearestJunction(p, nodes, last ? Infinity : 105)
            if (!gate) continue
            // A street can skirt an approach where its parallel track and
            // platform would intrude. Keep looking for a wider landing.
            if (route.rail && !last && fields.some(a => reserved(a, gate.x, gate.z, 65))) continue
            const entry = { x: gate.x, z: gate.z, y: gate.h }
            const outside = leg[n - step]
            const approach =
              Math.hypot(entry.x - outside.x, entry.z - outside.z) > 190
                ? (yield* survey(atlas, outside, gate)).slice(1, -1)
                : []
            legs.set(
              k,
              start
                ? [entry, ...approach.reverse(), ...leg.slice(n + 1)]
                : [...leg.slice(0, n), ...approach, entry],
            )
            for (let i = k + step; i > 0 && i < path.length; i += step) legs.delete(i)
            feeders.set(entry, feed(gate))
            return
          }
        }
      }
      yield* enter(true)
      yield* enter(false)
      const travel = new Map<number, Point[]>()
      let previous: Marker | undefined
      for (const [k, leg] of legs) {
        for (let i = 1; i < leg.length; i++) {
          const a = leg[i - 1],
            b = leg[i]
          if (covered(a, b)) continue
          if (!paved.has(a)) paved.set(a, new Set())
          paved.get(a)!.add(b)
          line(a, b, false, false, a.y, b.y)
        }
        if (!route.rail) {
          const from = feeders.get(leg[0]) ?? [],
            to = feeders.get(leg[leg.length - 1]) ?? []
          travel.set(k, from.length || to.length ? [...from.reverse(), ...leg, ...to] : leg)
          continue
        }
        // Offset the rails before setting out platforms on the outer side.
        const track: Point[] = []
        if (!legs.has(k - 1)) previous = undefined
        for (let n = 0; n < leg.length; n++) {
          const a = leg[n - 1] ?? leg[n],
            b = leg[n + 1] ?? legs.get(k + 1)?.[1] ?? leg[n]
          const m = 11 / (Math.hypot(b.x - a.x, b.z - a.z) || 1)
          const next: Marker = !n && previous ? previous : {
            x: leg[n].x - (b.z - a.z) * m,
            z: leg[n].z + (b.x - a.x) * m,
            span: leg[n].span,
          }
          track.push(next)
          previous = next
        }
        // Leave the intersection clear for a forecourt. Trim the actual
        // travel path too, and never put a terminal on a chart boundary.
        for (const side of [1, -1]) {
          const n = side === 1 ? 0 : leg.length - 1
          const gate = leg[n]
          if (!feeders.has(gate)) continue
          const stop = track[n], next = track[n + side]
          const run = Math.hypot(next.x - stop.x, next.z - stop.z)
          const t = Math.min(0.45, 22 / run)
          stop.x = mix(stop.x, next.x, t)
          stop.z = mix(stop.z, next.z, t)
          railEnds.push({ gate, stop, next, side })
        }
        for (let n = 1; n < track.length; n++)
          line(track[n - 1], track[n], true, false, leg[n - 1].y, leg[n].y)
        travel.set(k, track)
      }
      paths.set(route, travel)
    }
    return {
      paths,
      railEnds,
      verges: verges.filter(({ start, end }) => start.span === undefined && end.span === undefined && covered(start, end)),
    }
  }
  return { lines, line, access, finish, nearby }
}

export function separation(l: Line, x: number, z: number) {
  const u = x - l.x,
    v = z - l.z
  const t = Math.max(0, Math.min(1, (u * l.dx + v * l.dz) / (l.dx * l.dx + l.dz * l.dz)))
  return (l.dx * t - u) ** 2 + (l.dz * t - v) ** 2
}
