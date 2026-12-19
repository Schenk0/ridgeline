import { battlements, fort, roofProfile, roofHeight, stride } from './buildings.ts'
import {
  landscape,
  chimney,
  lampPost,
  lawn,
  garden,
  patio,
  corners,
  path,
  planter,
  bench,
  parasol,
  counter,
  type Home,
} from './neighbourhood.ts'
import { foundations } from './foundations.ts'
import { promenade, type Front } from './waterfront.ts'
import { localPoint, reserved, type Airport } from './airports.ts'
import { convergence, project, type Atlas } from './chart.ts'
import { complete } from './generation.ts'
import { planCity, type cityPlan, contains, lots, type Block, type Plot } from './cityPlan.ts'
import { planetSample } from './planetTerrain.ts'
import { civilisation, townRadius } from './civilisation.ts'
import { clamp, hash, mix, noise, smooth, tau } from './noise.ts'
import { cell, ground, N, pageIndex, tile, type Page, type World } from './terrain.ts'
import { infrastructure, type Development } from './infrastructure.ts'
import { suspension } from './gorges.ts'
import { roads, separation, type Point, type Line, type Entrance } from './roads.ts'

const farmRadius = 60

type Holding = Point & {
  radius: number
  extent: number
  harvest: number
  c: number
  s: number
  phase: number
}

// The same local growing conditions govern the crop mask and the farm yards.
// Large cities have a fringe of undeveloped land before the working fields.
function cultivation(p: Holding, u: number, v: number, wet: number, temp: number) {
  const d = Math.hypot(u, v)
  const soil =
    0.66 * p.harvest + 0.32 * wet + 0.52 * noise(u, v, 1470, p.phase) + 0.26 * noise(v, u, 480, p.phase)
  const fringe = smooth(450, 1750, p.radius) * (480 + 430 * noise(u, v, 990, p.phase))
  return (
    smooth(0.41, 0.64, soil) *
    smooth(0.14, 0.34, temp) *
    smooth(p.radius * 0.74 + fringe, p.radius + fringe + 160, d) *
    (1 - smooth(0.61, 1, d / p.extent))
  )
}

// Weighted distance gives a major town more room without claiming
// a nearby village's central streets.
function nearest<T extends Holding>(plots: T[], x: number, z: number) {
  let best = Infinity,
    second = Infinity,
    plot: T | undefined
  for (const p of plots) {
    const d = (p.x - x) ** 2 + (p.z - z) ** 2
    if (d >= p.extent ** 2) continue
    const score = d / (p.radius * (1 - smooth(0.65, 1, d / p.extent ** 2)))
    if (score < best) {
      second = best
      best = score
      plot = p
    } else second = Math.min(second, score)
  }
  // Leave a narrow strip of grass where different survey grids meet.
  const margin = plot ? (Math.sqrt(second) - Math.sqrt(best)) * Math.sqrt(plot.radius) : 0
  return { plot, margin }
}

// The Surface map can survey a remote region without allocating flight
// textures or changing the terrain pages under the paused aircraft.
export function districtPlan(atlas: Atlas, fields: Airport[], mapRange?: number) {
  return complete(planDistricts(atlas, fields, mapRange))
}

function* planDistricts(atlas: Atlas, fields: Airport[], mapRange?: number) {
  const range = mapRange ?? 62000
  const { planet, frame } = atlas
  const { grid, seed } = planet
  const { towns, fertility, routes } = civilisation(planet)
  const shipping = new Float64Array(towns.length)
  for (const r of routes)
    if (r.sea) {
      shipping[r.from] += r.traffic
      shipping[r.to] += r.traffic
    }
  const channels = new Map<number, Point[]>()
  const point = (i: number) => project(frame, [grid.x[i], grid.y[i], grid.z[i]])
  const places = towns.map((t, index) => {
    const { x, z } = point(t.cell)
    const angle = (tau * hash(t.cell, 3, seed)) / 4294967296 - convergence(frame, x, z)
    const radius = townRadius(t.population)
    const harvest = fertility[t.cell]
    return {
      x,
      z,
      angle,
      c: Math.cos(angle),
      s: Math.sin(angle),
      town: t,
      shipping: shipping[index],
      harvest,
      radius,
      phase: hash(t.cell, 12, seed),
      extent: radius + 6500 * Math.sqrt(harvest),
    }
  })
  const { lines, line, access, finish, nearby } = yield* roads(atlas, fields, mapRange)
  const drives: { from: Entrance; city: (typeof places)[number] }[] = []
  const terminals: [Point, Point][] = []
  for (const a of fields) {
    // Avoid surveying access roads for airports on the far side of the globe.
    if (Math.hypot(a.x, a.z) > range + 6000) continue
    const city = places.find((p) => p.town.cell === a.town)
    if (!city || Math.hypot(city.x - a.x, city.z - a.z) > 50000) continue
    // Meet the terminal from its landside, skirting either runway end if needed.
    const { across, aft } = localPoint(a, city.x, city.z)
    const drive = (u: number, v: number) => ({
      x: a.x + a.cos * u - a.sin * v,
      z: a.z + a.sin * u + a.cos * v,
    })
    const entrance = a.dirt ? 105 : 245
    const gate = drive(entrance, 0)
    if (across < 110 || (a.parallel && across > a.parallel - 110)) {
      const v = (a.halfLength + 320) * (aft > 0 ? 1 : -1)
      const exit = drive(entrance, v)
      const corner = drive(across < 110 ? -220 : (a.parallel ?? 0) + 220, v)
      terminals.push([gate, exit], [exit, corner])
      drives.push({ from: corner, city })
    } else drives.push({ from: gate, city })
  }
  // Follow each port's adjacent sea cells down to the actual high-resolution
  // shoreline. Offset the wharf to leave the centre of the shipping lane open.
  const works: Development[] = []
  const sample = (x: number, z: number) => planetSample(atlas, x, z)
  function site(
    x: number,
    z: number,
    c: number,
    s: number,
    radius: number,
    mine = false,
    { quay = 0, yard = 0, level }: { quay?: number; yard?: number; level?: number } = {},
  ) {
    const lots: number[] = []
    works.push({ x, z, c, s, radius, mine, quay, yard, level, lots })
    return (u: number, v: number, a: number, b: number, h: number, style: number) =>
      lots.push(x + c * u - s * v, z + s * u + c * v, a, b, c, s, h, style)
  }
  for (const p of places) {
    const { town } = p
    if (Math.hypot(p.x, p.z) > range + 2000) continue
    yield
    if (town.port) {
      coast: for (let k = 0; k < 4; k++) {
        const neighbor = grid.neighbors[8 * town.cell + k]
        if (!planet.ocean[neighbor]) continue
        const seaward = point(neighbor)
        const d = Math.hypot(seaward.x - p.x, seaward.z - p.z)
        const east = (seaward.x - p.x) / d,
          south = (seaward.z - p.z) / d
        for (const side of [-110, 110]) {
          const startX = p.x - side * south,
            startZ = p.z + side * east
          for (let u = 0; u < d + 130; u += 24) {
            let x = startX + east * u,
              z = startZ + south * u
            const shore = sample(x, z)
            if (shore.h > 0 || shore.water > 0) continue
            if (u === 0 || sample(x + east * 140, z + south * 140).h > -3) break
            if (fields.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < (b.halfLength + 1400) ** 2)) break
            // A working waterfront has a reclaimed apron behind a retaining
            // wall and dredged water between the projecting finger piers.
            const big = p.shipping > 120
            const cargo = p.shipping > 1000 && (town.industry > 0 || town.mine > 0 || p.shipping > 3000)
            const quay = cargo ? 600 : big ? (town.population > 50000 ? 440 : 240) : 100
            const yard = cargo ? 195 : 115
            // Fit the wall to the coast. Minimise fill under the warehouses
            // and excavation beyond the pier heads, facing the shipping lane.
            let c = east,
              s = south,
              best = Infinity
            for (let turn = -8; turn <= 8; turn++) {
              const angle = Math.atan2(south, east) + turn * 0.15
              const dx = Math.cos(angle),
                dz = Math.sin(angle)
              let cost = Math.abs(turn)
              for (const v of [-quay, -quay / 2, 0, quay / 2, quay]) {
                const h = (u: number) => sample(x + u * dx - v * dz, z + u * dz + v * dx).h
                cost += Math.abs(h(0)) + Math.max(0, -h(-yard)) + 3 * Math.max(0, h(265) + 3)
              }
              if (cost < best) {
                best = cost
                c = dx
                s = dz
              }
            }
            // On a steep shore reclaim more of the apron from the sea.
            // Keep the gate on land and minimise the worst cut across the back.
            let shift = 0
            best = Infinity
            for (let fill = 0; fill <= yard; fill += cell) {
              const back = fill - yard - 32
              const height = (v: number) => sample(x + c * back - s * v, z + s * back + c * v).h
              const gate = height(0)
              if (fill && (gate < 2 || sample(x + c * (fill + 265), z + s * (fill + 265)).h > -3)) break
              let cut = Math.abs(gate - 3)
              for (const v of [-quay, -quay / 2, quay / 2, quay])
                cut = Math.max(cut, Math.abs(height(v) - 3))
              const cost = cut + Math.abs(gate - 3) + fill * 0.06
              if (cost < best) {
                best = cost
                shift = fill
              }
              if (cut < 7) break
            }
            x += c * shift
            z += s * shift
            const berth = site(x, z, c, s, Math.hypot(quay + 70, 300), false, { quay, yard })
            channels.set(
              town.cell,
              [90, 310].map((u) => ({ x: x + c * u, z: z + s * u })),
            )
            // Keep a clear cross aisle from the apron through the sheds.
            const gate = { x: x - c * (yard + 32), z: z - s * (yard + 32) }
            terminals.push([{ x: x - c * 29, z: z - s * 29 }, gate])
            drives.push({ city: p, from: { ...gate, port: { c, s } } })
            for (let v = -quay + 10; v < quay; v += 20) {
              berth(24, v, 16, 10.05, 3.25, 5)
              if (Math.abs(v) < (big ? 40 : 20)) continue
              // Keep the gate and the quay road clear. Beyond the freight
              // sheds alternate tank farms with short rows of stacked cargo.
              const bay = hash(Math.floor((v + quay) / 100), seed, town.cell)
              if (bay % 3 === 0 && (v + quay) % 100 < 80) {
                for (const u of [0, 17]) berth(-yard - u, v, 7, 7, 12 + (bay & 4), 4.75)
              } else {
                for (let r = 0; r < 3; r++) {
                  const n = hash(r, v, bay)
                  if (n % 5) berth(-yard - 6 - 6 * r, v, 2, 7, 6 + (n % 3) * 3, 6 + (n & 3) / 4)
                }
              }
              // Staging lanes face the water. Keep the head of every pier
              // clear so vehicles can turn off the quay road.
              const along = (v + quay + 100) % 180
              if (along > 40 && along < 150 && (!big || (bay & 3))) {
                for (const u of [-12, -6, 0]) {
                  const n = hash(u, v, town.cell)
                  if (n % 4) berth(u, v, 2, 7, 6 + (n & 1) * 3, 6 + ((n >> 2) & 3) / 4)
                }
              }
              if (!big) {
                // Small harbours mix workshops and offices along the quay,
                // with a service aisle between them and the freight sheds.
                const key = hash(v, town.cell, seed)
                berth(-88, v, 12, 9, 8 + (key & 3), 3.1 + (key % 7) / 10)
                if (Math.abs(v) === 30 || key % 3)
                  berth(-53, v, 8, 7, 9 + (key % 9), 1.1 + (key % 5) / 10)
                else for (const u of [-48, -54, -60]) berth(u, v, 2, 7, 6, 6 + (key & 3) / 4)
                continue
              }
              // Freight depots occupy the inland row. Container stacks
              // leave a service lane along the full length of the apron.
              if ((v + quay) % 80 !== 70) {
                berth(
                  cargo ? -167 : -92,
                  v,
                  13,
                  10,
                  12 + (hash(v, town.cell, seed) & 3),
                  3.1 + (bay % 8) / 10,
                )
                if (cargo) berth(-141, v, 13, 10, 13, 3.55)
              }
              for (let r = 0; r < (cargo ? 11 : 3); r++) {
                const stack = hash(v, r, town.cell)
                if (stack % 5 === 0) continue
                berth(-50 - 6 * r, v, 2, 7, 6 + 3 * ((stack >>> 1) % 3), 6 + ((stack >> 5) & 3) / 4)
              }
            }
            // Keep the middle of the approach open to shipping.
            for (let v = -quay + 80; v <= quay - 40; v += 180) {
              if (Math.abs(v + 10) < 65 && quay > 100) continue
              const length = cargo ? 11 : big ? 7 + (hash(v, seed, town.cell) & 3) : 5
              for (let j = 0; j < length; j++) {
                berth(40 + 20 * j, v, 10.06, 10, 3, 5)
                if (!big) continue
                berth(40 + 20 * j, v + 20, 10.06, 10, 3, 5)
                for (let r = 0; r < 3; r++)
                  berth(40 + 20 * j, v + 13 + 6 * r, 6, 2, 6 + ((j + r) % 3) * 3, 6 + ((j + 2 * r) % 5) / 5)
              }
              if (big)
                for (const q of cargo ? [70, 140, 210] : length > 8 ? [80, 160] : [90]) {
                  for (const dv of [-6, 6]) berth(q, v + dv, 2, 2, 30, 7)
                  berth(q, v - 5, 2.5, 14, 33, 8)
                }
            }
            break coast
          }
        }
      }
    }
    for (const mine of [true, false]) {
      if (!(mine ? town.mine : town.fort)) continue
      const radius = mine ? 180 : 76
      let best = -Infinity,
        chosen
      const reach = Math.min(1150, 0.72 * p.radius + radius)
      const approaches = nearby(p.x, p.z, reach + radius)
      // Prefer a high lookout for the citadel and a flatter site for the
      // extraction yard. Reserve the entire footprint before planting lots.
      for (let j = 0; j < 12; j++) {
        const a = p.angle + (j * tau) / 12
        const c = Math.cos(a),
          s = Math.sin(a)
        const x = p.x + c * reach,
          z = p.z + s * reach
        if (
          approaches.some((l) => separation(l, x, z) < radius ** 2) ||
          works.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < (radius + b.radius) ** 2) ||
          fields.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < (b.halfLength + 1850) ** 2)
        )
          continue
        let min = Infinity,
          max = -Infinity
        for (const du of [-1, 0, 1])
          for (const dv of [-1, 0, 1]) {
            const q = sample(x + du * radius * 0.7, z + dv * radius * 0.7)
            min = Math.min(min, q.h - q.water)
            max = Math.max(max, q.h - q.water)
          }
        const grade = max - min
        const score = mine ? -grade : min - grade
        if (min > 5 && grade < radius * 0.18 && score > best) {
          best = score
          chosen = { x, z, c, s }
        }
      }
      if (!chosen) continue
      const { x, z, c, s } = chosen
      const build = site(x, z, c, s, radius, mine)
      drives.push({ city: p, from: { x: x - c * radius * 0.72, z: z - s * radius * 0.72 } })
      if (mine) {
        for (let j = -2; j <= 2; j++) build(-125, j * 25, 11, 10, 10 + Math.abs(j), 3.7)
        for (const v of [-24, 24]) build(-101, v, 4, 4, 36, 4.8)
      } else {
        for (const part of fort) build(...part)
      }
    }
  }
  // Reserve the works first. Fit every town in the chart against the
  // same surveys before replacing regional approaches with street entries.
  const local = places.filter((p) => Math.hypot(p.x, p.z) < range)
  const plans = new Map<number, ReturnType<typeof cityPlan>>()
  for (const p of local) {
    yield
    const reach = 1.5 * p.radius + 320
    const sites = works.filter((b) => Math.hypot(b.x - p.x, b.z - p.z) < reach + b.radius)
    const strips = fields.filter((a) => Math.hypot(a.x - p.x, a.z - p.z) < reach + a.halfLength + 1900)
    const adjacent = places.filter((b) => Math.hypot(b.x - p.x, b.z - p.z) < reach + b.extent)
    function blocked(x: number, z: number) {
      return (
        nearest(adjacent, x, z).plot !== p ||
        strips.some((a) => reserved(a, x, z)) ||
        sites.some((b) => occupies(b, x, z))
      )
    }
    const result = yield* planCity(p, sample, blocked, (x, z) => {
      let d = Infinity
      for (const l of nearby(x, z, 190)) d = Math.min(d, separation(l, x, z))
      return Math.sqrt(d)
    })
    plans.set(p.town.cell, result)
  }
  const entrances = new Map([...plans].map(([cell, plan]) => [cell, plan.junctions]))
  const { paths, verges, railEnds } = yield* finish(entrances)
  for (const [a, b] of terminals) line(a, b)
  for (const { from, city } of drives) {
    yield
    yield* access(from, city, entrances.get(city.town.cell) ?? [])
  }
  for (const result of plans.values()) {
    yield
    for (const { a, b, avenue, bridge } of result.streets)
      line(a, b, false, false, a.h, b.h, avenue ? 'avenue' : 'local', bridge ? { a, b } : undefined)
  }
  // Meet the approach road behind the buffers. Build outwards from
  // the actual end of the rail, stopping at bends and other streets.
  for (const { gate, stop, next, side } of railEnds) {
    yield
    const run = Math.hypot(next.x - stop.x, next.z - stop.z)
    if (run < 1) continue
    const c = (next.x - stop.x) / run, s = (next.z - stop.z) / run
    const at = (u: number, v: number) => ({
      x: stop.x + c * u - s * v * side,
      z: stop.z + s * u + c * v * side,
    })
    const open = (p: Point, radius: number) => {
      const q = sample(p.x, p.z)
      return (
        q.h > q.water + 1 &&
        !fields.some((a) => reserved(a, p.x, p.z, radius)) &&
        !works.some((b) => occupies(b, p.x, p.z)) &&
        !nearby(p.x, p.z, radius).length
      )
    }
    const yard = at(-9, 35)
    let drive = open(yard, 7)
    let apron = 0
    // A second road can cross the tip of the platform. Start the
    // loading face beyond it, still within reach of the stopped train.
    const inset = open(at(12, 7), 6) ? 0 : 48
    const entrance = at(0, 7)
    line(gate, entrance, false, false, NaN, NaN, 'walk')
    const stopBar = site(stop.x, stop.z, c, s, 5)
    stopBar(0, 0, 1, 2, 1.6, 4.25)
    // Keep adjoining platform slabs level and stop before the hillside
    // would need a deep cutting or a high retaining wall.
    const first = at(inset + 12, 7)
    const level = sample(first.x, first.z).h
    for (let u = inset + 12; u + 12 <= Math.min(120, run); u += 24) {
      const p = at(u, 7), rear = at(u, 21)
      if (!open(p, 6) || Math.abs(sample(p.x, p.z).h - level) > 2.5) break
      if (inset && u === inset + 12) line(entrance, at(inset, 7), false, false, NaN, NaN, 'walk')
      const shed = open(rear, 15)
      drive &&= open(at(u, 35), 8)
      if (drive && shed) apron = u
      const build = site(p.x, p.z, c, s, 16, false, { level })
      build(0, 0, 12, 4, 1.3, 4.8)
      if (shed) {
        const lot = site(rear.x, rear.z, c, s, 17)
        if (u === inset + 12) lot(0, 0, 11, 7, 9, 1.2)
        else if (u === inset + 36) lot(0, 0, 10, 7, 10, 3.4)
        else for (const v of [-4, 4]) lot(0, v, 9, 3, 4, 4.25 + (u % 5) * 0.01)
      }
    }
    if (apron) {
      line(gate, yard, false, false, NaN, NaN, 'local')
      line(yard, at(apron, 35), false, false, NaN, NaN, 'local')
    }
  }
  for (const { fronts } of plans.values()) {
    yield
    for (const f of fronts) {
      if (f.access) line(promenade(f), f.access, false, false, f.water + 2.5, f.access.h, 'walk')
      // Keep public piers out of the bridge approaches.
      if (f.pier && nearby(f.x + f.s * 32, f.z - f.c * 32, 62).some((l) => l.street !== 'walk'))
        f.pier = false
    }
    for (const f of fronts) {
      for (const key of ['shop', 'terrace'] as const) {
        const q = f[key]
        if (
          q &&
          nearby(q.x, q.z, 20).some(
            (l) => separation(l, q.x, q.z) < (l.street === 'walk' ? 14 : l.street === 'local' ? 15 : 20) ** 2,
          )
        )
          f[key] = undefined
      }
    }
  }
  const sites = yield* infrastructure(atlas, local, fields, works, { nearby, line, paths, verges })
  works.push(...sites)
  for (const { start, end, key } of verges) {
    yield
    if (Math.hypot(start.x, start.z) > (mapRange ?? 52000)) continue
    const length = Math.hypot(end.x - start.x, end.z - start.z)
    const side = key & 2 ? 1 : -1
    const c = (side * (end.x - start.x)) / length,
      s = (side * (end.z - start.z)) / length
    const setback = 76 + ((key >> 2) & 255)
    const x = start.x - s * setback,
      z = start.z + c * setback
    const { plot: p, margin } = nearest(local, x, z)
    if (!p || margin < 120 || Math.hypot(p.x - x, p.z - z) < p.radius * 1.25 + 110) continue
    const q = sample(x, z)
    const u = (x - p.x) * p.c + (z - p.z) * p.s,
      v = (z - p.z) * p.c - (x - p.x) * p.s
    if (q.h < q.water + 4 || cultivation(p, u, v, q.wet, q.temp) < 0.42) continue
    if (
      fields.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < (b.halfLength + 1400) ** 2) ||
      works.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < (b.radius + 150) ** 2) ||
      nearby(x, z, 55).length
    )
      continue
    let clear = true
    for (const [a, b] of [
      [-35, -35],
      [35, 35],
      [-35, 35],
      [35, -35],
      [(s * setback) / 2, (-c * setback) / 2],
    ]) {
      const probe = sample(x + a, z + b)
      if (probe.h < probe.water + 2 || Math.abs(probe.h - q.h) > 5) clear = false
    }
    if (!clear) continue
    const build = site(x, z, c, s, farmRadius)
    line(start, { x, z }, false, true)
    const mirror = key & 1024 ? 1 : -1
    build(-19 * mirror, -13, 6, 9, 5 + (key >>> 30), (key >>> 16) / 65536)
    build(19 * mirror, 5, 9, 12 + ((key >> 11) & 3), 9, 0.92)
    if (key & 8192) build(-15 * mirror, 18, 11, 6, 6, 3.3)
    if (key & 16384) for (const a of [12, 22]) build(a * mirror, -22, 4, 4, 15, 3.85)
  }
  function occupies(b: (typeof works)[number], x: number, z: number) {
    const dx = x - b.x,
      dz = z - b.z
    if (!b.quay) return dx * dx + dz * dz < b.radius ** 2
    const u = dx * b.c + dz * b.s
    return u > -b.yard - 50 && u < 305 && Math.abs(dz * b.c - dx * b.s) < b.quay + 45
  }
  return {
    works,
    sites,
    places,
    plans,
    occupies,
    lines,
    nearby,
    paths,
    railEnds,
    channels,
  }
}

export function* districts(atlas: Atlas, fields: Airport[]) {
  const plan = yield* planDistricts(atlas, fields)
  // Four layers share one integer sampler: fields, roads, pad references and pads.
  const pixels = new Uint32Array(16 * N * N)
  return {
    ...plan,
    chart: { frame: atlas.frame, plan },
    // Keep nearest street coordinates separate from the filtered land cover.
    // The local axes can change abruptly between neighboring villages.
    pixels,
    layout: new Float32Array(pixels.buffer, 0, 4 * N * N),
    pavement: pixels.subarray(4 * N * N, 8 * N * N),
    // The last layer stores three floats and a packed shape per foundation.
    // The index view spans both layers so a long list can use a spare record.
    padIndex: new Uint16Array(pixels.buffer, pixels.byteLength / 2),
    pads: new Float32Array(pixels.buffer, (pixels.byteLength * 3) / 4),
    shapes: pixels.subarray(12 * N * N),
    // Only the overhead viewer needs a copy of the ground polygons.
    drawSurface: undefined as ((points: Point[], material: number) => void) | undefined,
    details: new Array<Float32Array | undefined>((N / tile) ** 2),
    gardens: new Array<Float32Array | undefined>((N / tile) ** 2),
    blocks: new Array<Float32Array | undefined>((N / tile) ** 2),
  }
}

// Keep the cartographic footprints and the flight lots out of the same rights of way.
export function onPromenade(fronts: Front[], x: number, z: number) {
  return fronts.some(
    (f) =>
      (x - f.x) ** 2 + (z - f.z) ** 2 < (f.shop ? 56 : 42) ** 2 ||
      (f.terrace && (x - f.terrace.x) ** 2 + (z - f.terrace.z) ** 2 < 28 ** 2),
  )
}

export function onStreet(streets: Line[], x: number, z: number, a: number, b: number, c: number, s: number) {
  return streets.some((l) => {
    const length = Math.hypot(l.dx, l.dz)
    const edge = (a * Math.abs(l.dz * c - l.dx * s) + b * Math.abs(l.dx * c + l.dz * s)) / length
    const setback = l.street === 'walk' ? 3 : l.street === 'local' ? 4 : l.street === 'avenue' ? 9 : 7
    return separation(l, x, z) < (edge + setback) ** 2
  })
}

// The close posts and distant lights share the same side of each surveyed road.
export function streetLamps(
  l: Line,
  length: number,
  place: (x: number, z: number, h: number, kind: number) => void,
) {
  if (l.track || l.rail || l.bridge || l.street === 'walk') return
  const avenue = l.street === 'avenue'
  const count = Math.round(length / (avenue ? 39 : l.street ? 65 : 85))
  const offset = (avenue ? 8.5 : l.street ? 3.8 : 5) / length
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count
    place(
      l.x + l.dx * t - l.dz * offset,
      l.z + l.dz * t + l.dx * offset,
      avenue ? 9 : 6,
      avenue ? 2 : l.street ? 1 : 0,
    )
  }
}

// Eight floats per instance describe both the mesh and the collision box.
export { stride }

export function* develop(w: World, page: Page, airport: Airport | undefined, width: number, halo: number) {
  const city = w.districts
  if (!city) return
  const span = tile * cell,
    west = page.x * span,
    north = page.z * span
  const midX = west + span / 2,
    midZ = north + span / 2
  const plots = city.places.filter(
    (p) => Math.max(Math.abs(p.x - midX), Math.abs(p.z - midZ)) < p.extent + span / 2 + 150,
  )
  const parcels: Block[] = []
  const fronts: Front[] = []
  for (const p of plots) {
    if (Math.hypot(p.x - midX, p.z - midZ) > p.radius * 1.35 + span * 0.71 + 240) continue
    const plan = city.plans.get(p.town.cell)
    if (!plan) continue
    for (const f of plan.fronts)
      if (Math.max(Math.abs(f.x - midX), Math.abs(f.z - midZ)) < span / 2 + 330) fronts.push(f)
    for (const b of plan.blocks)
      if (Math.max(Math.abs(b.x - midX), Math.abs(b.z - midZ)) < span / 2 + 180) parcels.push(b)
    yield
  }
  const roads = city.nearby(midX, midZ, span * 0.71 + 60)
  const {
    maps,
    erosion: { base, datum },
    seed,
    landUse,
  } = w
  const { layout, pavement, occupies, nearby } = city
  const gardens: number[] = []
  const details: number[] = []
  const houses: number[] = []
  const spans: number[] = []
  const works = city.works.filter(
    (p) => Math.max(Math.abs(p.x - midX), Math.abs(p.z - midZ)) < span / 2 + p.radius + 280,
  )
  const ports = works.filter((p) => p.quay)
  // Cover a segment's entire footprint in every tile it touches. Endpoints
  // are rounded in chart space, so both sides of a cell edge agree exactly.
  const roadDistance = new Float32Array(tile * tile).fill(Infinity)
  const gradeDistance = roadDistance.slice()
  const grade = new Float32Array(tile * tile)
  const street = new Uint8Array(tile * tile)
  const kinds = new Uint16Array(tile * tile)
  const scores = new Float32Array(4 * tile * tile)
  // Use the page halo so both sides of a page boundary sample the same joint.
  function profile(x: number, z: number) {
    // Routing predates reclamation. Do not build a bridge on the apron.
    for (const p of ports) {
      const dx = x - p.x, dz = z - p.z
      const u = dx * p.c + dz * p.s
      if (u >= -p.yard - 32 && u <= 8 && Math.abs(dz * p.c - dx * p.s) < p.quay)
        return { water: 0, wet: false, top: 3 }
    }
    const u = (x - west) / cell, v = (z - north) / cell
    const k = Math.floor(u) + halo + (Math.floor(v) + halo) * width
    const at = (data: Float32Array) =>
      mix(
        mix(data[k], data[k + 1], u - Math.floor(u)),
        mix(data[k + width], data[k + width + 1], u - Math.floor(u)),
        v - Math.floor(v),
      )
    const bed = at(base), water = at(datum)
    return { water, wet: bed <= water, top: mix(water + 2.5, bed, smooth(0, 1.5, bed - water)) }
  }
  const approach = new Float32Array(tile * tile)
  for (const l of roads) {
    const length = Math.hypot(l.dx, l.dz)
    if (l.suspension) {
      suspension(l, l.suspension, houses, spans, inside)
      continue
    }
    streetLamps(l, length, (x, z, h) => {
      if (inside(x, z)) details.push(x, z, 0.095, 0.095, 1, 0, h, lampPost)
    })
    const count = Math.ceil(length / 14)
    if (!l.track && l.street !== 'walk') {
      const dx = l.dx / count, dz = l.dz / count, run = length / count
      const half = l.rail ? 4 : l.street === 'avenue' ? 9 : l.street ? 4 : 5.5
      const { bridge } = l
      const wet = (i: number) => profile(l.x + (i + 0.5) * dx, l.z + (i + 0.5) * dz).wet
      // Index the whole crossing relative to this pavement segment. The
      // 384 m halo covers both ends even at the 345 m city span limit.
      let first = 0, last = count - 1
      if (bridge) {
        first += 1 - Math.round(Math.hypot(l.x - bridge.a.x, l.z - bridge.a.z) / run)
        last += Math.round(Math.hypot(l.x + l.dx - bridge.b.x, l.z + l.dz - bridge.b.z) / run) - 1
        const mid = (first + last) / 2
        while (first < mid - 1 && !wet(first)) first++
        while (last > mid + 1 && !wet(last)) last--
      }
      function joint(i: number) {
        const { top, water } = profile(l.x + i * dx, l.z + i * dz)
        return bridge ? Math.max(water + 3.2, l.y + l.dy * (i / count)) : top
      }
      for (let i = 0; i < count; i++) {
        const x = l.x + (i + 0.5) * dx, z = l.z + (i + 0.5) * dz
        if (!inside(x, z)) continue
        // Planned bridges extend to both junctions, even over shoals and
        // reclaimed banks. Elsewhere carry the deck one panel onto land.
        if (!bridge && !wet(i) && !wet(i - 1) && !wet(i + 1)) continue
        const start = joint(i), end = joint(i + 1)
        // Store the signed incline in the style fraction, keeping the eight-float lot layout.
        const angle = Math.atan2(end - start, run)
        houses.push(
          x,
          z,
          run / 2 + 0.45,
          half,
          l.dx / length,
          l.dz / length,
          (start + end) / 2,
          (l.rail ? 10.5 : 9.5) + angle / Math.PI,
        )
        if (l.street === 'local' || (!bridge && !wet(i))) continue
        const c = l.dx / length, s = l.dz / length, top = (start + end) / 2
        const left = bridge ? i > first : wet(i - 1)
        const right = bridge ? i < last : wet(i + 1)
        // Outside a planned span require three consecutive wet panels,
        // including the case where this is the middle one.
        if (bridge) {
          if (i < first || i > last) continue
        } else if (!(left && right) && !(left && wet(i - 2)) && !(right && wet(i + 2))) continue
        // Seat piers beneath the lower nodes of the truss, leaving the
        // centre of each bay clear below the deck.
        if (!left || !right || (i - first) % 5 === 3) {
          const shift = right ? -0.5 : 0.5
          spans.push(x + shift * dx, z + shift * dz, 1.8, half - 1, c, s, (right ? start : end) - 1.25, 12.5)
        }
        const rise = l.rail ? 7 : 9
        spans.push(x, z, 0.38, half, c, s, top + rise, 11.5)
        for (const side of [-1, 1]) {
          const u = x - s * (half - 0.4) * side, v = z + c * (half - 0.4) * side
          function beam(shift: number, along: number, h: number, slope: number) {
            const style = 11.5 + Math.atan(slope) / Math.PI
            spans.push(u + c * shift, v + s * shift, along + 0.25, 0.38, c, s, h, style)
          }
          const slope = (end - start) / run
          // End the upper chord at the last diagonal on each bank.
          const centre = (Number(right) - Number(left)) * run / 4
          beam(centre, run / 2 - Math.abs(centre), top + rise + slope * centre, slope)
          for (const sign of [-1, 1]) {
            const shift = (sign * run) / 4
            beam(shift, run / 4, top + rise / 2 + slope * shift, slope - (sign * 2 * rise) / run)
          }
        }
      }
    }
    const x0 = Math.max(0, Math.ceil((Math.min(l.x, l.x + l.dx) - west - 54) / cell))
    const z0 = Math.max(0, Math.ceil((Math.min(l.z, l.z + l.dz) - north - 54) / cell))
    const x1 = Math.min(tile - 1, Math.floor((Math.max(l.x, l.x + l.dx) - west + 54) / cell))
    const z1 = Math.min(tile - 1, Math.floor((Math.max(l.z, l.z + l.dz) - north + 54) / cell))
    for (let j = z0; j <= z1; j++)
      for (let i = x0; i <= x1; i++) {
        const x = west + i * cell,
          z = north + j * cell,
          n = j * tile + i
        // Fill only the last shoreline cell at each landing, leaving the
        // channel under the main span at its original depth.
        if (l.bridge) {
          const { a, b } = l.bridge
          const bank = Math.min(Math.hypot(x - a.x, z - a.z), Math.hypot(x - b.x, z - b.z))
          approach[n] = Math.max(approach[n], 1 - smooth(17, 35, bank))
        }
        const d = separation(l, x, z)
        roadDistance[n] = Math.min(roadDistance[n], d)
        if (d < gradeDistance[n] && Number.isFinite(l.y)) {
          gradeDistance[n] = d
          street[n] = Number(!!l.street)
          const t = clamp(((x - l.x) * l.dx + (z - l.z) * l.dz) / (l.dx * l.dx + l.dz * l.dz))
          grade[n] = l.y + t * l.dy
        }
        if (d > 26 ** 2) continue
        const k = ((page.x * tile + i) & (N - 1)) + ((page.z * tile + j) & (N - 1)) * N
        let slot = kinds[n] < 1 ? 0 : kinds[n] < 8 ? 1 : kinds[n] < 64 ? 2 : 3
        // At a crowded junction retain the four closest approaches.
        if (kinds[n] >= 512) {
          for (let r = 0; r < 3; r++) if (scores[4 * n + r] > scores[4 * n + slot]) slot = r
          if (d >= scores[4 * n + slot]) continue
          kinds[n] &= ~(7 << (slot * 3))
        }
        scores[4 * n + slot] = d
        kinds[n] |=
          (l.rail
            ? 2
            : l.track
              ? 3
              : l.street === 'walk'
                ? 6
                : l.street === 'avenue'
                  ? 5
                  : l.street
                    ? 4
                    : 1) <<
          (slot * 3)
        pavement[4 * k + slot] =
          (Math.round(l.x) - x + 128) |
          ((Math.round(l.z) - z + 128) << 8) |
          ((Math.round(l.x + l.dx) - x + 128) << 16) |
          ((Math.round(l.z + l.dz) - z + 128) << 24)
      }
  }
  const { pad, surface } = foundations(city, page, base, datum, width, halo)
  function inside(x: number, z: number) {
    return x >= west && z >= north && x < west + span && z < north + span
  }
  // Sample the owning cell, even at the edge of a freshly loaded page.
  // A few irrigated trees survive drought. All need a growing season.
  function plant(x: number, z: number, height: number, key: number) {
    const k = 4 * ((Math.floor(x / cell) & (N - 1)) + (Math.floor(z / cell) & (N - 1)) * N)
    const temp = w.climate[k] / 255
    const water = smooth(0.2, 0.52, w.climate[k + 1] / 255) * (1 - w.climate[k + 2] / 255)
    const growth = smooth(0.17, 0.34, temp) * (0.12 + 0.88 * water)
    if ((key & 65535) / 65536 >= growth) return
    const trait = (key >>> 16) / 65536
    const broad = temp + 0.22 * (trait - 0.5) > 0.46
    gardens.push(x, z, height * (0.65 + 0.35 * growth), Number(broad) + trait)
  }
  function dryLot(x: number, z: number) {
    const k = halo + Math.floor((x - west) / cell) + (halo + Math.floor((z - north) / cell)) * width
    return [k, k + 1, k + width, k + width + 1].every(
      (i) => base[i] > datum[i] + 1 && Math.abs(base[i] - base[k]) < 9,
    )
  }
  function occupied(x: number, z: number) {
    return reserved(airport, x, z) || works.some((site) => occupies(site, x, z)) || onPromenade(fronts, x, z)
  }
  // Decks stay first so freight can stop searching at the first building.
  houses.push(...spans)
  for (const p of works) {
    if (p.quay) {
      // Overlap the wall with a level footing. A 24 m terrain cell can
      // straddle both the paved apron and the dredged basin on a diagonal.
      for (let v = 10 - p.quay; v < p.quay; v += 20)
        pad(p.x - p.s * v, p.z + p.c * v, 18, 10, p.c, p.s, 5, 3)
      for (let v = 12 - p.quay; v < p.quay; v += 12) {
        const x = p.x - (p.yard + 40) * p.c - v * p.s,
          z = p.z - (p.yard + 40) * p.s + v * p.c
        if (inside(x, z) && dryLot(x, z) && !nearby(x, z, 12).length && !reserved(airport, x, z))
          plant(x, z, 9 + (v & 4), hash(v, p.quay, seed))
      }
    }
    // Fort walls share corners. Keep the whole enclosure on one terrace.
    const fixed = p.quay
      ? 3
      : p.radius === 76
        ? base[halo + Math.round((p.x - west) / cell) + (halo + Math.round((p.z - north) / cell)) * width]
        : undefined
    if (p.radius === 76) {
      const { x, z, c, s } = p
      const approach = corners({ x: x - 30 * c, z: z - 30 * s, a: 28, d: 5, c, s })
      surface(approach, path)
      if (inside(x, z)) city.drawSurface?.(approach, path)
      for (const [u, v, a, b, h, style] of battlements) {
        const x = p.x + p.c * u - p.s * v, z = p.z + p.s * u + p.c * v
        if (inside(x, z)) details.push(x, z, a, b, p.c, p.s, h, style)
      }
    }
    for (let k = 0; k < p.lots.length; k += stride) {
      const l = p.lots
      if (l[k + 7] < 5) pad(l[k], l[k + 1], l[k + 2], l[k + 3], l[k + 4], l[k + 5], l[k + 7], p.level ?? fixed)
      if (inside(l[k], l[k + 1])) houses.push(...l.slice(k, k + stride))
    }
  }
  // The promenade follows the terrain. Use the same joints for both
  // adjoining panels, even when they are rasterised on different pages.
  const bank = new Float32Array(tile * tile).fill(Infinity)
  for (const [i, f] of fronts.entries()) {
    if (i % 32 === 0) yield
    const { x, z, c, s, water, half } = f
    const n = f.roll
    const rear = f.terrace && dryLot(f.terrace.x, f.terrace.z) ? f.terrace : undefined
    const pave = (points: Point[]) => {
      surface(points, path)
      if (inside(x, z)) city.drawSurface?.(points, path)
    }
    pave(f.walk)
    if (rear) pave(corners({ x: x - s * 34, z: z + c * 34, a: 2, d: 15, c, s }))
    // Alternate café tables and tree wells on the landward edge of the walk.
    for (const u of [-half / 2, half / 2]) {
      const X = x + c * u - s * 18,
        Z = z + s * u + c * 18
      if (
        !inside(X, Z) ||
        nearby(X, Z, 9).length ||
        reserved(airport, X, Z) ||
        works.some((b) => occupies(b, X, Z))
      )
        continue
      if (f.shop && f.shop.style > 4 && u >= 0) {
        details.push(X, Z, 1.8, 1.8, c, s, 2.7, parasol + (n % 4) / 4, X, Z, 0.16, 0.16, c, s, 2.7, counter)
      } else {
        plant(X, Z, 7 + (n & 3), hash(u, n, seed))
        details.push(X, Z, 1.9, 1.9, c, s, 0.62, planter)
        details.push(X - s * 2.7, Z + c * 2.7, 1.5, 0.4, c, s, 0.75, bench)
      }
    }
    if (rear) {
      const { x: X, z: Z } = rear
      pad(X, Z, 8, 7, c, s, 1)
      if (inside(X, Z)) houses.push(X, Z, 8, 7, c, s, 10 + (n % 11), 1 + (n % 64) / 100)
    }
    function deck(u: number, v: number, a: number, d: number, style: number) {
      const X = x + c * u - s * v,
        Z = z + s * u + c * v
      if (inside(X, Z)) houses.push(X, Z, a, d, c, s, water + 2.65, style)
    }
    if (f.pier) {
      deck(0, 6, 4, 10.05, 12)
      for (const v of [-14, -34, -54]) deck(0, v, 4, 10.05, 12)
      for (const u of [-12, 12]) for (const v of [-30, -60]) deck(u, v, 8.05, 2.4, 12)
    }
    if (f.shop) {
      const q = f.shop
      const index = Math.round((q.x - west) / cell) + halo + (Math.round((q.z - north) / cell) + halo) * width
      if (base[index] > datum[index]) {
        pad(q.x, q.z, 8, 7, c, s, q.style, Math.max(water + 2.5, datum[index] + 1.5))
        if (inside(q.x, q.z)) houses.push(q.x, q.z, 8, 7, c, s, q.height, q.style)
      }
    }
    const col = Math.round((x - west) / cell),
      row = Math.round((z - north) / cell)
    for (let j = Math.max(0, row - 3); j <= Math.min(tile - 1, row + 3); j++)
      for (let i = Math.max(0, col - 3); i <= Math.min(tile - 1, col + 3); i++) {
        const dx = west + i * cell - x, dz = north + j * cell - z
        const u = clamp(dx * c + dz * s, -half, half)
        const d = Math.hypot(dx - c * u, dz - s * u)
        const n = i + j * tile
        if (d < 54 && d < bank[n]) bank[n] = d
      }
  }
  for (const [index, block] of parcels.entries()) {
    if (index % 8 === 0) yield
    const p = nearest(plots, block.x, block.z).plot
    if (!p) continue
    const streets = city.nearby(block.x, block.z, 160)
    const homes: Home[] = []
    lots(block, p.town.population, (x, z, a, b, c, s, h, style) => {
      if (x < west - 300 || x >= west + span + 300 || z < north - 300 || z >= north + span + 300) return
      if (occupied(x, z) || nearest(plots, x, z).plot !== p) return
      if (onStreet(streets, x, z, a, b, c, s)) return
      const col = Math.floor((x - west) / cell),
        row = Math.floor((z - north) / cell)
      const at = col + halo + (row + halo) * width

      let min = Infinity,
        max = -Infinity
      for (let v = -1; v <= 2; v++)
        for (let u = -1; u <= 2; u++) {
          const index = at + u + v * width
          min = Math.min(min, base[index])
          max = Math.max(max, base[index])
          const inner = u >= 0 && u <= 1 && v >= 0 && v <= 1
          if (base[index] < datum[index] + (inner && block.zone !== 'Waterfront' ? 2.4 : 1)) return
        }
      if (max - min > 17) return
      homes.push({ x, z, a, d: b, c, s, style })
      if (inside(x, z)) {
        houses.push(x, z, a, b, c, s, h, style)
        if (style < 1.68 && Math.floor(style * 65536) & 1) {
          const turn = style % 1 < 0.37
          const [ridgeX, ridgeZ] = roofProfile(a, b, h, style)
          const u = ridgeX * 0.58, v = ridgeZ * 0.58
          details.push(
            x + c * u - s * v,
            z + s * u + c * v,
            0.56,
            0.64,
            c,
            s,
            h + (turn ? b : a) * (style < 1 ? 0.46 : 0.33) + 1.2,
            chimney,
          )
        }
      }
      const k = ((page.x * tile) & (N - 1)) + ((page.z * tile) & (N - 1)) * N
      for (let v = -1; v <= 1; v++)
        for (let u = -1; u <= 1; u++) {
          if (col + u >= 0 && col + u < tile && row + v >= 0 && row + v < tile)
            maps.suitability[k + col + u + (row + v) * N] = 0
        }
    })
    function clear({ x, z, a, d, c, s }: Plot) {
      if (occupied(x, z)) return false
      const k = halo + Math.floor((x - west) / cell) + (halo + Math.floor((z - north) / cell)) * width
      if (base[k] < datum[k] + 2.4) return false
      return !streets.some((l) => {
        const edge =
          (a * Math.abs(l.dz * c - l.dx * s) + d * Math.abs(l.dx * c + l.dz * s)) / Math.hypot(l.dx, l.dz)
        const setback = l.street === 'avenue' ? 9 : l.street ? 4 : 7
        return separation(l, x, z) < (edge + setback) ** 2
      })
    }
    landscape(
      block,
      homes,
      clear,
      (points, material) => {
        // Flight shades open lawns from the filtered land-use mask.
        if (material !== lawn && (material < garden || material > patio)) surface(points, material)
        if (inside(block.x, block.z)) city.drawSurface?.(points, material)
      },
      ({ x, z, a, d, c, s }, h, style) => {
        if (inside(x, z)) details.push(x, z, a, d, c, s, h, style)
      },
      ({ x, z }, key) => {
        if (inside(x, z)) {
          const height = 6 + ((key >> 4) & 3) + (block.zone === 'Park' ? 4 : 0)
          plant(x, z, height, hash(key, block.key, seed))
        }
      },
    )
    for (const { x, z, a, d, c, s, style, yard } of homes) pad(x, z, a, d, c, s, style, block, yard)
  }
  // The strip between the last street and the sea often tapers to a point.
  // Plant those slivers without extending a rectangular city block into water.
  function grove(x: number, z: number, c: number, s: number, n: number) {
    if (!inside(x, z) || reserved(airport, x, z) || nearby(x, z, 13).length) return
    if (!dryLot(x, z) || works.some((b) => occupies(b, x, z))) return
    if (
      fronts.some(
        (f) =>
          (f.shop && (f.shop.x - x) ** 2 + (f.shop.z - z) ** 2 < 16 ** 2) ||
          (f.terrace && (f.terrace.x - x) ** 2 + (f.terrace.z - z) ** 2 < 16 ** 2) ||
          (f.x - x) ** 2 + (f.z - z) ** 2 < 21 ** 2,
      )
    )
      return
    if (
      parcels.some((b) => Math.abs(x - b.x) < 130 && Math.abs(z - b.z) < 130 && contains(b, x, z)) &&
      !occupied(x, z)
    )
      return
    plant(x, z, 9 + (n & 7), n)
    if (n & 8) {
      details.push(x, z, 3.8, 2.4, c, s, 0.65, planter)
      details.push(x + s * 3.1, z - c * 3.1, 1.6, 0.4, c, s, 0.8, bench)
    }
  }
  for (const { x, z, c, s, half, roll } of fronts) {
    if (half < 4) continue
    for (let d = 29; d < 134; d += 14) {
      const n = hash(d, roll, seed)
      const u = ((n >> 4) & 15) - 7
      grove(x + c * u - s * d, z + s * u + c * d, c, s, n)
    }
  }
  for (const p of works)
    if (p.quay) {
      for (let v = -p.quay; v < p.quay; v += 13)
        for (let d = p.yard + 58; d < p.yard + 134; d += 16) {
          const n = hash(v, d, seed)
          const u = d + (n & 7)
          grove(p.x - p.c * u - p.s * v, p.z - p.s * u + p.c * v, -p.s, p.c, n)
        }
    }
  city.details[pageIndex(page.x, page.z)] = Float32Array.from(details)
  city.gardens[pageIndex(page.x, page.z)] = Float32Array.from(gardens)
  // Rasterise the same footprints on either side of a page boundary.
  const blocks = new Array<Block | undefined>(tile * tile)
  for (const b of parcels) {
    const col = Math.round((b.x - west) / cell),
      row = Math.round((b.z - north) / cell)
    for (let j = Math.max(0, row - 5); j <= Math.min(tile - 1, row + 5); j++)
      for (let i = Math.max(0, col - 5); i <= Math.min(tile - 1, col + 5); i++) {
        const x = west + i * cell,
          z = north + j * cell
        if (contains(b, x, z)) blocks[i + j * tile] = b
      }
  }
  for (let j = 0; j < tile; j++) {
    if (j % 16 === 0) yield
    const z = north + j * cell
    for (let i = 0; i < tile; i++) {
      const x = west + i * cell
      const k = ((page.x * tile + i) & (N - 1)) + ((page.z * tile + j) & (N - 1)) * N
      const t = k * 4
      landUse[t + 1] = landUse[t + 2] = landUse[t + 3] = 0
      layout[t] = layout[t + 1] = layout[t + 2] = 0
      // Bit 2 of each three-bit slot indicates a local street or avenue.
      // Negate these codes so rural samples still have two bytes for yards.
      const code = kinds[j * tile + i]
      layout[t + 3] =
        code & 0x924 ? -code : (code & 3) | ((code >> 1) & 12) | ((code >> 2) & 48) | ((code >> 3) & 192)
      if (roadDistance[j * tile + i] < 29 ** 2) maps.suitability[k] = 0
      const n = j * tile + i
      const untouched = w.h[k]
      const clearance = untouched - w.water[k]
      const protectedSite = reserved(airport, x, z)
      let developed = false, crop = 1, apron = false
      let roadBase = untouched
      for (const b of works) {
        const d2 = (b.x - x) ** 2 + (b.z - z) ** 2
        // Taper crops before the nearest-sampled site coordinates replace
        // the farm grid. The filtered land-use mask spans a 24 m cell.
        if (b.kind && d2 < (b.radius + 75) ** 2)
          crop = Math.min(crop, smooth(b.radius + 24, b.radius + 75, Math.sqrt(d2)))
        // A stand is seeded at the corner of its cell and may grow
        // anywhere inside it, including the opposite corner.
        if (b.kind && d2 < (b.radius + cell * Math.SQRT2) ** 2) maps.suitability[k] = 0
        if (d2 < (b.radius + (b.quay ? 112 : 16)) ** 2) {
          if (b.quay) {
            if (protectedSite || w.water[k] > 0) continue
            const u = (x - b.x) * b.c + (z - b.z) * b.s,
              v = (z - b.z) * b.c - (x - b.x) * b.s
            const side = Math.max(Math.abs(v) - b.quay, u - 255)
            const back = -u - b.yard - 32
            const weight = 1 - smooth(0, 1, Math.max(side / 55, back / 112))
            if (!weight) continue
            // Keep the entire port apron, including its feathered edge,
            // out of the public bank grading pass.
            bank[n] = Infinity
            // Place the height transition inside the concrete retaining wall.
            roadBase = mix(untouched, u < 24 ? 3 : Math.min(-8, untouched), weight)
            w.h[k] = roadBase
            w.climate[t + 3] *= 1 - weight
            w.hydrology[t + 1] *= 1 - weight
            const edge = Math.max(side, back)
            if (edge < cell * Math.SQRT2) maps.suitability[k] = 0
            // Include a half cell diagonal. Pack the yard dimensions with
            // local coordinates so the shader can clip to the surveyed edges.
            if (edge < cell * Math.SQRT1_2) {
              layout[t] = u + 2048 * (b.yard + 24)
              layout[t + 1] = v + 2048 * b.quay
              layout[t + 2] = Math.atan2(b.s, b.c) - 16
              apron = true
              developed = back <= 0
            }
            continue
          }
          maps.suitability[k] = 0
          // The high two bytes locate a farmyard relative to this sample.
          if (b.radius === farmRadius && layout[t + 3] >= 0)
            layout[t + 3] += ((Math.round(b.x) - x + 128) << 8) | ((Math.round(b.z) - z + 128) << 16)
          if (!b.kind && !b.mine) continue
          const u = (x - b.x) * b.c + (z - b.z) * b.s
          const v = (z - b.z) * b.c - (x - b.x) * b.s
          if (b.kind) {
            if (protectedSite) continue
            // Negative angle bands distinguish site materials from port pavement
            // and farm plots while retaining the rotation for ground markings.
            const base = b.base
            const edge = b.mine
              ? Math.sqrt(d2) - 253
              : Math.max(Math.abs(u) - (base?.u ?? 83), Math.abs(v) - (base?.v ?? 49))
            const weight = 1 - smooth(0, b.mine ? 58 : 34, edge)
            w.h[k] = mix(untouched, b.level, weight)
            w.climate[t + 3] *= 1 - weight
            if (weight > 0) {
              layout[t] = u
              layout[t + 1] = v
              layout[t + 2] = Math.atan2(b.s, b.c) - (base?.band ?? (b.mine ? 48 : 64))
              developed = true
            }
          }
          if (b.mine) {
            const dist = Math.hypot((u - (b.kind ? 35 : 0)) * 1.21, v) * (1 + 0.21 * noise(u, v, 82, seed))
            const pit = clamp(1 - dist / b.radius)
            landUse[t + 3] = 255 * pit
            const depth = b.kind ? Math.floor(smooth(0.26, 0.9, pit) * 6) / 6 : smooth(0.41, 0.95, pit)
            w.h[k] -= depth * clamp(w.h[k] - datum[(j + halo) * width + i + halo] - 3, 0, b.kind ? 78 : 45)
          }
        }
      }
      if (developed) continue
      // Cut a sloped face below the walk, fading back to the original
      // floodplain. Keep wet samples submerged through narrow channels
      // and confluences, and never move the river's water surface.
      const distance = bank[n]
      if (distance < 54 && !protectedSite) {
        const weight = 1 - smooth(23, 54, distance)
        const face = clearance > 0 ? Math.min(2.5, distance * 0.19) : -clamp(distance * 0.13, 0.35, 1.6)
        roadBase += weight * clamp(face - clearance, -5, clearance > 0 ? 2.5 : 0.75)
        w.h[k] = roadBase
        w.hydrology[t + 1] *= 1 - weight
        w.climate[t + 3] *= 1 - weight
        maps.suitability[k] = 0
        if (clearance > 0) landUse[t + 2] = 255 * weight
      }
      const dry = protectedSite ? 0 : smooth(0.5, 3, clearance)
      const shoulder = Math.max(
        dry * (1 - smooth(street[n] ? 7 : 21, street[n] ? 25 : 54, Math.sqrt(gradeDistance[n]))),
        protectedSite ? 0 : approach[n],
      )
      if (shoulder > 0) {
        w.h[k] = mix(roadBase, Math.max(w.water[k] + 1.5, grade[n]), shoulder)
        w.climate[t + 3] *= 1 - shoulder
        maps.suitability[k] = 0
      }
      if (apron) continue
      const { plot: p, margin } = nearest(plots, x, z)
      if (!p) continue
      const dx = x - p.x,
        dz = z - p.z
      const u = dx * p.c + dz * p.s,
        v = dz * p.c - dx * p.s
      layout[t] = u
      layout[t + 1] = v
      // The local angle lies between -pi and 3pi. Store the field pattern
      // alongside it so adjacent streets and fields can blend on one sample.
      layout[t + 2] = p.angle + 16 * (p.phase & 1023)
      if (!w.dryFooting[k] || distance < 54) continue
      const idx = (j + halo) * width + i + halo
      const slope =
        Math.hypot(base[idx + 1] - base[idx - 1], base[idx + width] - base[idx - width]) / (2 * cell)
      if (slope > 0.27) continue
      const block = blocks[n]
      // Separate open and paved blocks even after individual paths fade.
      const urban = !block || protectedSite ? 0 : block.zone === 'Park' ? 0.35 : block.zone === 'Houses' ? 0.6 : 1
      if (block && urban > 0 && dry && shoulder < 1 && !landUse[t + 3]) {
        const weight = dry * (1 - shoulder)
        const pad = block.level
        w.h[k] += weight * clamp(pad - untouched, -Math.min(8, clearance - 1.5), 8)
        w.climate[t + 3] *= 1 - weight
      }
      const farm =
        cultivation(p, u, v, w.climate[t + 1] / 255, w.climate[t] / 255) *
        (1 - smooth(0.045, 0.15, slope)) *
        smooth(20, 92, margin)
      landUse[t + 1] = 255 * (block ? 0 : farm * crop)
      landUse[t + 2] = 255 * urban
      if (urban > 0.2 || farm > 0.38) maps.suitability[k] = 0
    }
  }

  city.blocks[pageIndex(page.x, page.z)] = Float32Array.from(houses)
}

// Match the inclined top face in houseVert. The local distance is signed.
export function deckTop(height: number, style: number, along: number) {
  return height + along * Math.tan((style % 1 - 0.5) * Math.PI)
}

// Freight follows the same short deck sections as the collision probes.
export function deckHeight(w: World, x: number, z: number) {
  // At shared landings the upper deck covers any lower approach.
  let highest = -Infinity
  const side = tile * cell
  for (let j = Math.floor((z - 13) / side); j <= Math.floor((z + 13) / side); j++)
    for (let i = Math.floor((x - 13) / side); i <= Math.floor((x + 13) / side); i++) {
      const b = w.districts?.blocks[pageIndex(i, j)]
      if (!b) continue
      for (let n = 0; n < b.length && b[n + 7] >= 9 && b[n + 7] < 11; n += stride) {
        const dx = x - b[n],
          dz = z - b[n + 1],
          c = b[n + 4],
          s = b[n + 5]
        const along = dx * c + dz * s
        if (Math.abs(along) <= b[n + 2] && Math.abs(dz * c - dx * s) <= b[n + 3])
          highest = Math.max(highest, deckTop(b[n + 6], b[n + 7], along))
      }
    }
  if (highest > -Infinity) return highest
}

// Test only the pages whose lots can contain this point, even when the
// aircraft has crossed the rolling cache's edge.
export function hitsHouse(w: World, x: number, z: number, y: number) {
  const city = w.districts
  if (!city) return false
  const side = tile * cell
  for (let j = Math.floor((z - 18) / side); j <= Math.floor((z + 18) / side); j++)
    for (let i = Math.floor((x - 18) / side); i <= Math.floor((x + 18) / side); i++) {
      const blocks = city.blocks[pageIndex(i, j)]
      if (!blocks) continue
      for (let n = 0; n < blocks.length; n += stride) {
        const dx = x - blocks[n],
          dz = z - blocks[n + 1]
        if (Math.abs(dx) > 18 || Math.abs(dz) > 18) continue
        const c = blocks[n + 4],
          s = blocks[n + 5]
        const along = dx * c + dz * s
        const u = Math.abs(along), v = Math.abs(dz * c - dx * s)
        if (u > blocks[n + 2] || v > blocks[n + 3]) continue
        const style = blocks[n + 7]
        if (style >= 9) {
          const beam = style > 11 && style < 12
          const top = style < 11 || beam ? deckTop(blocks[n + 6], style, along) : blocks[n + 6]
          const depth = style === 12.5 ? 100 : style > 12.5 && style < 13 ? (style - 12.5) * 1024 : beam ? 0.85 : 1.4
          if (y >= top - depth && y <= top) return true
          continue
        }
        const top = style < 4.24
          ? roofHeight(blocks[n + 2], blocks[n + 3], blocks[n + 6], style, along, v)
          : blocks[n + 6]
        const level = blocks[n + 7] >= 5 ? 0 : ground(w, blocks[n], blocks[n + 1])
        if (blocks[n + 7] >= 8 && y < 30) continue
        if (y <= level + top) return true
      }
    }
  return false
}

// The tree shadow map covers 6 metres per texel. Keep each page's writes
// local to avoid leaving stale shadows when that slot is reused.
export function castShadows(w: World, page: Page) {
  const blocks = w.districts?.blocks[pageIndex(page.x, page.z)]
  if (!blocks) return
  const n = 4 * N,
    step = cell / 4
  const west = page.x * tile * cell,
    north = page.z * tile * cell
  for (let k = 0; k < blocks.length; k += stride) {
    if (blocks[k + 7] === 5 || blocks[k + 7] >= 9) continue
    const x = blocks[k] - west,
      z = blocks[k + 1] - north
    const a = blocks[k + 2],
      b = blocks[k + 3],
      c = blocks[k + 4],
      s = blocks[k + 5]
    for (let i = -a; i <= a; i += step) {
      for (let j = -b; j <= b; j += step) {
        const u = x + i * c - j * s,
          v = z + i * s + j * c
        if (u < 0 || u >= tile * cell || v < 0 || v >= tile * cell) continue
        w.shade[(Math.floor((west + u) / step) & (n - 1)) + (Math.floor((north + v) / step) & (n - 1)) * n] =
          255
      }
    }
  }
}
