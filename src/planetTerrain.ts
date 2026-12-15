import { direction, radiusM, transport, type Atlas } from './chart.ts'
import { waterDeficit } from './climate.ts'
import { rock, type Planet } from './geology.ts'
import { clamp, mix, random, smooth, tau } from './noise.ts'
import { mainTributaries, riverMap } from './riverSurface.ts'

// Bilinear lookup in the same cubemap as globe.ts. Neighbors are already
// connected across faces, including where crossing an edge swaps the axes.
function cubemap({ size: n, neighbors }: Planet['grid']) {
  let a = 0, b = 0, c = 0, d = 0, u = 0, v = 0, w = 0
  function locate(x: number, y: number, z: number) {
    const m = Math.max(Math.abs(x), Math.abs(y), Math.abs(z))
    const face = m === Math.abs(x) ? Number(x < 0) : m === Math.abs(y) ? 2 + Number(y < 0) : 4 + Number(z < 0)
    const s = face === 0 ? -z : face === 1 ? z : face === 5 ? -x : x
    const t = face === 2 ? z : face === 3 ? -z : -y
    const col = (s / m + 1) * n * 0.5, row = (t / m + 1) * n * 0.5
    const i = Math.min(n - 1, Math.floor(col)), j = Math.min(n - 1, Math.floor(row))
    const left = col < i + 0.5, top = row < j + 0.5
    const east = left ? 0 : 1, south = top ? 0 : 1
    a = (face * n + j) * n + i
    b = neighbors[8 * a + east]
    c = neighbors[8 * a + 2 + south]
    d = neighbors[8 * a + 4 + east + 2 * south]
    u = Math.abs(col - i - 0.5)
    v = Math.abs(row - j - 0.5)
    w = u * v
    // At a cube corner the missing diagonal is the mean of the three faces.
    if (d === b || d === c) {
      u -= w / 3
      v -= w / 3
      w = 0
    }
  }
  function get(field: ArrayLike<number>) {
    return field[a] * (1 - u - v + w) + field[b] * (u - w) + field[c] * (v - w) + field[d] * w
  }
  return { locate, get }
}

// Same seeded, periodic 3D lattice and octave rotation as the close view in
// landscape.ts. The sampling coordinates belong to the planet, never the tile.
function grain(seed: number) {
  const rand = random(seed)
  const data = new Uint8Array(64 ** 3 * 4)
  for (let i = 0; i < data.length; i++) data[i] = rand() * 256
  function noise(x: number, y: number, z: number, out: Float64Array) {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z)
    const u = smooth(0, 1, x - i), v = smooth(0, 1, y - j), w = smooth(0, 1, z - k)
    const a = (i & 63) * 4, b = ((i + 1) & 63) * 4
    const c = (j & 63) * 256, d = ((j + 1) & 63) * 256
    const e = (k & 63) * 16384, f = ((k + 1) & 63) * 16384
    for (let l = 0; l < out.length; l++) {
      const o = e + l, p = f + l
      out[l] = mix(
        mix(mix(data[o + c + a], data[o + c + b], u), mix(data[o + d + a], data[o + d + b], u), v),
        mix(mix(data[p + c + a], data[p + c + b], u), mix(data[p + d + a], data[p + d + b], u), v),
        w,
      ) / 127.5 - 1
    }
  }
  return { grain: data, noise }
}

function fields(world: Planet) {
  const { grid, height, lakeDepth, bedrock } = world
  // Extend the lake datum onto the shore so interpolation cannot tilt it.
  const depth = lakeDepth.slice()
  const cap = new Uint8Array(height.length), karst = cap.slice(), fold = cap.slice()
  const vents = new Float32Array(height.length)
  for (let i = 0; i < height.length; i++) {
    cap[i] = +(bedrock[i] === rock.sandstone)
    karst[i] = +(bedrock[i] === rock.limestone)
    fold[i] = +(bedrock[i] === rock.folded)
    let summit = bedrock[i] === rock.volcanic && height[i] > 1200
    let level = -16000
    for (let k = 0; k < 8; k++) {
      const j = grid.neighbors[i * 8 + k]
      if (height[j] >= height[i]) summit = false
      if (lakeDepth[j] > 0) level = Math.max(level, height[j] + lakeDepth[j] - height[i])
    }
    if (!depth[i]) depth[i] = Math.min(0, level)
    if (bedrock[i] === rock.volcanic) vents[i] = summit ? 1 : 0.5
  }
  return {
    ...cubemap(grid), depth, cap, karst, fold, vents,
    ...grain(world.seed), raster: riverMap(world, mainTributaries(world)),
  }
}

const planets = new WeakMap<Planet, ReturnType<typeof fields>>()
const charts = new WeakMap<Atlas, ReturnType<typeof channels>>()

export function planetFields(world: Planet) {
  let result = planets.get(world)
  if (!result) {
    result = fields(world)
    planets.set(world, result)
  }
  return result
}

// A bounded ring of 128-cell patches shared by near and distant samples.
// The river rasterizer projects on the tangent plane. Compensate for the
// chart's transverse stretch to keep the banks continuous between patches.
function channels({ frame }: Atlas, raster: ReturnType<typeof riverMap>) {
  const cache = new Array<{ i: number; j: number; data: Uint8Array } | undefined>(128)
  const side = 128, pixel = 24
  return (x: number, z: number) => {
    const col = Math.round(x / pixel), row = Math.round(z / pixel)
    const i = col >> 7, j = row >> 7
    const slot = (i & 15) + 16 * (j & 7)
    let patch = cache[slot]
    if (patch?.i !== i || patch.j !== j) {
      const dx = (i * side + (side - 1) / 2) * pixel, dz = (j * side + (side - 1) / 2) * pixel
      const axes = transport(frame, direction(frame, dx, dz))
      const angle = Math.hypot(dx, dz) / radiusM
      const stretch = (angle / Math.sin(angle) - 1) / (dx * dx + dz * dz)
      for (let k = 0; k < 3; k++) {
        const across = stretch * (dz * axes[k] + dx * axes[k + 3])
        axes[k] += across * dz
        axes[k + 3] += across * dx
      }
      const data = patch?.data ?? new Uint8Array(4 * side * side)
      // Leave a wet sample even on a bend between 24 m flight mesh nodes.
      raster(axes, side * pixel, side, data, 0.9)
      cache[slot] = patch = { i, j, data }
    }
    const p = 4 * ((col & 127) + (127 - (row & 127)) * side)
    const { data } = patch
    return { coverage: data[p] / 255, bank: data[p + 1] / 255, level: data[p + 2] * 64 + data[p + 3] / 4 }
  }
}

// A long windward ramp meets a shorter slip face at the crest.
function duneRidge(phase: number) {
  const t = phase - Math.floor(phase)
  const slope = t < 0.24 ? 1 - t / 0.24 : (t - 0.24) / 0.76
  return slope * slope * (2 - slope)
}

// These four octaves are scratch for one synchronous sample. No values
// escape into the shared page generators.
const hill = new Float64Array(4), spur = hill.slice(), ledge = hill.slice(), ridge = hill.slice()

export function planetSample(atlas: Atlas, x: number, z: number) {
  const { planet: world, frame } = atlas
  const f = planetFields(world)
  const { locate, get, noise } = f
  const [a, b, c] = direction(frame, x, z)
  locate(a, b, c)
  const relief = get(world.relief)
  const rough = smooth(35, 950, relief), alpine = smooth(500, 2500, relief)
  const ice = smooth(15, 370, get(world.glacial)), carved = smooth(30, 415, get(world.weathering))
  const cliffs = rough * get(f.cap), karst = get(f.karst) * (0.23 + 0.77 * carved)
  const folded = get(f.fold), volcanic = Math.min(1, get(f.vents) * 2)
  const u = (-0.8 * b - 0.6 * c) * radiusM
  const v = (0.8 * a + 0.36 * b - 0.48 * c) * radiusM
  const w = (0.6 * a - 0.48 * b + 0.64 * c) * radiusM
  noise(u / 1100, v / 1100, w / 1100, hill)
  noise(
    (-0.8 * v - 0.6 * w) / 390 + 0.33 * hill[0],
    (0.8 * u + 0.36 * v - 0.48 * w) / 390 + 0.33 * hill[1],
    (0.6 * u - 0.48 * v + 0.64 * w) / 390 + 0.33 * hill[2],
    spur,
  )
  noise(u / 132 + 0.47 * spur[0], v / 132 + 0.47 * spur[1], w / 132 + 0.47 * spur[2], ledge)
  const warp = (k: number) => (152 * hill[k] + 57 * spur[k] + 15 * ledge[k]) * (1 - 0.7 * alpine) / radiusM
  const sx = a + warp(0), sy = b + warp(1), sz = c + warp(2)
  locate(sx, sy, sz)
  const base = get(world.height), moisture = get(world.moisture)
  const vent = get(f.vents) + 0.046 * ledge[0] + 0.073 * spur[1]
  const lakeDepth = get(f.depth)
  const lakeLevel = lakeDepth === 0 ? 0 : Math.max(0, base + lakeDepth)
  const latitude = 4500 * Math.abs(b) ** 3
  // Round the joins of the regional mesh on steep slopes. Project all
  // three axes in planet space so the filter remains continuous at poles.
  let h = base
  const soften = 0.89 * smooth(0.18, 0.55, rough) * smooth(40, 430, base) * (1 - smooth(-230, 0, lakeDepth))
  if (soften) {
    let sum = 0
    for (let sign = -1; sign <= 1; sign += 2) {
      const d = sign * 325 / radiusM
      locate(sx + d, sy, sz)
      sum += get(world.height)
      locate(sx, sy + d, sz)
      sum += get(world.height)
      locate(sx, sy, sz + d)
      sum += get(world.height)
    }
    h = mix(h, sum / 6, soften)
  }
  const coast = 1 - smooth(10, 260, Math.abs(base))
  const mountain = alpine * (0.4 + 0.6 * smooth(60, 1500, base))
  const gain = (1.1 + 47 * rough + 112 * mountain) * (1 - 0.65 * ice)
  const ridges = rough * (1 - 0.6 * ice)
  const crest = 0.34 - Math.abs(hill[3] + 0.27 * spur[1] + 0.11 * ledge[1])
  const peak = hill[0] * 0.32 + crest + spur[3] * 0.24
  h += gain * mix(0.55 * hill[0] + 0.24 * spur[1], peak, ridges)
  if (folded * rough) {
    noise(u / 1280, w / 1280, (0.32 * u + 0.54 * v - 0.22 * w) / 245 + 0.64 * hill[2], ridge)
    h += folded * rough * 91 * (0.45 - Math.abs(ridge[0]))
  }
  if (karst) {
    // Preserve the work of the ice pass. Cold, scoured limestone keeps
    // low outcrops instead of regrowing towers across the valley floor.
    const cold = Math.max(ice, smooth(2150, 3350, base + latitude))
    const joint = Math.min(Math.abs(spur[0] + 0.18 * ledge[1]), Math.abs(spur[2] - 0.21 * ledge[0]))
    const block = smooth(0.08, 0.5, joint + hill[1] * 0.22 + 0.067 * ledge[2])
    const exposure = (1 - 0.82 * cold) * (1 - smooth(5, 45, lakeDepth))
    h += karst * exposure * (72 + 141 * moisture) * (block * (0.81 + 0.5 * hill[3] + 0.32 * spur[1]) - 0.23)
  }
  if (cliffs) {
    h += cliffs * 76 * (smooth(-0.25, 0.17, spur[1] + 0.25 * ledge[3]) - 0.5)
    const stratum = h + 0.055 * (u - 0.7 * v - 0.5 * w) + 16 * hill[0]
    h -= cliffs * (9 * Math.sin(stratum * 0.092) + 2.4 * Math.sin(stratum * 0.24))
  }
  const massif = smooth(2300, 5300, base) * smooth(250, 1500, relief)
  if (massif) {
    const q = (k: number) => 0.14 * hill[k] + 0.037 * spur[k]
    noise(u / 2260 + q(0), v / 2260 + q(1), w / 2260 + q(2), ridge)
    const spine = Math.abs(ridge[1] + 0.28 * hill[2] + 0.135 * spur[1] + 0.033 * ledge[3])
    const saddle = Math.abs(ridge[3] - 0.22 * hill[3] + 0.085 * spur[2])
    const headwall = 1 - smooth(0, 0.48, spine)
    h += massif * (360 - Math.min(1300, spine * 1180 + saddle * 620) - 260 * headwall * smooth(0.3, 0.72, saddle))
  }
  const crater = smooth(0.70, 0.905, vent)
  h += volcanic * mountain * 85 * (0.32 - Math.abs(spur[0] + 0.22 * ledge[2]))
  h += smooth(0.54, 0.72, vent) * 123 - crater * 426
  // Sand accumulates in warm dry basins, thinning toward shores and
  // rough ground. Whole cycles of longitude join across the date line.
  // The dry interior is encoded as -16000. Fade over half the transition
  // from that value to the near-zero bank, even beside a very shallow lake.
  const sand = (1 - smooth(0.09, 0.18, moisture)) * (1 - rough)
    * (1 - smooth(1450, 2400, base + latitude)) * smooth(25, 135, base) * smooth(0, 8000, -lakeDepth)
  let dune = 0
  if (sand > 0) {
    const east = Math.atan2(a, c) / tau
    // Let crests split and rejoin. Where the noise vector loses its
    // direction, fade the ridge to zero before the phase can jump.
    const shift = Math.atan2(hill[0], hill[3]) / tau
    const strength = smooth(0, 0.56, Math.hypot(hill[0], hill[3]))
    const field = smooth(-0.88, 0.22, hill[1] + 0.17 * spur[3])
    const large = duneRidge(2850 * east + 330 * b + shift + 0.38 * hill[2] + 0.085 * spur[0])
    const small = duneRidge(6900 * east - 165 * b + 0.54 * hill[2] + 0.18 * spur[1])
    dune = sand * field * (0.82 * large * strength + 0.18 * small)
    h += 68 * dune
  }
  h += coast * (4 * ledge[2] + 1.6 * spur[0])
  let water = lakeLevel, bank = 0, channel = 0, soil = moisture
  const shore = h - water
  if (shore > -1.6) {
    let rivers = charts.get(atlas)
    if (!rivers) {
      rivers = channels(atlas, f.raster)
      charts.set(atlas, rivers)
    }
    const stream = rivers(x, z)
    // The last reach ends inside a lake or ocean cell. Let it cut the
    // beach, but settle to standing water and stop building banks there.
    const land = smooth(0, 4, shore)
    bank = stream.bank * land
    channel = stream.coverage
    if (bank > 0 || channel > 0) {
      const level = mix(water, stream.level, land)
      const valley = mix(h, level + 1.5 + ledge[0] * 0.65, bank)
      h = mix(valley, level - 1.6, channel)
      // River water sustains patchy woodland on low floodplains, even
      // in dry climates. High terraces sit above the water table.
      const floodplain = (1 - rough) * smooth(0, 0.5, bank) * (1 - smooth(6, 24, h - level))
      soil += floodplain * Math.max(0, 0.49 + 0.3 * hill[2] + 0.23 * spur[3] - moisture)
      // Carry a buried datum through the banks for interpolation. A nearby
      // gully may be lower than the river without being part of its channel.
      const table = Math.min(level * smooth(0, 0.4, stream.bank), h + 1.6 * (2 * channel - 1))
      water = Math.max(water, table)
    }
  }
  const temp = clamp(0.96 - (Math.max(0, h) + latitude) / 3700)
  const wet = clamp(soil + 0.1 * spur[0] + 0.07 * ledge[0] + 0.15 * bank)
  const dry = waterDeficit(temp, wet)
  const lake = lakeLevel > 0 && h < lakeLevel
  const pool = smooth(-7, 0, lakeDepth) * smooth(0, 1, lakeLevel)
  const marsh = smooth(0.74, 0.94, wet) * smooth(0.18, 0.37, temp) * (1 - smooth(2, 14, h - water))
  return {
    h: clamp(h, -250, 7800), water, continentality: clamp(0.5 + base / 350), volcanic, crater, marsh,
    lakeBank: -lakeDepth, riverBank: 240 * (1 - bank) - 24 * channel, lake, pool, bend: 0,
    temp, wet, dry, terrain: rough, ridgeH: ridges, crags: clamp(0.6 + crest), valley: 1 - bank,
    alpine: mountain * Math.max(0, h), hills: relief * (1 - mountain), desert: dry * Math.max(0, h),
    dune, shelf: hill[1],
  }
}
