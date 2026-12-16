import type { Route, Shipment, Town } from './civilisation.ts'
import { frontier, generations, industry } from './migration.ts'
import type { Network } from './routes.ts'

type Farm = { food: number, wild: number, wood: number }

// One unit is a relative load of cargo per trading period. Even when a
// route crosses a border, it is the producer and final buyer that trade.
export function commerce(towns: Town[], links: Network, routes: Route[], farms: Farm[],
  mineral: Uint8Array, grade: Float32Array) {
  let shipments: Shipment[]
  const n = towns.length
  const need = new Int32Array(n), deliveries = new Int32Array(n)
  const stocks = Array.from({ length: 6 }, () => new Int32Array(n))
  const { distance, take, offer } = frontier(n)
  const next = new Int32Array(n), onward: Route[] = []
  const visited: number[] = []
  let year = 0

  // Search outwards from a buyer. Freight pays for grade, handling at
  // ports and duties. Rail makes subsequent shipments cheaper.
  function suppliers(buyer: number, range: number) {
    for (const i of visited) distance[i] = Infinity
    visited.length = 0
    offer(buyer, 0)
    for (let i = take(); i >= 0; i = take()) {
      visited.push(i)
      for (const { cost, route, to } of links[i]) {
        if (!towns[to].population || route.opened > year) continue
        const tariff = towns[to].country === towns[i].country ? 0 : 7
        const total = distance[i] + cost * (route.rail ? 0.39 : 1) + tariff
        if (total <= range && offer(to, total)) {
          next[to] = i
          onward[to] = route
        }
      }
    }
  }

  function buy(buyer: number, good: number, wanted: number) {
    let bought = 0
    for (const from of visited) {
      if (from === buyer && good === 5) continue
      const volume = Math.min(stocks[good][from], wanted - bought)
      if (!volume) continue
      stocks[good][from] -= volume
      bought += volume
      if (good >= 1 && good <= 3) towns[from].mine = good
      if (from !== buyer) {
        const legs: Route[] = []
        shipments.push({ from, to: buyer, good, volume, legs })
        towns[from].traffic += volume
        for (let j = from; j !== buyer; j = next[j]) {
          const road = onward[j]
          legs.push(road)
          road.cargo[good] += volume
          road.net[good] += road.from === j ? volume : -volume
          road.traffic += volume
          towns[next[j]].traffic += volume
        }
      }
      if (bought === wanted) break
    }
    return bought
  }

  function exchange(g: number, productivity: number) {
    year = g
    shipments = []
    for (const route of routes) {
      route.cargo.fill(0)
      route.net.fill(0)
      route.traffic = 0
    }
    for (const stock of stocks) stock.fill(0)
    const buyers: number[] = []
    for (let i = 0; i < n; i++) {
      const t = towns[i], f = farms[i]
      t.industry = t.traffic = t.mine = 0
      if (!t.population) continue
      // Feed the local population before releasing grain for export.
      // Buyers allow a small reserve for growth between exchanges.
      // Mechanised farms can supply distant customers through a market.
      const yieldGain = links[i].some(e => e.route.opened <= g) ? 2.5 * productivity : 0
      const harvest = Math.floor(Math.min(t.population / 10, f.food * (1 + yieldGain) / 48))
      const mouths = Math.ceil(t.population / 150)
      stocks[0][i] = Math.max(0, harvest - mouths)
      need[i] = Math.max(0, mouths - harvest)
      deliveries[i] = 0
      stocks[5][i] = Math.min(t.population / 14, f.wood)
      const ore = mineral[t.cell]
      if (ore) stocks[ore][i] = Math.min(t.population / 3, 560 * grade[t.cell] ** 2)
      if (t.population > 1100 || t.port || t.capital) buyers.push(i)
    }
    buyers.sort((a, b) => towns[b].population - towns[a].population)
    if (g >= industry) {
      // Large connected markets bid first. A mill can only open if both
      // ore and fuel are deliverable. The scarcer input limits production.
      for (const i of buyers) {
        const t = towns[i]
        if (t.population < 5500 || links[i].length < 2) continue
        suppliers(i, 115)
        let iron = 0, coal = 0
        for (const j of visited) {
          iron += stocks[1][j]
          coal += stocks[2][j]
        }
        const output = Math.min(iron, coal, Math.floor(t.population / 140))
        if (output < 12) continue
        buy(i, 1, output)
        buy(i, 2, output)
        stocks[4][i] = output
        t.industry = output
      }
    }
    for (const i of buyers) {
      const t = towns[i]
      suppliers(i, g >= industry ? 95 : 48)
      const demand = Math.ceil(t.population / 150)
      if (need[i]) deliveries[i] = buy(i, 0, Math.ceil(1.25 * need[i]))
      buy(i, 5, Math.ceil(demand / 3))
      if (g >= industry && t.population > 3500) {
        buy(i, 4, Math.ceil(demand / 4))
        buy(i, 3, Math.ceil(demand / 10))
      }
    }
    if (g >= industry && g < generations) {
      for (const a of links) for (const { cost, route } of a) {
        if (!route.sea && route.traffic > 100 + cost * 2.5) route.rail ||= g
      }
    }
    return shipments
  }
  return { exchange, need, deliveries }
}
