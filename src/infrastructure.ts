import { reserved, type Airport } from './airports.ts'
import { direction, type Atlas } from './chart.ts'
import { basePower, civilisation, type Town } from './civilisation.ts'
import { planetSample } from './planetTerrain.ts'
import type { Point, roads } from './roads.ts'
import { cellAt } from './sphere.ts'

type SurveyResult<T> = T extends Generator<void, infer R> ? R : never
type Network = SurveyResult<ReturnType<typeof roads>>
type Corridors = Pick<Network, 'nearby' | 'line'> & Pick<SurveyResult<ReturnType<Network['finish']>>, 'paths' | 'verges'>
type Place = Point & { town: Town; radius: number }
type Works = Point & {
  c: number
  s: number
  radius: number
  lots: number[]
  mine: boolean
  quay: number
  yard: number
}
type Site = Works & {
  kind: 'mine' | 'base' | 'depot'
  town: number
  level: number
  base?: Base
}
export type Development = Site | (Works & { kind?: undefined; level?: number })

// The same half-extents bound the survey, building rows and graded yard.
// Each ground plan has its own angle band in developLand.
export const bases = [
  { u: 80, v: 60, band: 80 },
  { u: 135, v: 100, band: 96 },
  { u: 190, v: 140, band: 112 },
] as const
type Base = (typeof bases)[number]
const [outpost, garrison, headquarters] = bases

export const siteNames = { mine: 'Open pit', base: 'Military base', depot: 'Rail depot' }

export function* infrastructure(
  atlas: Atlas,
  places: Place[],
  fields: Airport[],
  works: (Point & { radius: number })[],
  { nearby, line, verges, paths }: Corridors,
) {
  const { planet, frame } = atlas
  const { mineral, grade, owner, towns, countries } = civilisation(planet)
  const sites: Site[] = []
  function clear(x: number, z: number, r: number) {
    return (
      !places.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < (p.radius * 1.35 + r + 100) ** 2) &&
      !fields.some((a) => reserved(a, x, z, r)) &&
      !works.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < (b.radius + r + 50) ** 2) &&
      !sites.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < (b.radius + r + 600) ** 2)
    )
  }
  function survey(x: number, z: number, c: number, s: number, a: number, b: number) {
    let low = Infinity,
      high = -Infinity
    for (const u of [-a, 0, a])
      for (const v of [-b, 0, b]) {
        const q = planetSample(atlas, x + c * u - s * v, z + s * u + c * v)
        if (q.h < q.water + 5) return
        low = Math.min(low, q.h)
        high = Math.max(high, q.h)
      }
    return { level: (low + high) / 2, rise: high - low }
  }
  function build(
    kind: Site['kind'],
    town: number,
    x: number,
    z: number,
    c: number,
    s: number,
    radius: number,
    level: number,
    base?: Base,
  ) {
    const lots: number[] = []
    sites.push({ kind, town, x, z, c, s, radius, level, base, lots, mine: kind === 'mine', quay: 0, yard: 0 })
    return (u: number, v: number, a: number, b: number, h: number, style: number) =>
      lots.push(x + c * u - s * v, z + s * u + c * v, a, b, c, s, h, style)
  }

  // Follow the surveyed roads out to a second deposit or a border post.
  // Check dry ground and the grade of the approach before cutting the yard.
  for (const p of places) {
    const { town } = p
    if (!town.traffic) continue
    yield
    for (const mine of [true, false]) {
      if (!(mine ? town.mine : town.fort || town.capital)) continue
      if (!mine && fields.some((a) => a.military && a.town === town.cell)) continue
      const power = basePower(countries[town.country], town.cell, planet.seed)
      const base = power < 2 ? outpost : power < 3.5 ? garrison : headquarters
      // Allow the 34 m grade transition and the filtered edge of the yard.
      const radius = mine ? 315 : Math.ceil(Math.hypot(base.u, base.v)) + 42
      let best = -Infinity,
        choice
      for (const { start, end, key } of verges) {
        const d2 = (start.x - p.x) ** 2 + (start.z - p.z) ** 2
        if (d2 < (p.radius + 1800) ** 2 || d2 > 9500 ** 2) continue
        const length = Math.hypot(end.x - start.x, end.z - start.z)
        if (length < 20) continue
        const sign = key & 1 ? 1 : -1
        const c = (sign * (start.z - end.z)) / length,
          s = (sign * (end.x - start.x)) / length
        const reach = radius + 130
        const x = start.x + c * reach,
          z = start.z + s * reach
        const i = cellAt(planet.grid.size, ...direction(frame, x, z))
        if (owner[i] !== town.country || (mine && mineral[i] !== town.mine)) continue
        if (!clear(x, z, radius) || nearby(x, z, radius + 45).length) continue
        const land = survey(x, z, c, s, mine ? radius * 0.78 : base.u, mine ? radius * 0.78 : base.v)
        if (!land || land.rise > (mine ? 65 : 12)) continue
        const score = (mine ? 90 * grade[i] : land.level * 0.04) - land.rise + Math.sqrt(d2) / 500
        if (score <= best) continue
        const drive = survey(start.x + c * 72, start.z + s * 72, c, s, 72, 8)
        if (!drive || drive.rise > 15 || Math.abs(drive.level - land.level) > (mine ? 40 : 14)) continue
        choice = { start, x, z, c, s, level: land.level }
        best = score
      }
      if (!choice) continue
      const { start, x, z, c, s, level } = choice
      const lot = build(mine ? 'mine' : 'base', town.cell, x, z, c, s, radius, level, mine ? undefined : base)
      const gate = mine ? -225 : 10 - base.u
      line(start, { x: x + c * gate, z: z + s * gate }, false, false, start.y, level)
      if (mine) {
        // Crushing plant, ore bins and two winding towers on the near rim.
        for (const side of [-1, 1]) {
          lot(-235, side * 66, 14, 12, 16, 3.8)
          lot(-193, side * 42, 5, 5, 46, 4.75)
          for (let j = 0; j < 4; j++) lot(-212, side * (76 + 17 * j), 7, 7, 23, 4.75)
        }
        for (let j = -4; j <= 4; j++) if (j) lot(-260, j * 29, 10, 10, 6, 4.26)
      } else {
        const { u, v } = base
        for (const side of [-1, 1]) {
          // Sentries overlook the perimeter road, leaving the gate clear.
          for (const end of [-1, 1]) lot((u - 5) * end, (v - 5) * side, 5, 5, 19, 4.84)
          if (base === outpost) {
            lot(-25, side * 29, 21, 8, 7, 4.82)
          } else {
            for (let j = -2; j <= 2; j++) lot(39 * j, side * (v - 28), 15, 9, 9, 4.82)
            lot(-u + 30, side * 26, 8, 7, 6, 4.82)
            lot(u - 56, side * 26, 19, 13, 14, 4.81)
          }
          if (base === headquarters) {
            // Workshops face a second service lane alongside the barracks.
            for (let j = -2; j <= 2; j++) lot(52 * j, side * 72, 22, 14, 12, 4.81)
            for (const end of [-1, 1]) lot(153 * end, side * 105, 14, 15, 18, 4.83)
          }
        }
        lot(u - 38, 0, 4, 4, base === outpost ? 32 : 54, 4.75)
        if (base === outpost) lot(26, 23, 12, 10, 11, 4.83)
      }
    }
  }

  // Fit a passing loop and a loading platform beside a straight stretch of
  // a busy line. Both switches meet actual surveyed track points.
  for (const [route, legs] of paths) {
    if (!route.rail || route.traffic < 300) continue
    yield
    const points = [...legs.values()].flat()
    for (let i = 0; i < points.length; i++) {
      const a = points[i]
      let j = i + 1
      while (j < points.length && Math.hypot(points[j].x - a.x, points[j].z - a.z) < 225) j++
      if (j === points.length) break
      const b = points[j],
        length = Math.hypot(b.x - a.x, b.z - a.z)
      const c = (b.x - a.x) / length,
        s = (b.z - a.z) / length
      if (length > 420 || points.slice(i + 1, j).some((p) => Math.abs((p.z - a.z) * c - (p.x - a.x) * s) > 2))
        continue
      const x = (a.x + b.x) / 2 - s * 59,
        z = (a.z + b.z) / 2 + c * 59
      if (!clear(x, z, 126) || nearby(x, z, 53).length) continue
      // The crossing at the far end of the platform must reach the parallel road.
      if (!nearby(x + c * 89 + s * 70, z + s * 89 - c * 70, 5).some((l) => !l.rail)) continue
      const land = survey(x, z, c, s, 100, 60)
      if (!land || land.rise > 6) continue
      const lot = build('depot', towns[route.from].cell, x, z, c, s, 126, land.level)
      const at = (u: number, v: number) => ({ x: x + c * u - s * v, z: z + s * u + c * v })
      const left = at(-68, -49),
        right = at(68, -49)
      line(a, left, true)
      line(left, right, true)
      line(right, b, true)
      line(at(89, -72), at(89, 20))
      line(at(89, 20), at(-72, 20))
      for (let k = -2; k <= 2; k++) {
        lot(k * 32, -34, 16, 7, 1.4, 4.8)
        lot(k * 32, -9, 14, 11, 13, 3.4)
        for (let row = 0; row < 3; row++)
          lot(k * 29, 35 + row * 8, 12, 3, 4 + row, 4.25 + 0.01 * ((k + row + 3) % 4))
      }
      break
    }
  }
  return sites
}
