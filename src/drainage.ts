// Route runoff over a closed globe. Flow is contributing land area in km².
// Both erosion and lake depth are positive metres relative to the carved bed.
// The eight neighbors per cell list the four cardinal directions first.
export function drain(height: Float32Array, neighbors: Int32Array, area: Float32Array) {
  const n = height.length
  const flow = new Float32Array(n)
  const receiver = new Int32Array(n).fill(-1)
  const erosion = new Float32Array(n)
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

  // Seed Priority-Flood at the shores. Use sea level, regardless of ocean depth.
  // Until incision, erosion holds the steepest drop per cell width.
  for (let i = 0; i < n; i++) {
    if (height[i] <= 0) continue
    for (let d = 0; d < 8; d++) {
      const j = neighbors[8 * i + d]
      if (height[j] > 0) continue
      receiver[i] = j
      flow[i] = area[i]
      erosion[i] = height[i] * (d < 4 ? 1 : Math.SQRT1_2)
      push(i)
      break
    }
  }
  // On a dry planet the deepest basin is the outlet.
  if (!size && height[0] > 0) {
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
      for (let d = 0; d < 8; d++) {
        const j = neighbors[8 * i + d]
        if (height[j] <= 0) continue
        const drop = (height[j] - level) * (d < 4 ? 1 : Math.SQRT1_2)
        if (!flow[j]) {
          flow[j] = area[j]
          receiver[j] = i
          if (drop > 0) push(j)
          else order[tail++] = j
        }
        if (drop > erosion[j]) {
          erosion[j] = drop
          receiver[j] = i
        }
      }
    }
  }

  for (let k = tail - 1; k >= 0; k--) {
    const i = order[k]
    if (receiver[i] >= 0) flow[receiver[i]] += flow[i]
  }
  const lakeDepth = new Float32Array(n)
  const depthBits = new Uint32Array(lakeDepth.buffer)
  // One stream-power step from outlets uphill. A freshly cut channel
  // increases the fall available to its tributaries. Keep coarse cuts modest.
  for (let k = 0; k < tail; k++) {
    const i = order[k],
      j = receiver[i]
    if (j < 0) continue
    if (erosion[i]) {
      const power = 0.16 * Math.sqrt(flow[i] / area[i])
      const drop = erosion[i] + erosion[j]
      const cut = Math.min(300, (drop * power) / (1 + power))
      height[i] -= cut
      erosion[i] = cut
    }

    // Propagate the new spill level upstream after cutting the outlet.
    const depth = height[j] + lakeDepth[j] - height[i]
    if (depth <= 0) continue
    lakeDepth[i] = depth
    // Round up one float if rounding down would leave an uphill step.
    if (lakeDepth[i] < depth) depthBits[i]++
  }
  return { flow, receiver, erosion, lakeDepth }
}
