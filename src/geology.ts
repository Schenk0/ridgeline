import { drain } from './drainage.ts'
import { carveIce, localRelief, oceanMask, remnants } from './landforms.ts'
import { clamp, hash, mix, random, smooth, tau } from './noise.ts'
import { rainShadow } from './orography.ts'
import { cellAt, radius, sphere } from './sphere.ts'

type Grid = ReturnType<typeof sphere>
export type Vector = [number, number, number]
export type Planet = ReturnType<typeof generatePlanet>

// A plate rotates around an Euler pole. Its angular velocity includes the
// radius factor here so the result is in relative surface speed units.
export function velocity([a, b, c]: Vector, x: number, y: number, z: number): Vector {
  return [b * z - c * y, c * x - a * z, a * y - b * x]
}

function platesFor(seed: number) {
  const rand = random(hash(seed, 0, 17))
  const count = 18 + Math.floor(7 * rand())
  function direction(y: number, phi: number, scale = 1): Vector {
    const r = Math.sqrt(1 - y * y) * scale
    return [r * Math.cos(phi), scale * y, r * Math.sin(phi)]
  }
  const phase = rand() * tau
  return Array.from({ length: count }, (_, i) => ({
    center: direction(2 * (i + rand()) / count - 1, phase + i * 2.39996323 + 0.88 * (rand() - 0.5)),
    rotation: direction(2 * rand() - 1, tau * rand(), 0.32 + rand() * 0.84),
    // A buoyancy tie-breaker when two oceanic margins meet.
    density: rand(),
  }))
}

// Sample the same lattice in 3D across face edges and poles.
function noise3(x: number, y: number, z: number, frequency: number, seed: number) {
  x *= frequency
  y *= frequency
  z *= frequency
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z)
  const u = smooth(0, 1, x - i), v = smooth(0, 1, y - j), w = smooth(0, 1, z - k)
  function plane(layer: number) {
    const s = seed ^ Math.imul(layer, 0x4cf5ad43)
    return mix(
      mix(hash(i, j, s), hash(i + 1, j, s), u),
      mix(hash(i, j + 1, s), hash(i + 1, j + 1, s), u),
      v,
    )
  }
  return mix(plane(k), plane(k + 1), w) / 2147483648 - 1
}

// The map shows the dominant unit. The simulation blends through contacts.
export const rock = { sediment: 0, folded: 1, sandstone: 2, limestone: 3, volcanic: 4, basement: 5 } as const
export const rockTypes = ['Soft sediment', 'Folded beds', 'Sandstone cap', 'Limestone', 'Volcanic rock', 'Crystalline']
export const contact = {
  interior: 0, collision: 1, subduction: 2, arc: 3, rift: 4, ridge: 5, transform: 6,
} as const

// Interactions depend on the crust on *both* sides. Positive opening is
// divergence. Transform is a map label for motion within 20° of the strike.
export function boundary(opening: number, shear: number, landA: boolean, landB: boolean, continental: boolean) {
  if (Math.abs(opening) <= 0.364 * Math.abs(shear)) return contact.transform
  if (opening > 0) return continental ? contact.rift : contact.ridge
  return landA && landB ? contact.collision : landA || landB ? contact.subduction : contact.arc
}

// Cross-sections in km, vertical displacement in metres. The sinking side
// has a trench. A broken chain of peaks rises behind the opposite margin.
export function displacement(kind: number, speed: number, d: number, overriding: boolean, rough: number) {
  const band = (center: number, width: number) => Math.exp(-(((d - center) / width) ** 2))
  const strength = smooth(0.06, 1.21, speed)
  switch (kind) {
    case contact.collision:
      return strength * (1950 * band(0, 26) + (2090 + 1500 * rough) * band(0, 12))
    case contact.subduction:
    case contact.arc: {
      const arc = kind === contact.subduction ? 3180 : 4410
      return strength * ((overriding ? Math.max(0, arc + 2450 * rough) * band(13, 8) : 0) - 1860 * band(0, 5.2))
    }
    case contact.rift:
      return strength * (680 * band(8, 6) - 1100 * band(0, 4))
    case contact.ridge:
      return strength * (1560 * band(0, 20) + 420 * band(0, 6))
    default:
      return 0
  }
}

export function generatePlanet(seed: number, grid = sphere(320)) {
  const { x, y, z, neighbors, area, size } = grid
  const n = x.length
  const field = () => new Float32Array(n)
  const plates = platesFor(seed)
  const plate = new Uint8Array(n), other = new Uint8Array(n), kind = new Uint8Array(n)
  const crust = field(), base = field(), rough = field(), moisture = field(), caprock = field()
  const bedrock = new Uint8Array(n), soluble = field(), erodibility = field()
  const distance = field(), uplift = field(), opening = field(), shear = field()
  const wx = field(), wy = field(), wz = field(), strata = field()
  for (let i = 0; i < n; i++) {
    const noise = (frequency: number, offset: number) => noise3(x[i], y[i], z[i], frequency, seed + offset)
    const warp = (k: number) => 0.085 * noise(5, k) + 0.017 * noise(14, k + 1) + 0.003 * noise(38, k + 2)
    const a = wx[i] = x[i] + warp(100)
    const b = wy[i] = y[i] + warp(103)
    const c = wz[i] = z[i] + warp(106)
    let first = -Infinity, second = -Infinity
    for (let j = 0; j < plates.length; j++) {
      const p = plates[j].center
      const score = a * p[0] + b * p[1] + c * p[2]
      if (score > first) {
        second = first
        first = score
        other[i] = plate[i]
        plate[i] = j
      } else if (score > second) {
        second = score
        other[i] = j
      }
    }
    distance[i] = first - second

    // Inherited continental crust can extend across a plate margin. Broad
    // shelves, rough coasts and old inland hills persist without active uplift.
    const interior = noise3(a, b, c, 2.55, seed + 9) + 0.45 * noise(6, 10)
    const continent = interior + 0.24 * noise(12, 11) + 0.13 * noise(26, 12)
      + 0.065 * noise(53, 13) + 0.035 * noise(110, 14)
    crust[i] = smooth(-0.19, 0.19, continent)
    const folds = 0.56 * noise(19, 23) + 0.3 * noise(42, 24) + 0.14 * noise(90, 25)
    rough[i] = 0.62 * noise(25, 16) + 0.38 * noise(56, 17) + 0.4 - 1.6 * Math.abs(folds)
    const seafloor = -4030 + 570 * noise(4, 20) + 240 * folds
    const shelf = -180 + 500 * (continent - 0.04) + 130 * folds

    // Sample the rock column at the depth exposed by folding. Layers
    // vary faster with depth than along the belt, and can pinch out.
    const belt = smooth(0.01, 0.68, noise(4, 26) + 0.26 * noise(9, 27))
    const fold = noise(2.8, 34) + 0.075 * noise(7, 35) + 0.024 * noise(15, 44)
    const beds = noise3(22 * fold, 6 * a + 4 * c, 7 * b - 3 * c, 1, seed + 45)
    const ribs = smooth(-0.49, 0.55, beds + 0.23 * rough[i])
    const highland = noise(3, 29)
    const platform = 145 + 210 * noise(2, 22) + 560 * smooth(0.08, 0.72, highland)
    // An old sedimentary platform can carry resistant sandstone or more
    // soluble carbonate beds. Joints and water attack these differently.
    const cap = caprock[i] = smooth(0.24, 0.62, highland) * smooth(0.18, 0.43, continent)
    const carbonate = soluble[i] = smooth(-0.15, 0.24, noise(4, 36))
    // A few metres of old floodplain relief steer runoff across very
    // shallow grades without covering the plains in short steep hills.
    const alluvium = 5 * noise(66, 42) + 1.8 * noise(142, 43)
    const plain = platform + 140 * interior + 18 * noise(8, 28) + 9 * folds + (1 - belt) * alluvium
    // Older platforms retain broad warping, even where today's climate
    // is too dry for much weathering. Leave low alluvial plains gentle.
    const plateau = 820 + 180 * noise(5, 46) + 100 * noise(15, 47) + 64 * folds
    const inland = plain + plateau * cap + belt * (1 - 0.8 * cap) * (435 + 310 * ribs + 220 * rough[i] + 85 * folds)
    // Outside the high belts, patches of the folded strata survive as
    // lower ridges. Broad sediment-filled basins bury the old beds entirely.
    const exposure = noise(7, 52) + 0.28 * noise(16, 53)
    const exposed = smooth(0.04, 0.27, exposure) * (1 - cap) * (1 - belt) * smooth(0.13, 0.39, continent)
    const spine = noise3(9 * fold, 10 * a + 8 * c, 10 * b - 5 * c, 1, seed + 54)
    const crest = 1 - smooth(0.04, 0.46, Math.abs(spine + 0.31 * folds))
    strata[i] = exposed * (120 + 470 * crest + 95 * ribs)
    // Older mountain belts run across today's plate interiors. A broad
    // shoulder flanks a broken crest above the low sedimentary platform.
    // The drainage pass below cuts gaps through both along inherited valleys.
    const axis = noise3(a, b, c, 16, seed + 60) + 0.17 * noise(28, 56)
    const shoulder = 1 - smooth(0, 0.22, Math.abs(axis))
    const summit = 1 - smooth(0, 0.11, Math.abs(axis + 0.053 * rough[i]))
    const range = 0.5 * (shoulder + summit) * (1 - 0.8 * cap) * smooth(0.1, 0.33, continent)
    strata[i] += range * (2800 + 860 * ribs + 1300 * rough[i] + 950 * noise(17, 57))
    bedrock[i] = cap > 0.5 ? (carbonate > 0.5 ? rock.limestone : rock.sandstone)
      : belt > 0.35 ? rock.folded : rock.sediment
    erodibility[i] = mix(mix(1.45, 1.2 - 0.82 * ribs, belt), 0.38 + 0.42 * carbonate, cap)
    base[i] = mix(mix(seafloor, shelf, smooth(-0.23, 0.04, continent)), inland, smooth(0.09, 0.41, continent))
    moisture[i] = clamp(0.64 - 0.46 * Math.exp(-(((Math.abs(y[i]) - 0.45) / 0.19) ** 2))
      + 0.5 * noise(4, 31) + 0.25 * noise(12, 32) + 0.11 * noise(40, 33))
  }

  // Measure motion only at contacts, then spread each side's profile
  // inland. The same margin determines the line, trench and volcanic arc.
  const source = new Int32Array(n).fill(-1)
  const queue = new Int32Array(n)
  const overriding = new Uint8Array(n)
  let tail = 0
  for (let i = 0; i < n; i++) {
    const l = neighbors[i * 8], r = neighbors[i * 8 + 1], u = neighbors[i * 8 + 2], v = neighbors[i * 8 + 3]
    if (plate[l] === plate[i] && plate[r] === plate[i] && plate[u] === plate[i] && plate[v] === plate[i]) continue
    const a = plates[plate[i]], b = plates[other[i]]
    const ax = b.center[0] - a.center[0], ay = b.center[1] - a.center[1], az = b.center[2] - a.center[2]
    const score = (j: number) => wx[j] * ax + wy[j] * ay + wz[j] * az
    // The local gradient of the difference in warped Voronoi scores
    // points across the boundary from plate A toward plate B.
    const dx = x[r] - x[l], dy = y[r] - y[l], dz = z[r] - z[l]
    const ex = x[v] - x[u], ey = y[v] - y[u], ez = z[v] - z[u]
    const dd = dx * dx + dy * dy + dz * dz, ee = ex * ex + ey * ey + ez * ez
    const de = dx * ex + dy * ey + dz * ez
    const ds = score(r) - score(l), es = score(v) - score(u)
    const m = (ds * ee - es * de) / (dd * ee - de * de)
    const t = (es * dd - ds * de) / (dd * ee - de * de)
    let nx = dx * m + ex * t, ny = dy * m + ey * t, nz = dz * m + ez * t
    const len = Math.max(1e-6, Math.sqrt(nx * nx + ny * ny + nz * nz))
    nx /= len
    ny /= len
    nz /= len
    const d = Math.min(2 / size, distance[i] / len)
    const px = x[i] + nx * d, py = y[i] + ny * d, pz = z[i] + nz * d
    const va = velocity(a.rotation, px, py, pz), vb = velocity(b.rotation, px, py, pz)
    const vx = vb[0] - va[0], vy = vb[1] - va[1], vz = vb[2] - va[2]
    opening[i] = vx * nx + vy * ny + vz * nz
    shear[i] = Math.abs(vx * (py * nz - pz * ny) + vy * (pz * nx - px * nz) + vz * (px * ny - py * nx))
    const land = (k: number) => crust[cellAt(size, px + nx * k, py + ny * k, pz + nz * k)] > 0.5
    const landA = land(-12 / radius), landB = land(12 / radius)
    kind[i] = boundary(opening[i], shear[i], landA, landB, land(0))
    overriding[i] = Number(landA || (!landB && a.density < b.density))
    distance[i] = d * radius
    source[i] = i
    queue[tail++] = i
  }

  // Propagate the closest known contact through each plate. Use chord
  // length rather than counting steps on the nonuniform cubemap.
  for (let k = 0; k < tail; k++) {
    const i = queue[k]
    let best = source[i]
    if (best !== i) {
      let min = Infinity
      for (let j = 0; j < 8; j++) {
        const neighbor = neighbors[8 * i + j], b = source[neighbor]
        if (plate[neighbor] !== plate[i] || b < 0) continue
        const d = Math.sqrt((x[i] - x[b]) ** 2 + (y[i] - y[b]) ** 2 + (z[i] - z[b]) ** 2)
        const km = radius * d + distance[b]
        if (km < min) {
          min = km
          best = b
        }
      }
      source[i] = best
      distance[i] = min
      kind[i] = kind[best]
      other[i] = other[best]
      opening[i] = opening[best]
      shear[i] = shear[best]
    }
    const d = distance[i]
    if (d > 54) continue
    // Vary the width of the deforming belt and how much plate motion
    // becomes relief. Use continuous fields so segments blend together.
    const spread = noise3(x[i], y[i], z[i], 11, seed + 48)
    const coupling = noise3(wx[i], wy[i], wz[i], 8, seed + 49)
    let across = d * (1 + 0.32 * spread)
    let relief = 0.9 + 0.28 * coupling
    if (kind[i] === contact.rift) {
      // The steep border fault can switch sides between basins.
      const segment = noise3(x[best], y[best], z[best], 8, seed + 41)
      const side = plate[i] < other[i] ? 1 : -1
      const tilt = segment * side
      // The active valley steps between overlapping faults within the belt.
      const offset = noise3(x[i], y[i], z[i], 20, seed + 50)
      across = Math.abs(across + side * 6 * offset) * (1 + 0.5 * tilt)
      relief *= 0.33 + 0.86 * Math.abs(segment) + 0.2 * tilt
    } else if (kind[i] === contact.arc && overriding[best]) {
      // Volcanism clusters on parts of the upper plate. Leave gaps along
      // the arc without changing the boundary or the sinking side.
      const activity = noise3(wx[i], wy[i], wz[i], 19, seed + 51)
      relief *= 1 + 0.54 * activity * smooth(3, 10, d)
    }
    uplift[i] = relief * (1 - smooth(40, 54, d)) * displacement(kind[i], Math.abs(opening[i]), across, !!overriding[best], rough[i])
    for (let j = 0; j < 8; j++) {
      const neighbor = neighbors[8 * i + j]
      if (source[neighbor] >= 0 || plate[neighbor] !== plate[i]) continue
      source[neighbor] = best
      queue[tail++] = neighbor
    }
  }
  for (let i = 0; i < n; i++) if (source[i] < 0) distance[i] = 60

  const height = field()
  // Feather the ends of belts at triple junctions and changes of crust.
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < n; i++) {
      let sum = 0
      for (let k = 0; k < 8; k++) sum += uplift[neighbors[i * 8 + k]]
      height[i] = 0.25 * uplift[i] + 0.09375 * sum
    }
    uplift.set(height)
  }
  for (let i = 0; i < n; i++) {
    // Taper small-scale crags where uplift dies away into the foreland.
    if (uplift[i] > 0) uplift[i] *= 1 + 0.3 * rough[i] * smooth(100, 1100, uplift[i])
    // Newly emplaced volcanic rock covers older strata along the arc.
    if (kind[i] === contact.arc || kind[i] === contact.subduction) {
      const cover = smooth(150, 1000, uplift[i])
      if (cover > 0.5) bedrock[i] = rock.volcanic
      erodibility[i] = mix(erodibility[i], 0.55, cover)
      caprock[i] *= 1 - cover
    } else {
      // Assume uplift and denudation exposed old crystalline rock where
      // the sedimentary cover was thin. Thick platform beds survive longer.
      const exposure = smooth(520, 1600, uplift[i] - 1600 * caprock[i])
      if (exposure > 0.5) bedrock[i] = rock.basement
      erodibility[i] = mix(erodibility[i], 0.42, exposure)
      caprock[i] *= 1 - exposure
    }
    height[i] = base[i] + uplift[i]
    strata[i] *= smooth(0, 130, height[i]) * (1 - smooth(130, 570, Math.abs(uplift[i])))
  }
  remnants(grid, height, strata)
  for (let i = 0; i < n; i++) {
    if (!strata[i]) continue
    base[i] += strata[i]
    height[i] = base[i] + uplift[i]
    const resistance = smooth(65, 265, strata[i])
    erodibility[i] = mix(erodibility[i], 0.62, resistance)
    if (resistance > 0.5) bedrock[i] = rock.folded
  }

  rainShadow(grid, height, moisture)
  const weathering = field()
  for (let i = 0; i < n; i++) {
    if (!caprock[i] || height[i] <= 0) continue
    // Two families of joints form connected weak zones in wet uplands.
    const joint = (f: number, k: number) => Math.abs(noise3(wx[i], wy[i], wz[i], f, seed + k))
    const gap = Math.min(joint(13, 37), joint(18, 38))
    // A small inherited component represents earlier wet periods.
    const wet = 0.16 + 0.84 * smooth(0.15, 0.75, moisture[i])
    // Dissolution broadens fissures in limestone, isolating residual hills.
    // Resistant sandstone sheds blocks along a narrower set of fractures.
    const fracture = 1 - smooth(0.015, 0.19, gap)
    const solution = 1 - smooth(0.12, 0.4, gap)
    const loss = caprock[i] * wet * mix(710 * fracture, 920 * solution, soluble[i])
    weathering[i] = Math.min(0.7 * height[i], loss)
    height[i] -= weathering[i]
  }
  const glacial = carveIce(grid, height, moisture, erodibility)
  // Deep troughs can strip the remaining cover before rivers take over.
  for (let i = 0; i < n; i++) {
    if (bedrock[i] === rock.volcanic || !glacial[i]) continue
    const stripped = smooth(250, 800, glacial[i] - 1000 * caprock[i])
    if (stripped > 0.5) bedrock[i] = rock.basement
    erodibility[i] = mix(erodibility[i], 0.42, stripped)
  }
  const ocean = oceanMask(height, neighbors)
  const drainage = drain(height, neighbors, area, { ocean, moisture, erodibility, grid })
  const relief = localRelief(grid, height, drainage.lakeDepth)
  return { grid, seed, plates, plate, other, crust, base, moisture, distance, uplift, kind, opening, shear,
    height, bedrock, weathering, glacial, ocean, relief, ...drainage }
}
