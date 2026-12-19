import { airportName, pavedLength, sectorSize, type Airport } from './airports.ts'
import { convergence, direction, frameAt, project, type Atlas } from './chart.ts'
import { basePower, civilisation, townRadius, type Town } from './civilisation.ts'
import type { Start } from './flight.ts'
import { rock, type Planet, type Vector } from './geology.ts'
import { skyline } from './landmarks.ts'
import { hash, random, tau } from './noise.ts'
import { planetSample } from './planetTerrain.ts'
import { channelProjection, mainTributaries } from './riverSurface.ts'
import { cellAt, reachLength } from './sphere.ts'

function center({ grid }: Planet, i: number): Vector {
  return [grid.x[i], grid.y[i], grid.z[i]]
}

function cell({ grid }: Planet, frame: number[], ahead: number) {
  return cellAt(grid.size, ...direction(frame, 0, -ahead))
}

export type Field = Omit<Airport, 'x' | 'z' | 'heading' | 'sin' | 'cos'> & { unit: Vector; trueHeading: number }
const fields = new WeakMap<Planet, Field[]>()

// Scout the entire seed once. Sites, pavement heights and designators must
// survive moving the origin, rotating the chart or returning by another route.
export function airfields(planet: Planet) {
  const cached = fields.get(planet)
  if (cached) return cached
  const { grid, height, lakeDepth, flow, seed, relief, bedrock } = planet
  const { towns, owner, routes, countries } = civilisation(planet)
  // Avoid running an existing freight corridor or a town through the apron.
  const occupied = new Uint8Array(height.length)
  for (const t of towns) occupied[t.cell] = 1
  for (const route of routes) if (!route.sea) for (const i of route.path) occupied[i] = 1
  // Approximate airport demand in equivalent residents. Civic and
  // industrial traffic can support a larger field than residents alone.
  const demand = towns.map(t => ({
    town: t,
    weight: t.population * (t.port ? 1.2 : 1) + (t.capital ? 30000 : 0) +
      (t.industry ? 10000 : 0) + (t.mine ? 4000 : 0),
  })).filter(d => d.town.population && d.weight >= 600).sort((a, b) => b.weight - a.weight)
  const cities = towns.filter(t => t.population > 30000)
  const result: Field[] = []
  const names = new Set<string>()
  const pads: number[] = []
  const served = (i: number, km: number) => pads.some(j => reachLength(grid, i, j) < km)
  const unsuitable = (i: number) =>
    height[i] < 15 || lakeDepth[i] || flow[i] >= Math.max(28, 6 * grid.area[i]) ||
    bedrock[i] === rock.limestone || bedrock[i] === rock.volcanic

  function survey(i: number, halfLength: number, hub: boolean, town?: number, military = false) {
    if (cities.some(t => reachLength(grid, i, t.cell) * 1000 < townRadius(t.population) + halfLength * 0.6)) return false
    if (served(i, 9)) return false
    const unit = center(planet, i)
    // Check regional drainage above, without rasterizing thousands of
    // stream tiles. The terrain pass diverts minor channels around the grade.
    const y = Math.round(planetSample({ planet, frame: frameAt(unit) }, 0, 0, false).h)
    if (y < 12 || Math.abs(y - height[i]) > 25) return false
    let code = hash(i, 0, seed ^ 0x5bc1)
    const rng = random(code)
    // Start near the prevailing east-west winds. Turn along the local
    // terrain if the preferred axis would cut a hillside or cross water.
    const preferred = Math.PI / 2 + Math.PI * Math.round(rng()) + (rng() - 0.5) * 1.2
    for (const turn of [0, 0.64, -0.64, Math.PI / 2, 0.32, -0.32, 1, -1]) {
      const trueHeading = (preferred + turn) % tau
      const frame = frameAt(unit, trueHeading)
      const atlas = { planet, frame }
      function clear(across: number) {
        for (const sign of [-1, 1]) {
          for (let d = 0; d < halfLength + 2400; d += 350) {
            const j = cellAt(grid.size, ...direction(frame, across, sign * d))
            if (d < halfLength + 150) {
              if (town !== undefined && (occupied[j] || owner[j] !== owner[i])) return false
              if (unsuitable(j) || Math.abs(height[j] - y) > 30) return false
            }
            if (height[j] + lakeDepth[j] > y + 22 + Math.max(0, d - halfLength - 500) * 0.04) return false
          }
        }
        // Probe the actual runway and both approaches. A river in the next
        // valley or a hill off the wingtip needn't disqualify the whole basin.
        for (const sign of [-1, 1]) {
          for (let d = 0; d < halfLength + 150; d += 24) {
            const { h, water } = planetSample(atlas, across, sign * d, false)
            if (h < water + 10 || Math.abs(h - y) > 30) return false
          }
          for (let past = 420; past <= 2200; past += 210) {
            const { h, water } = planetSample(atlas, across, sign * (halfLength + past), false)
            if (Math.max(h, water) > y + 0.045 * past - 12) return false
          }
        }
        return true
      }
      if (!clear(0)) continue
      // Long military runways need usable shoulders and level hangar ground.
      if (military && (!clear(-55) || !clear(55) || !clear(215))) continue
      const parallel = hub && clear(420) ? 420 : undefined
      const prefix = military ? 'AFB ' : ''
      while (names.has(prefix + airportName(code))) code++
      const name = prefix + airportName(code)
      names.add(name)
      const dirt = halfLength * 2 < pavedLength
      const halfWidth = dirt ? 12 : halfLength >= 1100 ? 25 : halfLength >= 800 ? 22 : 17
      result.push({ unit, y, trueHeading, halfLength, halfWidth, dirt, code, name, town, parallel, military })
      pads.push(i)
      return true
    }
    return false
  }

  function buildable(i: number) {
    return height[i] <= 1050 && Math.abs(grid.y[i]) <= 0.82 && relief[i] < 320 &&
      !occupied[i] && !unsuitable(i)
  }

  // Large cities invest first. Follow connected dry land, staying inside
  // the country, and look for a flat site outside the urban core.
  const visited = new Uint8Array(height.length)
  function candidatesFor(town: Town, halfLength: number, military = false) {
    const source = town.cell
    const outskirts = 0.6 + townRadius(town.population) / 1000 + halfLength / 2000
    const queue = [source]
    visited[source] = 1
    const candidates: { i: number, cost: number }[] = []
    for (const cell of queue) {
      for (let k = 0; k < 4; k++) {
        const i = grid.neighbors[8 * cell + k]
        if (visited[i] || height[i] <= 0 || lakeDepth[i] || owner[i] !== town.country) continue
        const km = reachLength(grid, source, i)
        if (km > outskirts + (military ? 26 : halfLength >= 1100 ? 9 : 4)) continue
        visited[i] = 1
        queue.push(i)
        if (km >= outskirts && buildable(i)) candidates.push({ i, cost: km + relief[i] * 0.012 })
      }
    }
    for (const i of queue) visited[i] = 0
    candidates.sort((a, b) => a.cost - b.cost)
    return candidates
  }
  for (const { town, weight } of demand) {
    const source = town.cell
    if (served(source, weight < 2500 ? 15 : 9)) continue
    const hub = weight >= 60000
    // Reserve at least one long runway for the fastest aircraft.
    const halfLength = hub ? 1400 : weight >= 24000 || !result.length ? 1200
      : weight >= 6000 ? 900 : weight >= 2500 ? pavedLength / 2 : 350
    const candidates = candidatesFor(town, halfLength)
    if (candidates.some(({ i }) => survey(i, halfLength, hub, source))) continue
    // A constrained valley may still support a local feeder.
    if (result.length && halfLength > 350)
      candidates.some(({ i }) => survey(i, halfLength >= 1100 ? pavedLength / 2 : 350, false, source))
  }
  // Civilian demand gets first choice. A constrained military site
  // falls back to a roadside garrison, never a short or shared strip.
  for (const town of towns) {
    if (!town.traffic || !(town.capital || town.fort)) continue
    const power = basePower(countries[town.country], town.cell, seed)
    if (power < 3.9) continue
    const halfLength = power >= 5 ? 1400 : 1200
    for (const { i } of candidatesFor(town, halfLength, true))
      if (survey(i, halfLength, false, town.cell, true)) break
  }
  // Even an unsettled or very coarse test planet needs a safe flight start.
  if (!result.length) {
    for (let i = 0; i < height.length; i++) if (buildable(i) && survey(i, 1200, false)) break
  }
  if (!result.length) throw new Error('No dry airfields on this planet')
  fields.set(planet, result)
  return result
}

export function planetAirports({ planet, frame }: Atlas) {
  const sites = airfields(planet).map(({ unit, ...field }) => {
    const { x, z } = project(frame, unit)
    const heading = field.trueHeading - convergence(frame, x, z)
    return { ...field, x, z, heading, sin: Math.sin(heading), cos: Math.cos(heading) }
  })
  // The biome overlay looks up every sample. Index the neighboring sectors
  // too, since projected runways can straddle chart sector boundaries.
  const sectors = new Map<number, typeof sites>()
  const key = (i: number, j: number) => 65536 * i + j
  const range = sectorSize / 2
  for (const site of sites) {
    const i = Math.floor((site.x - range) / sectorSize)
    const j = Math.floor((site.z - range) / sectorSize)
    for (const slot of [key(i, j), key(i + 1, j), key(i, j + 1), key(i + 1, j + 1)]) {
      const bucket = sectors.get(slot)
      if (bucket) bucket.push(site)
      else sectors.set(slot, [site])
    }
  }
  function at(x: number, z: number) {
    const bucket = sectors.get(key(Math.floor(x / sectorSize), Math.floor(z / sectorSize)))
    if (bucket) for (const a of bucket) if ((a.x - x) ** 2 + (a.z - z) ** 2 < range ** 2) return a
  }
  function* prepare(x: number, z: number) {
    return at(x, z)
  }
  function nearby(x: number, z: number, range: number, _scout = false) {
    return sites.filter((a) => Math.max(Math.abs(a.x - x), Math.abs(a.z - z)) <= range + a.halfLength + 250)
  }
  function nearest(x: number, z: number, minLength = 0) {
    // Use spherical distance even when the closest field is across an ocean.
    const [u, v, w] = direction(frame, x, z)
    let best = 0, distance = Infinity
    for (const [i, { unit, halfLength }] of airfields(planet).entries()) {
      if (2 * halfLength < minLength) continue
      const d = (unit[0] - u) ** 2 + (unit[1] - v) ** 2 + (unit[2] - w) ** 2
      if (d < distance) {
        best = i
        distance = d
      }
    }
    return sites[best]
  }
  return { at, prepare, nearby, nearest }
}

// Prefer a long, gently bending river with high walls and vegetated banks.
function valley(planet: Planet, count: number) {
  const { grid, height, flow, relief, receiver, lakeDepth, moisture } = planet
  let start = 0, best = -1
  for (let i = 0; i < height.length; i++) {
    if (flow[i] < 70 || height[i] < 150 || height[i] > 1300 || Math.abs(grid.y[i]) > 0.7 || lakeDepth[i]) continue
    let j = i, length = 0, score = 0, reaches = 0
    while (length < 20 && receiver[j] >= 0 && !lakeDepth[j]) {
      const next = receiver[j]
      const km = reachLength(grid, j, next)
      if ((height[j] - height[next]) > 90 * km) break
      score += Math.min(1200, relief[j]) * km * moisture[j]
      length += km
      reaches++
      j = next
    }
    // Leave a visible stretch of river ahead.
    if (reaches < 2) continue
    score *= flow[i] ** 0.25 * (reachLength(grid, i, j) / length) ** 4
    if (score > best) {
      start = i
      best = score
    }
  }
  const axis = channelProjection(planet, mainTributaries(planet), receiver, [1, 0, 0, 0, 1, 0, 0, 0, 1])
  const path: Vector[] = []
  for (let i = start; i >= 0 && path.length < count; i = receiver[i]) {
    path.push([axis(i, 0), axis(i, 3), axis(i, 6)])
  }
  return path
}

export function valleyCourse({ planet, frame }: Atlas) {
  return valley(planet, 16).slice(1).map((p) => project(frame, p))
}

export function startingFrame(planet: Planet, start: Start) {
  if (start === 'valley') {
    const [origin, next] = valley(planet, 2)
    const frame = frameAt(origin)
    if (!next) return frame
    const { x, z } = project(frame, next)
    return frameAt(origin, Math.atan2(x, -z))
  }
  const { grid, height, lakeDepth, relief, moisture } = planet
  if (start === 'runway' || start === 'approach') {
    // Favor wooded or waterside departures with high ground beyond a
    // gentle climb. The approach clearance checks still apply to every site.
    let site = airfields(planet)[0], best = -Infinity
    for (const field of airfields(planet)) {
      if (field.military || field.halfLength < 1000) continue
      const frame = frameAt(field.unit, field.trueHeading)
      // A parallel runway gives a parked pilot a clear view of other flights.
      let score = skyline(planet, frame, field.y) + (field.parallel ? 0.14 : 0)
      for (let d = 3000; d <= 9000; d += 1500) {
        const i = cell(planet, frame, d)
        const water = height[i] <= 0 || lakeDepth[i] || planet.flow[i] >= 70
        score += water ? 0.08 : 0.1 * moisture[i]
        score -= Math.max(0, height[i] - field.y - d * 0.045) / 800
      }
      if (score > best) {
        site = field
        best = score
      }
    }
    return frameAt(site.unit)
  }
  let site = 0, best = -Infinity
  const target = start === 'forest' ? 0.94 : start === 'desert' ? 0.04 : 0.32
  for (let i = 0; i < height.length; i++) {
    if (Math.abs(grid.y[i]) > 0.65 || height[i] < 65 || height[i] > 850 || lakeDepth[i]) continue
    let score = -Math.abs(relief[i] - 140) / 1600
    for (let k = 0; k < 8; k++) {
      const j = grid.neighbors[i * 8 + k]
      score -= Math.abs(moisture[j] - target) + Number(!!lakeDepth[j] || height[j] <= 0)
    }
    // Skip the skyline scan if even the best view cannot win.
    if (score + 0.5 <= best) continue
    score += 0.5 * skyline(planet, frameAt(center(planet, i)), height[i])
    if (score > best) {
      best = score
      site = i
    }
  }
  return frameAt(center(planet, site))
}
