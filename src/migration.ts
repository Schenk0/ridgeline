import { frameAt } from './chart.ts'
import { latitudeCooling } from './climate.ts'
import { iceCover } from './ice.ts'
import { noise3, rock, type Planet } from './geology.ts'
import { clamp, hash, random, smooth } from './noise.ts'
import { planetSample } from './planetTerrain.ts'
import { reachLength } from './sphere.ts'

export const generations = 280
export const agriculture = 65, sailing = 115, industry = 175
export const mechanisation = 200

// Indexed frontier for travel times, market catchments and political reach.
// A better approach moves an existing entry up instead of duplicating it.
export function frontier(n: number) {
  const distance = new Float64Array(n).fill(Infinity)
  const heap = new Int32Array(n + 1), slot = new Int32Array(n)
  let count = 0
  function offer(i: number, cost: number) {
    if (cost >= distance[i]) return false
    distance[i] = cost
    let k = slot[i] || ++count
    while (k > 1 && distance[heap[k >> 1]] > cost) {
      heap[k] = heap[k >> 1]
      slot[heap[k]] = k
      k >>= 1
    }
    heap[k] = i
    slot[i] = k
    return true
  }
  function take() {
    if (!count) return -1
    const first = heap[1], end = heap[count--]
    slot[first] = 0
    if (count) {
      let k = 1
      while (2 * k <= count) {
        let c = 2 * k
        if (c < count && distance[heap[c + 1]] < distance[heap[c]]) c++
        if (distance[end] <= distance[heap[c]]) break
        heap[k] = heap[c]
        slot[heap[k]] = k
        k = c
      }
      heap[k] = end
      slot[end] = k
    }
    return first
  }
  return { distance, offer, take }
}

export function resources(p: Planet) {
  const { grid, height, moisture, flow, relief, lakeDepth, ocean, deposition, bedrock, seed } = p
  const { x, y, z, neighbors, area } = grid
  const n = x.length
  const fertility = new Float32Array(n), habitat = new Float32Array(n)
  const mineral = new Uint8Array(n), grade = new Float32Array(n)
  const coast = new Uint8Array(n), river = new Float32Array(n)
  const fishery = new Uint8Array(n)
  const land: number[] = []
  for (let i = 0; i < n; i++) {
    if (height[i] <= 0 || lakeDepth[i]) continue
    land.push(i)
    let fresh = 0, silt = deposition[i], slope = 0
    for (let d = 0; d < 4; d++) {
      const j = neighbors[8 * i + d]
      if (ocean[j]) coast[i]++
      else if (lakeDepth[j]) fresh = 1
      else if (Math.abs(height[i] - height[j]) < 45) {
        fresh = Math.max(fresh, smooth(8, 70, flow[j] / area[j]))
        silt = Math.max(silt, deposition[j] * 0.6)
      }
      slope += Math.abs(height[i] - Math.max(height[j] + lakeDepth[j], 0)) / Math.sqrt(area[i])
    }
    river[i] = fresh
    const warm = 1 - smooth(0.55, 1, Math.abs(y[i]) + height[i] / 4300)
    const flat = 1 / (1 + slope / 150 + relief[i] / 1250)
    const water = clamp(moisture[i] * 1.3 + fresh * 0.4)
    fertility[i] = warm * flat * water * (0.72 + 0.28 * smooth(0, 7, silt))
    const fishing = coast[i] ? 0.26 : 0
    habitat[i] = warm * (0.18 + 0.82 * flat) * (0.58 * water + fishing + 0.28 * fresh)

    // A cold port needs a navigable approach. Count only the accessible
    // part of its fishing grounds, independently of farming and migration.
    if (coast[i] && height[i] + latitudeCooling(y[i]) >= 2450) {
      for (let d = 0; d < 4; d++) {
        const j = neighbors[8 * i + d]
        if (!ocean[j]) continue
        const cover = iceCover(x[j], y[j], z[j], 0, seed)
        if (cover < 0.5) fishery[i] = Math.max(fishery[i], 255 * (1 - cover))
      }
    }

    // The exposed rock constrains the deposit type. A regional field stands
    // in for the missing history of ore enrichment and buried peat basins.
    const r = bedrock[i]
    const kind = r === rock.volcanic || p.volcanism[i] > 45 ? 3 :
      r === rock.folded || r === rock.basement ? 1 :
      r === rock.sediment || r === rock.sandstone ? 2 : 0
    if (!kind) continue
    const province = noise3(x[i], y[i], z[i], 11, seed + kind * 127)
    const vein = noise3(x[i], y[i], z[i], 47, seed + kind * 53)
    const quality = clamp((province + 0.56 * vein - 0.43) * 1.7)
    if (quality) {
      mineral[i] = kind
      grade[i] = quality
    }
  }
  return { fertility, mineral, grade, habitat, coast, river, fishery, land }
}

// A short growing season rules out farming sooner than it rules out
// fishing or importing food for a mine. Evaluate these sites after the
// first migration so industrial resources cannot attract human origins.
export function coldSite(p: Planet, land: ReturnType<typeof resources>, i: number, prospect: number) {
  const { height, relief, glacier, grid } = p
  if (height[i] > 650 || relief[i] > 800 || glacier[i] >= 20 || height[i] + latitudeCooling(grid.y[i]) < 2450) return 0
  let quality = 0
  if (land.coast[i]) {
    const access = land.fishery[i] / 255
    const site = 0.17 + 0.13 * land.river[i] + 0.22 * prospect + 0.05 * (land.coast[i] - 1)
    quality = access * site * (1 - 0.4 * relief[i] / 800)
  } else if (prospect > 0.65 && land.river[i] > 0.15) quality = 0.42 * prospect
  if (quality < 0.21) return 0
  // The regional shoreline can cut through a building lot at flight scale.
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const site = planetSample({ planet: p, frame }, 0, 0)
  return site.h > site.water + 3 && site.glacier < 5 ? quality : 0
}

// Crossing a river costs more than following the valley. Include distance
// because cell widths change by a factor of three over the cube.
export function travel(p: Planet, i: number, j: number) {
  const km = reachLength(p.grid, i, j)
  const rise = Math.abs(p.height[i] - p.height[j])
  const channel = Math.max(p.flow[i], p.flow[j])
  const along = p.receiver[i] === j || p.receiver[j] === i
  return km * (1 + 0.45 * p.moisture[j] ** 2) + rise * (0.013 + 0.00012 * rise / km)
    + (along ? 0 : 6 * smooth(50, 900, channel))
}

export type Culture = { name: string, parent: number, cell: number, born: number }

// Family members share a sound inventory. A branch shifts just part of it.
export function placeNames(seed: number) {
  const used = new Set<string>()
  const dialects = ['']
  function dialect(cell: number, parent: number) {
    const rand = random(hash(cell, parent, seed))
    const alphabet = 'vrstlndkmpbhfgz'
    let letters = ''
    for (let i = 0; i < 8; i++) letters += parent && rand() < 0.65 ? dialects[parent][i]
      : alphabet[Math.floor(rand() * alphabet.length)]
    dialects.push(letters)
  }
  function name(i: number, culture: number) {
    const rand = random(hash(i, culture, seed))
    const letters = dialects[culture]
    let word = ''
    do {
      word = ''
      const length = rand() < 0.55 ? 2 : 3
      for (let k = 0; k < length; k++) {
        word += letters[Math.floor(rand() * letters.length)] + 'aeiou'[Math.floor(rand() * 5)]
      }
      if (rand() > 0.46) word += 'nrls'[Math.floor(rand() * 4)]
    } while (used.has(word))
    used.add(word)
    return word[0].toUpperCase() + word.slice(1)
  }
  return { dialect, name }
}

export function migrate(p: Planet, r: ReturnType<typeof resources>) {
  const { grid, seed, height, ocean, lakeDepth } = p
  const { land, habitat, coast } = r
  const n = height.length
  const arrival = new Uint16Array(n), culture = new Uint16Array(n)
  const origins: number[] = [], cultures: Culture[] = []
  const { dialect, name } = placeNames(seed)
  function branch(i: number, parent: number) {
    dialect(i, parent)
    return cultures.push({ cell: i, parent, born: arrival[i], name: name(i, cultures.length + 1) })
  }
  const { offer, take, distance } = frontier(n)
  const rand = random(hash(seed, 518, 23))
  // Weighted sampling without replacement. No second roll for empty land.
  const count = 1 + Math.floor(5 * rand())
  for (let k = 0; k < count; k++) {
    let pick = -1, best = Infinity
    for (const i of land) {
      if (habitat[i] < 0.16 || origins.some(j => reachLength(grid, i, j) < 115)) continue
      const score = -Math.log(1 - rand()) / habitat[i] ** 4
      if (score < best) {
        best = score
        pick = i
      }
    }
    if (pick < 0) break
    origins.push(pick)
    offer(pick, 1)
    arrival[pick] = 1
    culture[pick] = branch(pick, 0)
  }

  // Propagate the first successful migration. A group can cross poor land
  // without founding a village. At sea it must wait for sufficient range.
  const voyage = new Float32Array(n), isolation = new Float32Array(n)
  const parent = new Int32Array(n).fill(-1), order: number[] = []
  for (let i = take(); i >= 0; i = take()) {
    if (!ocean[i]) arrival[i] = Math.ceil(distance[i])
    order.push(i)
    for (let d = 0; d < (ocean[i] || coast[i] ? 4 : 8); d++) {
      const j = grid.neighbors[8 * i + d]
      if (distance[j] <= distance[i] || lakeDepth[j] || (!ocean[j] && height[j] <= 0)) continue
      const km = reachLength(grid, i, j)
      let t = distance[i], offshore = 0
      if (ocean[i] || ocean[j]) {
        if (d >= 4) continue
        offshore = voyage[i] + km
        if (offshore > 230) continue
        const departure = offshore < 10 ? 85 : offshore < 50 ? sailing : 155
        t = Math.max(t, departure) + km / 14
      } else {
        if (d >= 4 && (lakeDepth[grid.neighbors[8 * i + (d & 1)]] || lakeDepth[grid.neighbors[8 * i + (d >> 1)]])) continue
        const pressure = 0.19 + 0.81 * habitat[i]
        t += travel(p, i, j) / (14 * pressure)
      }
      if (t <= generations && offer(j, t)) {
        parent[j] = i
        voyage[j] = ocean[j] ? offshore : 0
      }
    }
  }

  // Branch only where enough people followed the same migration. This
  // prevents a new language appearing on each beach of the same voyage.
  const descendants = new Float32Array(n)
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k]
    descendants[i] += habitat[i] * grid.area[i]
    if (parent[i] >= 0) descendants[parent[i]] += descendants[i]
  }
  for (const i of order) {
    const j = parent[i]
    if (j < 0) continue
    isolation[i] = isolation[j] + distance[i] - distance[j]
    culture[i] = culture[j]
    if (arrival[i] && isolation[i] > 14 && descendants[i] > 125) {
      culture[i] = branch(i, culture[j])
      isolation[i] = 0
    }
  }
  for (const i of order) if (ocean[i]) culture[i] = 0
  return { arrival, culture, origins, cultures, name }
}
