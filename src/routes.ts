import type { Route, Town } from './civilisation.ts'
import type { Planet } from './geology.ts'
import { frontier, travel } from './migration.ts'
import { reachLength } from './sphere.ts'

export type Link = { to: number, cost: number, route: Route }
export type Network = Link[][]
type Crossing = { from: number, to: number, i: number, j: number, cost: number }

// Grow catchments simultaneously. Each pair of adjacent markets needs
// only its cheapest meeting point, even when they share a long frontier.
export function connect(p: Planet, towns: Town[], arrival: Uint16Array) {
  const { grid, height, ocean, lakeDepth } = p
  const n = height.length
  const routes: Route[] = []
  const links: Network = towns.map(() => [])
  const market = new Int32Array(n).fill(-1)
  const parent = new Int32Array(n).fill(-1)
  function paths(sea: boolean) {
    const { distance, take, offer } = frontier(n)
    const source = sea ? new Int32Array(n).fill(-1) : market
    for (const [a, t] of towns.entries()) {
      if (sea && !t.port) continue
      offer(t.cell, 0)
      source[t.cell] = a
      parent[t.cell] = -1
    }
    const pairs = new Map<number, Crossing>()
    for (let i = take(); i >= 0; i = take()) {
      const from = source[i]
      for (let d = 0; d < 8; d++) {
        const j = grid.neighbors[8 * i + d]
        if (sea ? !ocean[j] && source[j] < 0 : !arrival[j] || lakeDepth[j]) continue
        if (d >= 4) {
          const passable = sea ? ocean : arrival
          if (!passable[grid.neighbors[8 * i + (d & 1)]] || !passable[grid.neighbors[8 * i + (d >> 1)]]) continue
        }
        const to = source[j]
        if (to === from && distance[j] <= distance[i]) continue
        const step = sea ? reachLength(grid, i, j) * 0.25 : travel(p, i, j)
        const cost = distance[i] + step
        if (offer(j, cost)) {
          source[j] = from
          parent[j] = i
        } else if (from !== to && distance[j] <= distance[i]) {
          // Both ends have settled, so neither backlink can change again.
          if (sea && !ocean[i] && !ocean[j]) continue
          const key = Math.min(from, to) * towns.length + Math.max(from, to)
          const total = cost + distance[j] + (sea ? 6 : 0)
          if (total < (pairs.get(key)?.cost ?? Infinity))
            pairs.set(key, { from, to, i, j, cost: total })
        }
      }
    }
    // A forest connects each reachable component. Additional short links
    // support local trade, with diminishing returns to redundant roads.
    const group = towns.map((_, i) => i)
    function root(i: number) {
      while (i !== group[i]) i = group[i] = group[group[i]]
      return i
    }
    const degree = new Uint16Array(towns.length)
    for (const { from, to, i, j, cost } of [...pairs.values()].sort((a, b) => a.cost - b.cost)) {
      const a = root(from), b = root(to)
      if (a === b && (cost > (sea ? 25 : 31) || degree[from] + degree[to] >= (sea ? 4 : 6))) continue
      group[a] = b
      degree[from]++
      degree[to]++
      const path: number[] = []
      for (let k = i; k !== -1; k = parent[k]) path.push(k)
      path.reverse()
      for (let k = j; k !== -1; k = parent[k]) path.push(k)
      const opened = Math.max(towns[from].founded, towns[to].founded,
        sea ? (cost > 18.5 ? 155 : 115) : 0, ...path.map(cell => arrival[cell]))
      const route = { from, to, path, sea, opened, rail: false, traffic: 0,
        cargo: [0, 0, 0, 0, 0, 0], net: [0, 0, 0, 0, 0, 0] }
      routes.push(route)
      links[from].push({ to, cost, route })
      links[to].push({ to: from, cost, route })
    }
    return distance
  }
  const access = paths(false)
  paths(true)
  return { links, routes, market, access }
}
