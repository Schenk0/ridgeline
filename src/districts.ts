import { fieldMargin, localPoint, type Airport } from './airports.ts'
import { convergence, project, type Atlas } from './chart.ts'
import { planetSample } from './planetTerrain.ts'
import { civilisation, townRadius } from './civilisation.ts'
import { clamp, hash, noise, smooth, tau } from './noise.ts'
import { cell, ground, N, pageIndex, tile, type Page, type World } from './terrain.ts'
import { roads, separation, type Point } from './roads.ts'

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

export function districts(atlas: Atlas, fields: Airport[]) {
  const { planet, frame } = atlas
  const { grid, seed } = planet
  const { towns, fertility } = civilisation(planet)
  const point = (i: number) => project(frame, [grid.x[i], grid.y[i], grid.z[i]])
  const places = towns.map((t) => {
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
      harvest,
      radius,
      phase: hash(t.cell, 12, seed),
      extent: radius + 6500 * Math.sqrt(harvest),
    }
  })
  const { lines, line, paths, verges } = roads(atlas)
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
  // Test roadside sites once per chart, so drives and lots can cross page edges.
  const local = places.filter((p) => Math.hypot(p.x, p.z) < 62000)
  for (const { start, end, key } of verges) {
    if (Math.hypot(start.x, start.z) > 52000) continue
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
      lines.some((l) => Math.abs(l.x - x) < 155 && Math.abs(l.z - z) < 155 && separation(l, x, z) < 55 ** 2)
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
  // One integer texture. Its top half holds the lot coordinates as floats.
  // The lower half stores up to four complete road segments per sample.
  const pixels = new Uint32Array(8 * N * N)
  return {
    works,
    places,
    lines,
    paths,
    // Keep nearest street coordinates separate from the filtered land cover.
    // The local axes can change abruptly between neighboring villages.
    pixels,
    layout: new Float32Array(pixels.buffer, 0, 4 * N * N),
    pavement: pixels.subarray(4 * N * N),
    blocks: new Array<Float32Array | undefined>((N / tile) ** 2),
  }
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
  const { layout, pavement } = city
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
  // Cover a segment's entire footprint in every tile it touches. Endpoints
  // are rounded in chart space, so both sides of a cell edge agree exactly.
  const roadDistance = new Float32Array(tile * tile).fill(Infinity)
  const kinds = new Uint8Array(tile * tile)
  const scores = new Float32Array(4 * tile * tile)
  for (const l of roads) {
    const x0 = Math.max(0, Math.ceil((Math.min(l.x, l.x + l.dx) - west - 30) / cell))
    const z0 = Math.max(0, Math.ceil((Math.min(l.z, l.z + l.dz) - north - 30) / cell))
    const x1 = Math.min(tile - 1, Math.floor((Math.max(l.x, l.x + l.dx) - west + 30) / cell))
    const z1 = Math.min(tile - 1, Math.floor((Math.max(l.z, l.z + l.dz) - north + 30) / cell))
    for (let j = z0; j <= z1; j++)
      for (let i = x0; i <= x1; i++) {
        const x = west + i * cell,
          z = north + j * cell,
          n = j * tile + i
        const d = separation(l, x, z)
        roadDistance[n] = Math.min(roadDistance[n], d)
        if (d > 26 ** 2) continue
        const k = ((page.x * tile + i) & (N - 1)) + ((page.z * tile + j) & (N - 1)) * N
        let slot = kinds[n] < 1 ? 0 : kinds[n] < 4 ? 1 : kinds[n] < 16 ? 2 : 3
        // At a crowded junction retain the four closest approaches.
        if (kinds[n] >= 64) {
          for (let r = 0; r < 3; r++) if (scores[4 * n + r] > scores[4 * n + slot]) slot = r
          if (d >= scores[4 * n + slot]) continue
          kinds[n] &= ~(3 << (slot * 2))
        }
        scores[4 * n + slot] = d
        kinds[n] |= (l.rail ? 2 : l.track ? 3 : 1) << (slot * 2)
        pavement[4 * k + slot] =
          (Math.round(l.x) - x + 128) |
          ((Math.round(l.z) - z + 128) << 8) |
          ((Math.round(l.x + l.dx) - x + 128) << 16) |
          ((Math.round(l.z + l.dz) - z + 128) << 24)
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
      layout[t + 3] = kinds[j * tile + i]
      if (roadDistance[j * tile + i] < 29 ** 2) maps.suitability[k] = 0
      for (const b of works) {
        const d2 = (b.x - x) ** 2 + (b.z - z) ** 2
        if (d2 < (b.radius + 16) ** 2) {
          maps.suitability[k] = 0
          // The high two bytes locate a farmyard relative to this sample.
          if (b.radius === farmRadius)
            layout[t + 3] += ((Math.round(b.x) - x + 128) << 8) | ((Math.round(b.z) - z + 128) << 16)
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
      if (!w.dryFooting[k]) continue
      const idx = (j + halo) * width + i + halo
      const slope =
        Math.hypot(base[idx + 1] - base[idx - 1], base[idx + width] - base[idx - width]) / (2 * cell)
      if (slope > 0.27) continue
      const dist = Math.hypot(dx, dz) * (1 + 0.26 * noise(u, v, 410, seed))
      const urban = 1 - smooth(0.68, 1, dist / p.radius)
      const farm =
        cultivation(p, u, v, w.climate[t + 1] / 255, w.climate[t] / 255) *
        (1 - smooth(0.045, 0.15, slope)) *
        smooth(20, 92, margin)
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
        if (r > 1.25 || nearest(plots, x, z).plot !== p || reserved(x, z)) continue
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
        const tier = smooth(6000, 180000, town.population) + 0.43 * smooth(180000, 900000, town.population)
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
