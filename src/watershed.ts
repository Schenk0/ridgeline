import { clamp, gx, gz, hash, mix, noise, smooth } from './noise.ts'

// Work in a warped drainage coordinate system. A valley can cross any
// number of streamed pages without either page having to own its source.
const spacing = 3200
const catchment = 20480
const minimumFlow = 1.14
export function river(z: number, seed: number, basin = 0) {
  const s = hash(seed, basin, 12345)
  return (
    basin * catchment +
    2600 * noise(z, 2713, 7200, s) +
    470 * noise(z, 211, 1830, s + 1) +
    88 * noise(z, 623, 560, s + 2)
  )
}

// Rotate the large features independently. Shallow shelves, island chains
// and deeply indented ranges all use the same zero contour.
function continent(u: number, v: number, seed: number) {
  return (
    0.125 +
    0.72 * noise(u + 14500, v - 13480, 35300, seed + 254) +
    0.29 * noise(0.8 * u - 0.6 * v + 2281, 0.6 * u + 0.8 * v + 7553, 12300, seed + 179) +
    0.112 * noise(u - 1700, v + 547, 3650, seed + 181)
  )
}

type Node = {
  i: number
  j: number
  u: number
  v: number
  level: number
  trunk: boolean
  rain: number
  flow: number | undefined
  bends: Bends | undefined
}
type Reach = {
  a: Node
  b: Node
  radius: number
  head: boolean
  lake: number
}

// Each tributary has one outlet. Store the centreline in its own frame,
// with stations along the downstream axis and offsets across the valley.
type Bends = { step: number; offset: Float32Array; curvature: Float32Array }

function centreline(
  a: Node,
  b: Node,
  incoming: Node | undefined,
  downstream: Node,
  radius: number,
  seed: number,
) {
  const du = b.u - a.u,
    dv = b.v - a.v
  const length = Math.hypot(du, dv)
  // The angle bisector is the same from either side of a junction. Cap
  // extreme reversals so the river cannot fold back across its own valley.
  function tangent(x: number, z: number) {
    const denom = length * Math.hypot(x, z) + du * x + dv * z
    return denom > 0 ? clamp((du * z - dv * x) / denom, -1.8, 1.8) : 0
  }
  const start = incoming ? tangent(a.u - incoming.u, a.v - incoming.v) : 0
  const end = tangent(downstream.u - b.u, downstream.v - b.v)
  const width = Math.max(66, 2 * radius)
  const transition = Math.min(0.42 * length, 8 * width)
  const turn = (s: number) => s * Math.max(0, 1 - s / transition) ** 2
  // Wavelength scales with channel width. Gentle alluvial reaches
  // have room to migrate laterally, steep headwaters have less.
  const grade = (a.level - b.level) / length
  const amplitude = width * (1.65 - 1.18 * smooth(0, 0.06, grade))
  const code = hash(a.i, a.j, seed + 233)
  const wavelength = width * (10 + (4 * (code >>> 16)) / 65536)
  const count = Math.ceil(length / 44)
  const step = length / count
  const offset = new Float32Array(count + 1)
  for (let i = 1; i < count; i++) {
    const s = i * step
    const fade = smooth(0.28, 1.13, Math.min(s, length - s) / transition)
    // Let the drowned valley define the last stretch into the estuary.
    const inland = smooth(3, 56, mix(a.level, b.level, s / length))
    const wander = noise(s, 453, wavelength * 0.54, code) + 0.71 * noise(s, 969, wavelength, code + 1)
    offset[i] = start * turn(s) - end * turn(length - s) + fade * inland * amplitude * wander
  }
  // Signed curvature over about one channel width. Normalize by the
  // radius of a developed bend (typically two to three channel widths).
  const curvature = new Float32Array(count + 1)
  for (let i = 2; i < count - 1; i++) {
    const slope = (offset[i + 2] - offset[i - 2]) / (4 * step)
    const second = (offset[i + 2] + offset[i - 2] - 2 * offset[i]) / (4 * step * step)
    curvature[i] = clamp((2.5 * width * second) / (1 + slope * slope) ** 1.5, -1, 1)
  }
  return { step, offset, curvature }
}

// Project onto the nearest part of the curved centreline, so the river
// keeps its width through a bend. Stations beyond the current distance
// cannot be closer, even on a tight turn.
function bankDistance({ step, offset }: Bends, along: number, across: number) {
  const last = offset.length - 1
  const station = clamp(Math.round(along / step), 0, last)
  let best = (along - station * step) ** 2 + (across - offset[station]) ** 2
  for (let direction = -1; direction <= 1; direction += 2) {
    for (let i = station; i + direction >= 0 && i + direction <= last; i += direction) {
      const x = along - i * step
      if (i !== station && x * x >= best) break
      const y = across - offset[i]
      const dx = step * direction,
        dy = offset[i + direction] - offset[i]
      const t = clamp((x * dx + y * dy) / (dx * dx + dy * dy))
      best = Math.min(best, (x - t * dx) ** 2 + (y - t * dy) ** 2)
    }
  }
  return Math.sqrt(best)
}

export function watershed(seed: number) {
  // Local minima of crustal resistance mark the long valleys. Translate
  // the coordinate system onto one of them for the initial guided route.
  const resistance = (i: number) => hash(i, 1, seed + 1783)
  let origin = 0
  for (let i = -5; i <= 5; i++) if (resistance(i) < resistance(origin)) origin = i
  function lowest(k: number) {
    let best = k
    for (let i = k - 3; i <= k + 3; i++) if (resistance(i) < resistance(best)) best = i
    return best
  }
  // Each step strictly decreases the unsigned resistance.
  while (lowest(origin) !== origin) origin = lowest(origin)
  const isTrunk = (i: number) => lowest(i + origin) === i + origin
  // Start at an inland stretch even when the seed places an ocean at
  // the coordinate origin. Translate the entire drainage field together.
  let latitude = 0
  for (let k = 1; k <= 64; k++) {
    if (
      Math.min(
        continent(0, latitude, seed),
        continent(0, latitude - spacing, seed),
        continent(0, latitude + spacing, seed),
      ) > 0.115
    )
      break
    latitude = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * spacing * 3
  }
  // Direct-mapped caches keep exploration bounded. Eviction changes only
  // the amount of work, never which upstream nodes feed a given reach.
  const nodes = new Array<Node>(128 * 128)
  const cells = new Array<{ i: number; j: number; rivers: Reach[] }>(64 * 64)
  const idx = (i: number, j: number) => (i & 127) + (j & 127) * 128

  function position(i: number, j: number) {
    return (j + (i & 1) * 0.5 + ((hash(i, j, seed + 189) & 65535) / 65536 - 0.5) * 0.56) * spacing
  }
  function node(i: number, j: number): Node {
    const key = idx(i, j)
    const old = nodes[key]
    if (old?.i === i && old.j === j) return old
    const code = hash(i, j, seed + 189)
    const trunk = isTrunk(i)
    const u = (i + (trunk ? 0 : (code / 4294967296 - 0.5) * 0.57)) * spacing
    const v = position(i, j)
    const coast = continent(u, v, seed)
    const rain = clamp(0.65 + noise(u + 4902, v - 8521, 12300, seed + 452), 0.08, 1.3)
    let level = 0
    if (coast > 0) {
      if (trunk) {
        // Graded from each estuary to its divide. A reach flattens near
        // sea level and steepens upstream, independent of page order.
        let steps = 1
        while (
          steps < 32 &&
          Math.min(
            continent(u, position(i, j - steps), seed),
            continent(u, position(i, j + steps), seed),
          ) > 0
        )
          steps++
        level = 2.45 * steps + 0.49 * steps * steps
      } else {
        const uplift = smooth(-0.42, 0.54, noise(u + 3587, v + 1643, 11600, seed + 664))
        level = coast * (144 + uplift * 405) + 21 * smooth(0, 0.1, coast)
      }
    }
    return (nodes[key] = { i, j, u, v, level, trunk, rain, flow: undefined, bends: undefined })
  }
  // A staggered grid has six neighbours and no crossing diagonals.
  function neighbours({ i, j }: Node) {
    const k = j + (i & 1) * 2 - 1
    return [
      node(i, j - 1),
      node(i, j + 1),
      node(i - 1, j),
      node(i + 1, j),
      node(i - 1, k),
      node(i + 1, k),
    ]
  }
  function outlet(a: Node) {
    let best = a
    let steepest = 0
    for (const b of neighbours(a)) {
      if (a.trunk && !b.trunk) continue
      const drop = a.level - b.level
      if (drop <= 0) continue
      const grade = drop / Math.sqrt((a.u - b.u) ** 2 + (a.v - b.v) ** 2)
      if (grade > steepest) {
        best = b
        steepest = grade
      }
    }
    return best
  }
  function discharge(a: Node, depth: number): number {
    let flow = a.rain
    if (depth)
      for (const b of neighbours(a))
        if (b.level > a.level && outlet(b) === a) flow += discharge(b, depth - 1)
    return flow
  }
  // Neighbouring cells share a channel. Only cache the complete flow,
  // since the upstream search stops at a different depth for each source.
  function flowAt(a: Node) {
    return (a.flow ??= discharge(a, 7))
  }
  function reaches(i: number, j: number) {
    const key = (i & 63) + (j & 63) * 64
    const old = cells[key]
    if (old?.i === i && old.j === j) return old.rivers
    const rivers: Reach[] = []
    for (let x = i - 2; x <= i + 3; x++)
      for (let y = j - 3; y <= j + 3; y++) {
        const a = node(x, y)
        if (!a.level) continue
        const b = outlet(a)
        const sink = a === b

        const area = flowAt(a)
        const lake = sink && !a.trunk ? clamp(174 * Math.sqrt(area), 130, 890) : 0
        if (!a.trunk && area < minimumFlow && !lake) continue
        let incoming: Node | undefined
        let largest = minimumFlow
        if (!a.trunk && !sink)
          for (const n of neighbours(a)) {
            if (n.level <= a.level || outlet(n) !== a) continue
            const flow = flowAt(n)
            if (flow >= largest) {
              incoming = n
              largest = flow
            }
          }
        const head = !a.trunk && !sink && !incoming
        const radius = a.trunk ? 36 + Math.min(48, area * 2.7) : 23 + Math.min(44, Math.sqrt(area) * 4.3)
        if (!a.trunk && !sink) a.bends ??= centreline(a, b, incoming, outlet(b), radius, seed)
        function add(end: Node) {
          // Reject segments whose valley cannot influence this cell.
          const margin = 2400 + 1.5 * lake
          if (
            Math.max(a.u, end.u) < i * spacing - margin ||
            Math.min(a.u, end.u) > (i + 1) * spacing + margin ||
            Math.max(a.v, end.v) < j * spacing - margin ||
            Math.min(a.v, end.v) > (j + 1) * spacing + margin
          )
            return
          rivers.push({ a, b: end, radius, head, lake })
        }
        if (a.trunk) {
          // Keep both sides of the divide; duplicate equal-height edges
          // are owned by the node at the smaller row.
          for (const y2 of [y - 1, y + 1]) {
            const end = node(x, y2)
            if (end.level < a.level || (end.level === a.level && y2 > y)) add(end)
          }
        } else add(b)
      }
    cells[key] = { i, j, rivers }
    return rivers
  }

  function deflection(u: number, x: number, z: number, wiggle: number) {
    const weight = smooth(0, 4100, Math.abs(u - Math.round(u / catchment) * catchment))
    return (
      weight * (1320 * noise(x, z, 5390, seed + 198) + 348 * noise(x, z, 1730, seed + 196) + 57 * wiggle)
    )
  }

  // Trunks follow the large-scale coordinate warp itself. Estimate their
  // centre by undoing that warp once, ignoring small bank irregularities.
  function trunkX(u: number, z: number) {
    const axis = Math.floor(u / catchment)
    const left = river(z, seed, axis)
    const t = smooth(3000, catchment - 3000, u - axis * catchment)
    if (u === axis * catchment) return left
    const x = u - axis * catchment + mix(left, river(z, seed, axis + 1) - catchment, t)
    return x - deflection(u, x, z, 0)
  }
  // All samples across the same row of a trunk share its curvature.
  let bendU = NaN,
    bendZ = NaN,
    curvature = 0
  function trunkCurvature(u: number, z: number) {
    if (bendU !== u || bendZ !== z) {
      bendU = u
      bendZ = z
      const step = 180
      const prev = trunkX(u, z - step),
        next = trunkX(u, z + step)
      const slope = (next - prev) / (2 * step)
      curvature = (prev + next - 2 * trunkX(u, z)) / (step * step * (1 + slope * slope) ** 1.5)
    }
    return curvature
  }

  let lastZ = NaN,
    lastAxis = NaN,
    left = 0,
    right = 0
  return function drainage(x: number, z: number) {
    const axis = Math.floor(x / catchment)
    if (z !== lastZ || axis !== lastAxis) {
      lastZ = z
      lastAxis = axis
      left = river(z, seed, axis) - axis * catchment
      const next = axis + 1
      right = river(z, seed, next) - next * catchment
    }
    const offset = x - axis * catchment
    const warp = mix(left, right, smooth(3000, catchment - 3000, offset))
    const u = x - warp
    const v =
      z + latitude + 506 * noise(x + 192, z, 2940, seed + 183) + 81 * noise(x, z - 521, 720, seed + 184)
    const wiggle = noise(u + 240, v - 30, 465, seed + 195)
    const p = u + deflection(u, x, z, wiggle)
    const q = v + 29 * noise(x, z, 255, seed + 197)
    const flood = noise(u + 829, v - 1940, 1580, seed + 201)
    const reach = 1 + 0.44 * wiggle + 0.72 * flood
    let distance = 1850,
      enclosed = 0,
      water = 0,
      bend = 0,
      lake = 0,
      weight = 0,
      lakeBank = Infinity,
      streamBank = Infinity,
      lakeApron = Infinity,
      lakeLevel = 0
    const list = reaches(Math.floor(p / spacing), Math.floor(q / spacing))
    for (let k = 0; k < list.length; k++) {
      const { a, b, radius, head, lake: pool } = list[k]
      const du = b.u - a.u,
        dv = b.v - a.v
      const f = pool ? 0 : clamp(((p - a.u) * du + (q - a.v) * dv) / (du * du + dv * dv))
      const dx = p - a.u - f * du,
        dz = q - a.v - f * dv
      let r = Math.max(a.trunk ? 39 : 33, radius * reach)
      if (head) r *= smooth(0.09, 0.43, f)
      if (pool) {
        // Elongate each basin along its own strike. The same warped
        // coordinates carry the inflows right through the water's edge.
        const axis = hash(a.i, a.j, seed + 341) & 255
        const across = dx * gx[axis] + dz * gz[axis]
        const along = dz * gx[axis] - dx * gz[axis]
        // Flood the low gaps between tilted ribs. A ridge can separate a
        // side arm from the open lake, but the centre stays submerged.
        const ribs = noise(across + 81 * wiggle, along * 0.49, 157, seed + 208)
        const bays = noise(across - 34 * ribs, along, 336, seed + 209)
        r =
          pool * clamp(1.19 + 0.34 * wiggle + 0.36 * flood + 0.34 * bays + 0.23 * ribs, 0.52, 1.75) -
          (Math.sqrt(across * across + pool * pool * 0.026) - pool * 0.16) * (0.5 + 0.66 * a.rain)
      }
      // Smooth the gradient into a junction so incoming streams meet
      // at a common height. Keep closed lakes level to the shoreline.
      const level = mix(a.level, b.level, a.trunk ? f : smooth(0.04, 0.96, f))
      // Streams spread into distributaries on the lowest coastal flats.
      const delta = a.trunk ? (1 - smooth(0, 13, level)) * smooth(0.05, 0.4, flood + 0.24 * wiggle) : 0
      let radial = Math.sqrt(dx * dx + dz * dz),
        bar = 0
      if (a.trunk && radial < r + 170) {
        const turn = clamp(trunkCurvature(a.u, z) * 5 * r, -1, 1)
        bar = turn * clamp(dx / r, -1, 1) * (1 - delta) * (1 - smooth(44, 170, radial - r))
      } else if (a.bends && radial < 450) {
        const { step, offset, curvature } = a.bends
        const length = step * (offset.length - 1)
        const along = ((p - a.u) * du + (q - a.v) * dv) / length
        const across = (dz * du - dx * dv) / length
        const channel = bankDistance(a.bends, along, across)
        radial = mix(channel, radial, smooth(205, 450, radial))
        if (radial < r + 170 && r > 0) {
          const index = f * (offset.length - 1)
          const i = Math.min(Math.floor(index), offset.length - 2)
          const lateral = across - mix(offset[i], offset[i + 1], index - i)
          const turn = mix(curvature[i], curvature[i + 1], index - i)
          bar = turn * clamp(lateral / r, -1, 1) * (1 - smooth(44, 170, radial - r)) * smooth(0, 20, r)
        }
      }
      let bank = radial - r
      // The warped lake radius changes faster than horizontal distance.
      // Broaden the cross section here so coves do not grow a rim of cliffs.
      if (pool) bank *= 0.39 + 0.61 * smooth(0, 510, Math.abs(bank))
      if (delta > 0) {
        const braid = Math.sqrt((dx - (130 + 182 * flood + 86 * wiggle) * delta) ** 2 + dz * dz) - 42
        bank = Math.min(bank, braid)
      }
      // Tributaries approach the pool along their grade. Do not bend
      // their water surface up and down as they pass individual coves.
      const apron = radial - 1.75 * pool
      if (pool && apron < lakeApron) {
        lakeApron = apron
        lakeLevel = level
      }
      if (pool) lakeBank = Math.min(lakeBank, bank)
      const d = head ? Math.max(bank, 56 - f * 430) : bank
      if (!pool) streamBank = Math.min(streamBank, d)
      // Blend grades across confluences and divides. The support fades
      // fully before a neighbouring reach leaves the spatial bin.
      const separation = Math.max(0, pool ? apron : d)
      const influence = (Math.max(0, 1 - separation / 1850) / (101 + separation)) ** 3
      if (b.level > 0) enclosed += influence
      weight += influence
      water += influence * level
      bend += influence * bar
      if (d < distance) {
        distance = d
        lake = pool
      }
    }
    // Tributary mouths widen into drowned valleys. Round the intersection
    // of the two banks without changing the level of the receiving lake.
    if (lakeBank < 160 && streamBank < 160) {
      const overlap = Math.max(0, 1 - Math.abs(lakeBank - streamBank) / 86)
      distance -= 21.5 * overlap * overlap * (1 - smooth(35, 160, Math.max(lakeBank, streamBank)))
    }
    const grade = weight ? water / weight : 0
    return {
      u,
      v,
      distance,
      water: mix(lakeLevel, grade, smooth(96, 555, lakeApron)),
      enclosed: weight ? enclosed / weight : 0,
      bend: bend ? (bend / weight) * smooth(0, 130, lakeBank) : 0,
      lake,
      lakeBank,
      coast: continent(u, v, seed),
    }
  }
}
