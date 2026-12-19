import type { Planet } from './geology.ts'
import { agriculture, coldSite, generations, industry, mechanisation, migrate, resources, sailing, frontier, type Culture } from './migration.ts'
import { clamp, hash, smooth } from './noise.ts'
import { connect, type Network } from './routes.ts'
import { reachLength } from './sphere.ts'
import { commerce } from './trade.ts'

export const statehood = 160, independence = 240
export const minerals = ['None', 'Iron ore', 'Coal', 'Copper']
export const goods = ['Grain', 'Iron ore', 'Coal', 'Copper', 'Steel', 'Timber']
export { generations, agriculture, sailing, industry, mechanisation }
// Big cities grow denser as well as wider.
export function townRadius(population: number) {
  const scale = Math.sqrt(population)
  return Math.min(4100, 100 + 5.2 * scale, 1800 + 2.1 * scale)
}

export type Town = {
  cell: number
  name: string
  population: number
  peak: number
  founded: number
  capital: boolean
  port: boolean
  country: number
  firstCountry: number
  industry: number
  traffic: number
  mine: number // working mineral ID, zero if none
  fort: boolean
  history: Uint32Array // residents at the end of each generation
}
export type Country = {
  name: string
  capital: number // town index
  population: number
  exports: number
  imports: number
  industry: number
}
// Industrial centres can support a larger garrison. Vary the allocation
// between frontier towns even when they share the same national budget.
export function basePower(country: Country, cell: number, seed: number) {
  return Math.log2(1 + country.population / 90000 + country.industry / 80) + 1.6 * hash(cell, 17, seed) / 2 ** 32
}

export type Route = {
  from: number // town indices
  to: number
  path: number[] // ordered grid cells
  traffic: number
  opened: number
  rail: number // generation of rail upgrade, zero for roads and sea lanes
  sea: boolean
  net: number[] // signed cargo from the first town to the second
  cargo: number[] // volume by goods index, both directions combined
}
export type Shipment = { from: number, to: number, good: number, volume: number, legs: Route[] }
type Exchange = { shipments: Shipment[], mines: Set<number>, mills: Set<number> }
export type Society = {
  economy: Exchange[] // generations between exchanges share the last ledger
  towns: Town[]
  countries: Country[]
  routes: Route[]
  shipments: Shipment[]
  origins: number[] // cell IDs
  fertility: Float32Array // 0..1
  mineral: Uint8Array
  grade: Float32Array // 0..1
  arrival: Uint16Array // first contact generation, zero for unreached
  culture: Uint16Array // one-based, zero for unreached
  cultures: Culture[] // use cultures[id-1]
  surveyed: Uint16Array // date a remote territory was charted from a regional centre
  owner: Int32Array // country index, -1 if unclaimed
  market: Int32Array // nearest town index by transport cost, -1 if none
}
const cache = new WeakMap<Planet, Society>()
export function civilisation(planet: Planet): Society {
  const cached = cache.get(planet)
  if (cached) return cached
  const society = simulate(planet)
  cache.set(planet, society)
  return society
}

type Land = ReturnType<typeof resources>
type People = ReturnType<typeof migrate>

// A settlement's site and its farmland need not be the same cell. Give
// preference to a dry bank close to fresh water, shelter or a landing beach.
function settlements(p: Planet, land: Land, people: People) {
  const { fertility, habitat, coast, river, grade } = land
  const { grid, height, lakeDepth, seed, relief } = p
  const { arrival, culture, name } = people
  const rank = new Float32Array(height.length)
  const candidates: number[] = []
  for (const i of land.land) {
    if (!arrival[i] || height[i] < 6 || height[i] > 2300 || p.flow[i] > Math.max(50, grid.area[i] * 4)) continue
    const farm = fertility[i] + 0.33 * habitat[i]
    const prospect = grade[i] * (1 - clamp(relief[i] / 1600))
    let quality = Math.max(farm, 0.42 * prospect) + (coast[i] ? 0.15 * habitat[i] : 0)
    if (quality < 0.21 || habitat[i] < 0.09) {
      quality = coldSite(p, land, i, prospect)
      if (!quality) continue
    }
    rank[i] = quality * (0.65 + hash(i, 8, seed) / 4294967296 * 0.6) * (1.2 - arrival[i] / 600)
    candidates.push(i)
  }
  const towns: Town[] = []
  const blocked = new Uint8Array(height.length)
  // Traverse only through land. Two villages may face one another across
  // a narrow inlet despite being a long journey apart.
  const queue: number[] = []
  const stamp = new Int32Array(height.length)
  for (const i of candidates.sort((a, b) => rank[b] - rank[a])) {
    if (blocked[i]) continue
    const port = !!coast[i] && relief[i] < 950
    const miningCamp = fertility[i] + 0.33 * habitat[i] < 0.21 && !coast[i]
    const founded = Math.max(miningCamp ? industry : 0, arrival[i] + Math.round(9 * (1 - habitat[i])))
    if (founded > generations) continue
    towns.push({ cell: i, name: name(i, culture[i]), population: 0, peak: 0, founded, capital: false,
      port, country: -1, firstCountry: -1, industry: 0, traffic: 0, mine: 0, fort: false, history: new Uint32Array(generations + 1) })
    const spacing = 5.3 + 4.7 * (1 - fertility[i]) - river[i]
    queue.length = 0
    queue.push(i)
    stamp[i] = towns.length
    for (let k = 0; k < queue.length; k++) {
      const j = queue[k]
      blocked[j] = 1
      for (let d = 0; d < 4; d++) {
        const a = grid.neighbors[8 * j + d]
        if (stamp[a] === towns.length || height[a] <= 0 || lakeDepth[a] || reachLength(grid, i, a) >= spacing) continue
        queue.push(a)
        stamp[a] = towns.length
      }
    }
  }
  return towns
}

// Political centres emerge after agriculture. Trade and shared languages
// reduce the cost of governing distant markets, including across straits.
function states(p: Planet, towns: Town[], links: Network, people: People) {
  const { culture, name } = people
  const countries: Country[] = []
  const { offer, take, distance } = frontier(towns.length)
  const power = towns.map(t => 1 + Math.log1p(t.population / 900) + (t.port ? 0.45 : 0))
  const candidates = towns.map((_, i) => i).sort((a, b) => power[b] - power[a])
  function capital(a: number) {
    const t = towns[a]
    t.capital = true
    t.country = countries.length
    countries.push({ name: name(t.cell + 1, culture[t.cell]), capital: a, population: 0,
      exports: 0, imports: 0, industry: 0 })
    offer(a, 0)
  }
  for (const a of candidates) {
    const t = towns[a]
    if (t.population < 850) continue
    if (countries.every(c => reachLength(p.grid, t.cell, towns[c.capital].cell) > 66)) capital(a)
  }
  function expand() {
    for (let i = take(); i >= 0; i = take()) {
      const t = towns[i], center = countries[t.country].capital
      for (const { cost, to, route } of links[i]) {
        const affinity = culture[t.cell] === culture[towns[to].cell] ? 1 : 1.65
        const reach = cost * affinity / (power[center] * (1 + Math.log1p(route.traffic) / 6))
        if (offer(to, distance[i] + reach)) towns[to].country = t.country
      }
    }
  }
  expand()
  for (const a of candidates) {
    // An isolated community governs itself. Large distant colonies with
    // sufficient surplus can break away and retain their neighbouring towns.
    if (distance[a] === Infinity || (distance[a] > 65 && towns[a].population > 800)) {
      capital(a)
      expand()
    }
  }
  // Old forts mark the first frontier even if a colony later separates.
  for (const [i, t] of towns.entries()) {
    t.firstCountry = t.country
    const border = links[i].some(e => towns[e.to].country !== t.country)
    t.fort = border && (t.port || p.relief[t.cell] > 380 || p.flow[t.cell] > 12) && t.founded < industry
  }
  function independence() {
    // Revisit distant holdings after the first rail boom. A new capital
    // must support its own administration. Keep established capitals.
    candidates.sort((a,b) => towns[b].population - towns[a].population)
    for (const a of candidates) {
      const t = towns[a]
      if (t.capital || t.population < 250) continue
      // A distant trading post may draw support from a whole region.
      // Consider current population, including towns founded after statehood.
      const regional = countries.every(c => reachLength(p.grid, t.cell, towns[c.capital].cell) > 78)
      if (!regional && (distance[a] <= 48 || t.population < 1800)) continue
      power[a] = 1 + Math.log1p(t.population / 900)
      capital(a)
      expand()
    }
  }
  return { countries, independence }
}

// Expeditions can cross deep water and map uninhabitable land. Let nearby
// markets compete for outlying territory without creating settlements or
// backdating the trade network. Surveying does not replace older cultures.
function survey(p: Planet, towns: Town[], market: Int32Array, people: People) {
  const { grid, height, lakeDepth } = p
  const { arrival, culture } = people
  const surveyed = new Uint16Array(height.length)
  const { offer, take, distance } = frontier(height.length)
  const source = new Int32Array(height.length)
  for (const [i,t] of towns.entries()) {
    source[t.cell] = i
    offer(t.cell, Math.max(0, t.founded - industry) * 20)
  }
  for (let i = take(); i >= 0; i = take()) {
    if (height[i] > 0 && !lakeDepth[i] && market[i] < 0) {
      const base = towns[source[i]].cell
      const g = Math.min(generations, industry + Math.ceil(distance[i] / 20))
      market[i] = source[i]
      surveyed[i] = g
      if (!arrival[i] || arrival[i] > g) {
        arrival[i] = g
        culture[i] = culture[base]
      }
    }
    for (let d = 0; d < 8; d++) {
      const j = grid.neighbors[8*i+d]
      if (distance[j] <= distance[i]) continue
      const climb = Math.abs(Math.max(0,height[j]) - Math.max(0,height[i]))
      const km = reachLength(grid,i,j)
      if (offer(j, distance[i] + km + 0.003 * climb)) source[j] = source[i]
    }
  }
  return surveyed
}

function simulate(p: Planet): Society {
  const land = resources(p)
  const people = migrate(p, land)
  const { fertility, mineral, grade } = land
  const { arrival, origins, cultures, culture } = people
  const towns = settlements(p, land, people)
  const { links, routes, market, access } = connect(p, towns, arrival)
  const farms = towns.map(() => ({ food: 0, wild: 0, wood: 0 }))
  for (const i of land.land) {
    const a = market[i]
    if (a < 0) continue
    const area = p.grid.area[i] / (1 + (access[i] / 11) ** 2)
    farms[a].food += area * fertility[i] * 76
    farms[a].wild += area * land.habitat[i] * 8
    // Fish support the harbour locally without creating exportable grain.
    if (towns[a].port && land.fishery[towns[a].cell]) farms[a].wild += area * 65 * land.fishery[i] / 255
    farms[a].wood += area * p.moisture[i] ** 2 * (1 - fertility[i]) * 6
  }
  const { exchange, need, deliveries } = commerce(towns, links, routes, farms, mineral, grade)
  const economy: Exchange[] = []
  let ledger: Exchange = { shipments: [], mines: new Set(), mills: new Set() }
  let politics: ReturnType<typeof states> | undefined
  const growth = new Float64Array(towns.length), settlers = new Float64Array(towns.length)
  const farming = towns.map(t => Math.max(agriculture, t.founded) + Math.round(12 * (1 - fertility[t.cell])))
  const limits = new Float64Array(towns.length)
  for (let g = 0; g <= generations; g++) {
    const productivity = smooth(mechanisation, mechanisation + 40, g)
    if (g === statehood) politics = states(p, towns, links, people)
    if (g === independence) politics?.independence()
    if (g >= 80 && (g % 10 === 0 || g === industry)) {
      const shipments = exchange(g, productivity)
      ledger = { shipments, mines: new Set(), mills: new Set() }
      for (const t of towns) {
        if (t.mine) ledger.mines.add(t.cell)
        if (t.industry) ledger.mills.add(t.cell)
      }
    }
    economy.push(ledger)
    // Each tick first computes capacity, then moves people, then commits
    // population changes. Iteration order cannot move someone twice.
    for (let i = 0; i < towns.length; i++) {
      const t = towns[i]
      if (g < t.founded) continue
      if (g === t.founded) t.population = 35 + Math.round(75 * land.habitat[t.cell])
      const farm = farms[i]
      const surplus = g >= farming[i] ? farm.food : 0
      // Processing and distribution jobs follow freight and steel production.
      const services = (t.traffic * (t.port ? 37 : 19) + t.industry * 165) * (1 + productivity)
      const administration = t.capital ? Math.min(12500, 4 * (surplus + services)) : 0
      const shortage = need[i] ? clamp(1 - deliveries[i] / need[i]) : 0
      limits[i] = 90 + farm.wild + surplus + (services + administration) * (1 - 0.8 * shortage)
      const pop = t.population
      growth[i] = pop * clamp(0.24 * (1 - pop / limits[i]), -0.085, 0.24)
    }
    for (let i = 0; i < towns.length; i++) {
      const pop = towns[i].population
      if (!pop) continue
      let best = limits[i] / pop, dest = -1
      for (const { cost, to, route } of links[i]) {
        if (route.opened > g || !towns[to].population) continue
        const pull = limits[to] / (towns[to].population + 35) / (1 + cost / 22)
        if (pull > best) {
          dest = to
          best = pull
        }
      }
      if (dest >= 0 && pop > 80) {
        const emigrants = Math.min(0.045 * pop, 0.15 * Math.max(0, limits[dest] - towns[dest].population))
        settlers[i] -= emigrants
        settlers[dest] += emigrants
      }
    }
    for (let i = 0; i < towns.length; i++) {
      const t = towns[i]
      t.population = Math.round(t.population + growth[i] + settlers[i])
      t.peak = Math.max(t.peak, t.population)
      settlers[i] = 0
      t.history[g] = t.population
    }
  }
  const { shipments } = ledger
  const countries = politics!.countries
  const surveyed = survey(p, towns, market, people)
  const owner = Int32Array.from(market, a => a < 0 ? -1 : towns[a].country)
  for (const t of towns) {
    const country = countries[t.country]
    country.population += t.population
    country.industry += t.industry
  }
  for (const { from, to, volume } of shipments) {
    const a = towns[from].country, b = towns[to].country
    if (a !== b) {
      countries[a].exports += volume
      countries[b].imports += volume
    }
  }
  return { towns, routes, countries, shipments, economy, fertility, mineral, grade, arrival, origins, culture, cultures, surveyed, owner, market }
}
