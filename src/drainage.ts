import { bankSide, bends } from './meanders.ts'
import { diagonalBanks, reachLength, type sphere } from './sphere.ts'
import { hash, smooth } from './noise.ts'

// Route runoff over a closed globe. Flow is contributing land area in km².
// The erosion scratch field holds the chosen drop per cell width.
// The eight neighbors per cell list the four cardinal directions first.
export function route(height: Float32Array, neighbors: Int32Array, area: Float32Array,
  ocean: Uint8Array = Uint8Array.from(height, h => Number(h <= 0)), grid?: ReturnType<typeof sphere>) {
  const n = height.length
  const flow = new Float32Array(n)
  const receiver = new Int32Array(n).fill(-1)
  const erosion = new Float32Array(n)
  const best = new Float32Array(n)
  const order = new Int32Array(n)
  const heap = new Int32Array(n)
  let size = 0

  function push(i: number) {
    let k = size++
    while (k) {
      const parent = (k - 1) >> 1
      if (height[heap[parent]] <= height[i]) break
      heap[k] = heap[parent]
      k = parent
    }
    heap[k] = i
  }

  function pop() {
    const first = heap[0]
    const last = heap[--size]
    let k = 0
    while (2 * k + 1 < size) {
      let child = 2 * k + 1
      if (child + 1 < size && height[heap[child + 1]] < height[heap[child]]) child++
      if (height[last] <= height[heap[child]]) break
      heap[k] = heap[child]
      k = child
    }
    heap[k] = last
    return first
  }

  // Prefer steep descents. A fixed sub-cell resistance for each outlet
  // lets comparable slopes compete instead of routing parallel columns.
  // The chosen edge's actual grade drives incision, never the perturbation.
  function descend(i: number, j: number, drop: number, direction: number) {
    const grade = grid ? drop * Math.sqrt(area[i]) / reachLength(grid, i, j)
      : drop * (direction < 4 ? 1 : Math.SQRT1_2)
    const score = grid ? grade * (0.55 + hash(i, j, 731) / 4294967296) : grade
    if (score <= best[i]) return
    best[i] = score
    receiver[i] = j
    erosion[i] = Math.min(drop, grade)
  }

  // Seed Priority-Flood at the shores. Use sea level, regardless of ocean depth.
  for (let i = 0; i < n; i++) {
    if (ocean[i]) continue
    for (let d = 0; d < 8; d++) {
      const j = neighbors[8 * i + d]
      if (!ocean[j]) continue
      if (!flow[i]) {
        flow[i] = area[i]
        receiver[i] = j
        push(i)
      }
      descend(i, j, height[i], d)
    }
  }
  // On a dry planet the deepest basin is the outlet.
  if (!size && !ocean[0]) {
    let low = 0
    for (let i = 1; i < n; i++) if (height[i] < height[low]) low = i
    flow[low] = area[low]
    push(low)
  }

  // Flood flats and pits in FIFO order at their spill level without raising
  // the ground. Every receiver precedes its tributaries, including on ties.
  let head = 0,
    tail = 0
  while (size) {
    const root = pop()
    const level = height[root]
    order[tail++] = root
    while (head < tail) {
      const i = order[head++]
      // The outlet is settled. Reuse its score slot for the spill level.
      best[i] = level
      for (let d = 0; d < 8; d++) {
        const j = neighbors[8 * i + d]
        if (ocean[j]) continue
        const drop = height[j] - level
        if (!flow[j]) {
          flow[j] = area[j]
          receiver[j] = i
          if (drop > 0) push(j)
          else order[tail++] = j
        }
        if (drop > 0) descend(j, i, drop, d)
      }
    }
  }

  for (let k = tail - 1; k >= 0; k--) {
    const i = order[k]
    // Two diagonals can cross at different heights. Visit upstream first
    // and join the other stream at its outlet, which is already downhill
    // from both sources in flood order. The new edge is cardinal.
    const banks = grid && diagonalBanks(neighbors, i, receiver[i])
    if (grid && banks) {
      const [a, b] = banks
      const outlet = receiver[a] === b ? b : receiver[b] === a ? a : -1
      if (outlet >= 0) {
        receiver[i] = outlet
        const drop = Math.max(0, height[i] - best[outlet])
        erosion[i] = drop * Math.min(1, Math.sqrt(area[i]) / reachLength(grid, i, outlet))
      }
    }
    if (receiver[i] >= 0) flow[receiver[i]] += flow[i]
  }
  return { flow, receiver, erosion, order: order.subarray(0, tail) }
}

// Erosion, deposition and the remaining lake depth are positive metres.
export function drain(height: Float32Array, neighbors: Int32Array, area: Float32Array,
  terrain?: { ocean: Uint8Array, erodibility: Float32Array, moisture: Float32Array, grid?: ReturnType<typeof sphere> }) {
  const { flow, receiver, erosion, order } = route(height, neighbors, area, terrain?.ocean, terrain?.grid)
  // Catchment remains a geometric area. Use moisture-weighted discharge
  // for incision and transport so a wet headwater can feed a dry valley.
  const runoff = terrain ? new Float32Array(height.length) : flow
  if (terrain) {
    for (let k = order.length - 1; k >= 0; k--) {
      const i = order[k], j = receiver[i]
      runoff[i] += area[i] * (0.2 + 1.6 * terrain.moisture[i])
      if (j >= 0) runoff[j] += runoff[i]
    }
  }
  const grid = terrain?.grid
  const drift = grid ? bends(grid, height, terrain.erodibility, receiver, order, runoff) : new Float32Array(0)
  const side = (i: number, bank: number) => grid ? bankSide(grid, drift, i, bank) : 0
  const n = height.length
  const lakeDepth = new Float32Array(n)
  const depthBits = new Uint32Array(lakeDepth.buffer)
  function fill(i: number, j: number) {
    const depth = Math.max(0, height[j] + lakeDepth[j] - height[i])
    lakeDepth[i] = depth
    // Round up one float if rounding down would leave an uphill step.
    if (lakeDepth[i] < depth) depthBits[i]++
  }

  // Limit a single pass to a 60 m deposit, further constrained by local relief.
  const room = new Float32Array(n).fill(60)
  // One stream-power step from outlets uphill. A freshly cut channel
  // increases the fall available to its tributaries. Keep coarse cuts modest.
  for (let k = 0; k < order.length; k++) {
    const i = order[k],
      j = receiver[i]
    if (j < 0) continue
    if (erosion[i]) {
      const drop = erosion[i] + erosion[j]
      // Widen gentle banks draining into a much larger river. A steep
      // gorge or the main channel itself gets only vertical incision.
      const bank = receiver[j] < 0 ? 0 :
        smooth(16, 130, runoff[j] - runoff[i]) * smooth(140, 35, drop / Math.sqrt(area[i]))
      const lateral = bank ? bank * (1 + 0.9 * side(j, i)) : 0
      const power = (0.16 * Math.sqrt(runoff[i] / area[i]) + lateral) * (terrain?.erodibility[i] ?? 1)
      const cut = Math.min(300, (drop * power) / (1 + power))
      const before = height[i]
      height[i] -= cut
      erosion[i] = before - height[i]
    }

    // Propagate the new spill level upstream after cutting the outlet.
    fill(i, j)
    if (lakeDepth[i]) room[i] = Math.min(room[i], lakeDepth[i] * 0.85)
    // Leave at least a quarter of every tributary's fall open. This also
    // protects lake outlets, so settling cannot raise a dam downstream.
    room[j] = Math.min(room[j], 0.75 * (height[i] + lakeDepth[i] - height[j]))
  }

  const deposition = new Float32Array(n)
  const depositBits = new Uint32Array(deposition.buffer)
  const space = new Float64Array(9)
  // Spread large rivers' sediment over low banks, tapering at the edges.
  // Keep the fill target close to the channel on nearly level plains.
  function settle(i: number, sediment: number) {
    const width = smooth(8, 100, runoff[i])
    const rise = Math.min(4 + 56 * width, lakeDepth[i] || room[i] * 1.6 + 1)
    const count = width ? 9 : 1
    let volume = 0
    for (let d = 0; d < count; d++) {
      const b = d ? neighbors[i * 8 + d - 1] : i
      const bank = height[b] - height[i]
      const limit = Math.min(room[b], rise - bank)
      // Inside bends trap sediment. Keep each share within its free volume.
      const shelter = d && grid ? 0.55 - 0.45 * side(i, b) : 1
      const weight = !d ? 1 : bank < 0 ? 0 : width * (d <= 4 ? 1 : 0.5) * shelter
      space[d] = Math.max(0, limit - deposition[b]) * weight
      volume += space[d] * area[b]
    }
    if (!volume) return 0
    const fraction = Math.min(1, sediment / volume)
    let settled = 0
    for (let d = 0; d < count; d++) {
      const b = d ? neighbors[i * 8 + d - 1] : i
      const before = deposition[b]
      const target = Math.min(room[b], before + fraction * space[d])
      deposition[b] = target
      // Round down to stay within the sediment budget, even in a full lake.
      if (deposition[b] > target) depositBits[b]--
      settled += (deposition[b] - before) * area[b]
    }
    return settled
  }

  // Carry eroded volumes (metres × km²) downstream. Transport capacity
  // falls with channel grade and reaches zero in standing water.
  const load = new Float64Array(n)
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k],
      j = receiver[i]
    let carried = load[i] + area[i] * erosion[i]
    if (load[i] > 0) {
      const fall = j < 0 ? 0 : Math.max(0, height[i] - Math.max(0, height[j] + lakeDepth[j]))
      const length = grid && j >= 0 ? reachLength(grid, i, j) : Math.sqrt(area[i])
      const excess = Math.max(0, load[i] - (0.55 * runoff[i] * fall) / length)
      const bend = grid ? Math.hypot(drift[3 * i], drift[3 * i + 1], drift[3 * i + 2]) : 0
      // Even below capacity, slower flow inside a bend can build a bar.
      const offer = lakeDepth[i] ? load[i] : 0.3 * excess + 0.1 * bend * (load[i] - excess)
      if (offer > 0) carried -= settle(i, offer)
    }
    // Unsettled load reaching sea level leaves the land budget.
    if (j >= 0) load[j] += carried
    load[i] = carried
  }
  for (const i of order) height[i] += deposition[i]
  // Incision can open a lower outlet across a divide. Re-route over the
  // finished bed before filling lakes and displaying the river network.
  const final = route(height, neighbors, area, terrain?.ocean, terrain?.grid)
  lakeDepth.fill(0)
  for (const i of final.order) {
    if (final.receiver[i] >= 0) fill(i, final.receiver[i])
  }
  // These volumes belong to the network that actually carried them.
  return { order: final.order, flow: final.flow, receiver: final.receiver, erosion, deposition, lakeDepth,
    drift, sedimentOut: load, sedimentReceiver: receiver, sedimentCatchment: flow }
}
