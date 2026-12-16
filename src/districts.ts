import { fieldMargin, localPoint, type Airport } from './airports.ts'
import { convergence, project, type Atlas } from './chart.ts'
import { planetSample } from './planetTerrain.ts'
import { civilisation } from './civilisation.ts'
import { clamp, hash, noise, smooth, tau } from './noise.ts'
import { cell, ground, N, pageIndex, tile, type Page, type World } from './terrain.ts'

type Point = { x: number; z: number }
type Line = Point & { dx: number; dz: number; rail: boolean }

export function districts(atlas: Atlas, fields: Airport[]) {
  const { planet, frame } = atlas
  const { grid, seed } = planet
  const { towns, routes, fertility } = civilisation(planet)
  const point = (i: number) => project(frame, [grid.x[i], grid.y[i], grid.z[i]])
  const places = towns.map((t) => {
    const { x, z } = point(t.cell)
    const angle = (tau * hash(t.cell, 3, seed)) / 4294967296 - convergence(frame, x, z)
    const radius = Math.min(2900, 100 + 5.2 * Math.sqrt(t.population))
    const harvest = fertility[t.cell]
    return {
      x,
      z,
      angle,
      c: Math.cos(angle),
      s: Math.sin(angle),
      town: t,
      harvest,
      radius,
      extent: radius + 2900 * Math.sqrt(harvest),
    }
  })
  const lines: Line[] = []
  function line(a: Point, b: Point, rail = false) {
    const dx = b.x - a.x,
      dz = b.z - a.z
    if (dx * dx + dz * dz > 1) lines.push({ x: a.x, z: a.z, dx, dz, rail })
  }
  // Several routes may share a segment in opposite directions. Keep one
  // orientation so the service road stays on one side of the tracks.
  const segments = new Map<number, Line>()
  for (const route of routes) {
    if (route.sea) continue
    // Do not join routes across the far side of the azimuthal chart.
    const path = route.path.map(point)
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1],
        b = path[k]
      if (Math.hypot(a.x - b.x, a.z - b.z) >= 50000) continue
      const i = route.path[k - 1], j = route.path[k]
      const key = Math.min(i, j) * grid.x.length + Math.max(i, j)
      const shared = segments.get(key)
      if (shared) shared.rail ||= !!route.rail
      else {
        const segment = { ...a, dx: b.x - a.x, dz: b.z - a.z, rail: !!route.rail }
        segments.set(key, segment)
        lines.push(segment)
      }
    }
  }
  for (const a of fields) {
    const city = places.find((p) => p.town.cell === a.town)
    if (!city || Math.hypot(city.x - a.x, city.z - a.z) > 50000) continue
    // Meet the terminal from its landside, skirting either runway end if needed.
    const { across, aft } = localPoint(a, city.x, city.z)
    const drive = (u: number, v: number) => ({
      x: a.x + a.cos * u - a.sin * v,
      z: a.z + a.sin * u + a.cos * v,
    })
    const gate = drive(245, 0)
    if (across < 110 || (a.parallel && across > a.parallel - 110)) {
      const v = (a.halfLength + 320) * (aft > 0 ? 1 : -1)
      const exit = drive(245, v)
      const corner = drive(across < 110 ? -220 : (a.parallel ?? 0) + 220, v)
      line(gate, exit)
      line(exit, corner)
      line(corner, city)
    } else line(gate, city)
  }
  // Follow each port's adjacent sea cells down to the actual high-resolution
  // shoreline. Offset the wharf to leave the centre of the shipping lane open.
  const works: (Point & { c: number; s: number; radius: number; mine: boolean; lots: number[] })[] = []
  const sample = (x: number, z: number) => planetSample(atlas, x, z)
  function site(x: number, z: number, c: number, s: number, radius: number, mine = false) {
    const lots: number[] = []
    works.push({ x, z, c, s, radius, mine, lots })
    return (u: number, v: number, a: number, b: number, h: number, style: number) =>
      lots.push(x + c * u - s * v, z + s * u + c * v, a, b, c, s, h, style)
  }
  for (const p of places) {
    const { town } = p
    if (Math.hypot(p.x, p.z) > 64000) continue
    if (town.port) {
      coast: for (let k = 0; k < 4; k++) {
        const neighbor = grid.neighbors[8 * town.cell + k]
        if (!planet.ocean[neighbor]) continue
        const seaward = point(neighbor)
        const d = Math.hypot(seaward.x - p.x, seaward.z - p.z)
        const c = (seaward.x - p.x) / d,
          s = (seaward.z - p.z) / d
        for (const side of [-110, 110]) {
          const startX = p.x - side * s,
            startZ = p.z + side * c
          for (let u = 0; u < d + 130; u += 24) {
            const x = startX + c * u,
              z = startZ + s * u
            const shore = sample(x, z)
            if (shore.h > 0 || shore.water > 0) continue
            if (u === 0 || sample(x + c * 140, z + s * 140).h > -3) break
            if (fields.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < (b.halfLength + 1400) ** 2)) break
            const berth = site(x, z, c, s, 200)
            line(p, { x, z })
            const big = town.traffic > 120
            for (let j = -1; j < (big ? 10 : 5); j++) {
              berth(20 * j, 0, 10.06, 10, 3, 5)
              if (big) {
                berth(20 * j, 20, 10.06, 10, 3, 5)
                for (let r = 0; r < 3; r++)
                  berth(
                    20 * j + 3,
                    13 + 6 * r,
                    6,
                    2,
                    6 + ((j + r + 1) % 3) * 3,
                    6 + ((j + 2 * r + 1) % 5) / 5,
                  )
              }
            }
            if (big)
              for (const q of [50, 122]) {
                for (const v of [-6, 6]) berth(q, v, 2, 2, 30, 7)
                berth(q, -5, 2.5, 14, 33, 8)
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
      const nearby = lines.filter((l) => separation(l, p.x, p.z) < (reach + radius) ** 2)
      // Prefer a high lookout for the citadel and a flatter site for the
      // extraction yard. Reserve the entire footprint before planting lots.
      for (let j = 0; j < 12; j++) {
        const a = p.angle + (j * tau) / 12
        const c = Math.cos(a),
          s = Math.sin(a)
        const x = p.x + c * reach,
          z = p.z + s * reach
        if (
          nearby.some((l) => separation(l, x, z) < radius ** 2) ||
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
      line(p, { x: x - c * radius * 0.72, z: z - s * radius * 0.72 })
      if (mine) {
        for (let j = -2; j <= 2; j++) build(-125, j * 25, 11, 10, 10 + Math.abs(j), 3.7)
        for (const v of [-24, 24]) build(-101, v, 4, 4, 36, 4.8)
      } else {
        for (const side of [-1, 1]) {
          for (let j = -1; j <= 1; j++) {
            build(20 * j, 42 * side, 10, 3, 9, 4)
            if (side > 0 || j !== 0) build(42 * side, 20 * j, 3, 10, 9, 4)
          }
          for (const v of [-42, 42]) build(42 * side, v, 12, 12, 18, 4.1)
        }
        build(9, 0, 10, 11, 24, 4.2)
      }
    }
  }
  // Shared links keep their tracks when the road network branches.
  lines.sort((a, b) => Number(a.rail) - Number(b.rail))
  return {
    works,
    places,
    lines,
    // Keep nearest street coordinates separate from the filtered land cover.
    // The local axes can change abruptly between neighboring villages.
    layout: new Float32Array(4 * N * N),
    blocks: new Array<Float32Array | undefined>((N / tile) ** 2),
  }
}

function separation(l: Line, x: number, z: number) {
  const u = x - l.x,
    v = z - l.z
  const t = clamp((l.dx * u + l.dz * v) / (l.dx ** 2 + l.dz ** 2))
  return (l.dx * t - u) ** 2 + (l.dz * t - v) ** 2
}

// Houses share a 96 m street grid with the ground shader. The eight values
// per instance also describe the oriented box for the contact probes.
export const stride = 8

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
  const roads = city.lines.filter((l) => separation(l, midX, midZ) < (span * 0.71 + 60) ** 2)
  const {
    maps,
    erosion: { base, datum },
    seed,
    landUse,
  } = w
  const { layout } = city
  const houses: number[] = []
  const works = city.works.filter(
    (p) => Math.max(Math.abs(p.x - midX), Math.abs(p.z - midZ)) < span / 2 + p.radius + 32,
  )
  for (const p of works)
    for (let k = 0; k < p.lots.length; k += stride) {
      const x = p.lots[k] - west,
        z = p.lots[k + 1] - north
      if (x >= 0 && z >= 0 && x < span && z < span) houses.push(...p.lots.slice(k, k + stride))
    }
  function reserved(x: number, z: number) {
    if (!airport) return false
    const { across, aft } = localPoint(airport, x, z)
    return (
      fieldMargin(airport, across, aft) < 46 ||
      (across > -205 && across < (airport.parallel ?? 0) + 205 && Math.abs(aft) < airport.halfLength + 1900)
    )
  }
  // Weighted distance gives a major town more room, without claiming
  // a nearby village's central streets.
  function nearest(x: number, z: number) {
    let best = Infinity,
      plot: (typeof plots)[number] | undefined
    for (const p of plots) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2
      if (d >= p.extent ** 2) continue
      const score = d / p.radius
      if (score < best) {
        best = score
        plot = p
      }
    }
    return plot
  }
  for (let j = 0; j < tile; j++) {
    if (j % 16 === 0) yield
    const z = north + j * cell
    for (let i = 0; i < tile; i++) {
      const x = west + i * cell
      const k = ((page.x * tile + i) & (N - 1)) + ((page.z * tile + j) & (N - 1)) * N
      const t = k * 4
      landUse[t + 1] = landUse[t + 2] = landUse[t + 3] = 0
      layout[t] = layout[t + 1] = layout[t + 2] = layout[t + 3] = 0
      let nearestRoad = 40 ** 2
      for (const l of roads) {
        const d = separation(l, x, z)
        if (d > nearestRoad) continue
        nearestRoad = d
        const norm = Math.hypot(l.dx, l.dz)
        const normal = Math.atan2(l.dx, -l.dz)
        const offset = ((z - l.z) * l.dx - (x - l.x) * l.dz) / norm
        // Pack a signed distance within 64 m and normal angle. The sign
        // identifies a rail corridor. Reconstruct the line at pixel scale.
        layout[t + 3] = (l.rail ? -1 : 1) * (128 * (1 + Math.round((normal + Math.PI) * 1024)) + 64 + offset)
      }
      if (nearestRoad < 29 ** 2) maps.suitability[k] = 0
      for (const b of works) {
        const d2 = (b.x - x) ** 2 + (b.z - z) ** 2
        if (d2 < (b.radius + 16) ** 2) {
          maps.suitability[k] = 0
          if (b.mine) {
            const u = (x - b.x) * b.c + (z - b.z) * b.s
            const v = (z - b.z) * b.c - (x - b.x) * b.s
            const dist = Math.hypot(u * 1.21, v) * (1 + 0.21 * noise(u, v, 82, seed))
            const pit = clamp(1 - dist / b.radius)
            landUse[t + 3] = 255 * pit
            w.h[k] -=
              smooth(0.41, 0.95, pit) * clamp(w.h[k] - datum[(j + halo) * width + i + halo] - 3, 0, 45)
          }
        }
      }
      const p = nearest(x, z)
      if (!p) continue
      const dx = x - p.x,
        dz = z - p.z
      const u = dx * p.c + dz * p.s,
        v = dz * p.c - dx * p.s
      layout[t] = u
      layout[t + 1] = v
      layout[t + 2] = p.angle
      if (!w.dryFooting[k]) continue
      const idx = (j + halo) * width + i + halo
      const slope =
        Math.hypot(base[idx + 1] - base[idx - 1], base[idx + width] - base[idx - width]) / (2 * cell)
      if (slope > 0.27) continue
      const dist = Math.hypot(dx, dz) * (1 + 0.26 * noise(u, v, 410, seed))
      const urban = 1 - smooth(0.68, 1, dist / p.radius)
      const farm =
        smooth(0.2, 0.65, p.harvest) *
        (1 - smooth(0.07, 0.19, slope)) *
        (1 - smooth(0.54, 1, dist / p.extent))
      landUse[t + 1] = 255 * farm
      landUse[t + 2] = 255 * urban
      if (urban > 0.2 || farm > 0.38) maps.suitability[k] = 0
    }
  }

  for (const p of plots) {
    if (Math.hypot(p.x - midX, p.z - midZ) > p.radius * 1.25 + 0.71 * span) continue
    const { c, s, town, radius } = p
    const u0 = Math.floor(((midX - p.x) * c + (midZ - p.z) * s) / 32)
    const v0 = Math.floor(((midZ - p.z) * c - (midX - p.x) * s) / 32)
    const n = Math.ceil((span * 0.71 + 60) / 32)
    for (let j = v0 - n; j <= v0 + n; j++) {
      if ((j & 15) === 0) yield
      for (let i = u0 - n; i <= u0 + n; i++) {
        // Invert the shader's two street bends before placing each lot.
        const key = hash(i, j, seed ^ town.cell)
        const v = (j + 0.5) * 32 + 22 * Math.sin(((i + 0.5) * 32) / 210) + ((key >> 16) & 3) - 1.5
        const u = (i + 0.5) * 32 + 38 * Math.sin(v / 230) + ((key >> 18) & 3) - 1.5
        const x = p.x + c * u - s * v,
          z = p.z + s * u + c * v
        if (x < west || x >= west + span || z < north || z >= north + span) continue
        const r = Math.hypot(u, v) / radius
        if (r > 1.25 || nearest(x, z) !== p || reserved(x, z)) continue
        if (works.some((b) => (x - b.x) ** 2 + (z - b.z) ** 2 < b.radius ** 2)) continue
        const shape = r * (1 + 0.26 * noise(u, v, 410, seed))
        if (shape > 0.97) continue
        const dense = 1 - smooth(0.08, 0.96, shape)
        if (
          (key & 255) / 255 > 0.16 + 0.8 * dense ||
          roads.some((l) => separation(l, x, z) < (l.rail ? 29 : 21) ** 2)
        )
          continue
        const col = Math.floor((x - west) / cell),
          row = Math.floor((z - north) / cell)
        const at = col + halo + (row + halo) * width
        const k = ((page.x * tile + col) & (N - 1)) + ((page.z * tile + row) & (N - 1)) * N
        if (!w.dryFooting[k]) continue
        let min = Infinity,
          max = -Infinity,
          water = -Infinity
        for (let b = -1; b <= 2; b++)
          for (let a = -1; a <= 2; a++) {
            const index = at + a + b * width
            min = Math.min(min, base[index])
            max = Math.max(max, base[index])
            water = Math.max(water, datum[index])
          }
        if (max - min > 12 || min < water + 2.5) continue
        const quarter = noise(u, v, 210, seed)
        const industry =
          (town.port || town.mine || town.industry > 0) && u > 0.28 * radius && v > 0 && quarter > -0.1
        const tier = smooth(6000, 180000, town.population)
        const variation = ((key >> 8) & 255) / 255
        const high = dense * tier * clamp(0.82 + quarter)
        const tower = high > 0.38 && variation > 0.78
        const h = industry ? 9 + 7 * variation : 5 + 6 * variation + high * (tower ? 23 + 23 * variation : 11)
        const a = industry ? 10 : 4 + 3 * dense + ((key >> 10) & 3)
        const b = industry ? 11 : 5 + 2 * dense + ((key >> 12) & 3)
        const style = (industry ? 3 : tower ? 2 : h > 13 ? 1 : 0) + (key >>> 20) / 4096
        houses.push(x, z, a, b, c, s, h, style)
        for (let y = -1; y <= 1; y++)
          for (let x = -1; x <= 1; x++) {
            const px = col + x,
              pz = row + y
            if (px >= 0 && pz >= 0 && px < tile && pz < tile) maps.suitability[k + x + y * N] = 0
          }
      }
    }
  }
  city.blocks[pageIndex(page.x, page.z)] = Float32Array.from(houses)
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
        const u = Math.abs(dx * c + dz * s),
          v = Math.abs(dz * c - dx * s)
        if (u > blocks[n + 2] || v > blocks[n + 3]) continue
        const pitch = blocks[n + 7] < 1 ? 0.35 * (blocks[n + 2] - u) : 0
        const level = blocks[n + 7] >= 5 ? 0 : ground(w, blocks[n], blocks[n + 1])
        if (blocks[n + 7] >= 8 && y < 30) continue
        if (y <= level + blocks[n + 6] + pitch) return true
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
    const x = blocks[k] - west,
      z = blocks[k + 1] - north
    const a = blocks[k + 2],
      b = blocks[k + 3],
      h = blocks[k + 6]
    for (let i = -10; i <= 1.6 * h + 10; i += step) {
      for (let j = -b; j <= b; j += step) {
        const u = x + i,
          v = z + j + 0.5 * Math.max(0, i - a)
        if (u < 0 || u >= tile * cell || v < 0 || v >= tile * cell) continue
        w.shade[(Math.floor((west + u) / step) & (n - 1)) + (Math.floor((north + v) / step) & (n - 1)) * n] =
          255
      }
    }
  }
}
