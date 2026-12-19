import { airportNetwork, fieldMargin, gradeSite, localPoint, runwayOffset, type Airport } from './airports.ts'
import { direction, type Atlas } from './chart.ts'
import {
  drylandStage,
  forestStage,
  regionalClimate,
  treeline,
  treeSuitability,
  warmth,
  waterDeficit,
  waterSupply,
  type Air,
} from './climate.ts'
import { complete } from './generation.ts'
import { districts, develop } from './districts.ts'
import { graded } from './foundations.ts'
import { iceCover, iceEdge } from './ice.ts'
import { regionalErosion } from './erosion.ts'
import { clamp, gx, gz, hash, mix, noise, random, smooth } from './noise.ts'
import { planetAirports } from './planetSites.ts'
import { planetSample } from './planetTerrain.ts'
import { relief, shoreRelief } from './relief.ts'
import { ridgePattern } from './ridges.ts'
import { watershed } from './watershed.ts'

export { clamp, hash, noise, random, tau } from './noise.ts'
export { river } from './watershed.ts'

export const N = 1024
export const cell = 24
export const size = cell * N
export const tile = 64
export const pages = N / tile
const mask = N - 1
export const wrap = (x: number) => x - Math.round(x / size) * size
export type Page = { x: number; z: number }
export type Region = { x: number; z: number; width: number; height: number }
export const full: Region = { x: 0, z: 0, width: N, height: N }
export function pageRegion(page: Page): Region {
  return { x: (page.x * tile) & mask, z: (page.z * tile) & mask, width: tile, height: tile }
}
export type World = ReturnType<typeof createWorld>
export function createWorld(seed: number, drops = 220000, atlas?: Atlas) {
  if (atlas) return createPlanetWorld(atlas, drops)
  const region = planarRegion(seed)
  return {
    ...buffers(seed, drops), ...region, atlas: undefined, districts: undefined,
    geology: regionalErosion(seed, cell * 4, tile, region.shape),
  }
}

export function createPlanetWorld(atlas: Atlas, drops: number) {
  return complete(preparePlanetWorld(atlas, drops))
}

export function* preparePlanetWorld(atlas: Atlas, drops: number) {
  const airports = planetAirports(atlas)
  const region = yield* districts(atlas, airports.nearby(0, 0, Infinity))
  yield
  return {
    ...buffers(atlas.planet.seed, drops), atlas, geology: undefined,
    shape: (x: number, z: number) => planetSample(atlas, x, z),
    airports, districts: region,
  }
}

function buffers(seed: number, drops: number) {
  const h = new Float32Array(N * N)
  const map = () => new Uint8Array(N * N)
  const maps = {
    flow: map(),
    mountains: map(),
    ridges: map(),
    valley: map(),
    alpine: map(),
    hills: map(),
    desert: map(),
    dunes: map(),
    plateau: map(),
    suitability: map(),
    treeChance: new Uint8Array(4 * N * N),
  }
  return {
    seed,
    far: new Uint8Array(512 * 512 * 4),
    farWater: new Uint8Array(512 * 512 * 2),
    farSlots: new Array<Page | undefined>(64),
    drops,
    erosion: {
      base: new Float32Array(width ** 2),
      datum: new Float32Array(width ** 2),
      sediment: new Float32Array(width ** 2),
      flow: new Float32Array(width ** 2),
    },
    h,
    water: h.slice(),
    geography: new Uint8Array(N * N * 4),
    hydrology: new Uint8Array(4 * N * N), // lake, bank, glacier, floating ice
    dryFooting: map(),
    initial: h.slice(),
    maps,
    climate: new Uint8Array(4 * N * N),
    landUse: new Uint8Array(N * N * 4),
    forest: [] as Float32Array[],
    shade: new Uint8Array((4 * N) ** 2),
    pixels: new Uint8Array(N * N * 4),
    slots: new Array<Page | undefined>(pages * pages),
  }
}

function planarRegion(seed: number) {
  const rng = random(seed ^ 0x73ad)
  const patterns = Array.from({ length: 8 }, () => ridgePattern(rng))
  const crust = { seed, drainage: watershed(seed), patterns }
  const climateAt = regionalClimate(seed, (x, z, air) => landform(crust, x, z, air))
  const shape = (x: number, z: number) => landform(crust, x, z, climateAt(x, z))
  return { shape, airports: airportNetwork(seed, cell, shape) }
}

type Crust = {
  seed: number
  patterns: Float32Array[]
  drainage: ReturnType<typeof watershed>
}

function spines(world: Crust, x: number, z: number) {
  const u = Math.floor(x / 5888),
    v = Math.floor(z / 5888)
  let height = 0
  for (let j = v - 1; j <= v + 1; j++)
    for (let i = u - 1; i <= u + 1; i++) {
      const code = hash(i, j, world.seed ^ 0x3852)
      const dx = x - (i + 0.27 + ((code >> 8) & 255) * 0.0018) * 5888
      const dz = z - (j + 0.27 + ((code >> 16) & 255) * 0.0018) * 5888
      if (dx * dx + dz * dz > 6480 ** 2) continue
      const c = gx[code >>> 24],
        s = gz[code >>> 24]
      const a = 64 + (dx * c + dz * s) / 108,
        b = 64 + (dz * c - dx * s) / 90
      if (a < 1 || b < 1 || a > 126 || b > 126) continue
      const m = world.patterns[code & 7]
      const k = Math.floor(a) + 128 * Math.floor(b)
      height += mix(mix(m[k], m[k + 1], a % 1), mix(m[k + 128], m[k + 129], a % 1), b % 1)
    }
  return height
}

// Seeded volcanic fields interrupt the older folded ranges. Rim radius,
// collapse depth and the line of vents vary with the local geology.
function vent(x: number, z: number, seed: number) {
  const step = 16700
  const i = Math.floor(x / step),
    j = Math.floor(z / step)
  const code = hash(i, j, seed + 812)
  if ((code & 255) > 66) return
  const u = x - (i + 0.33 + (0.34 * ((code >> 8) & 255)) / 255) * step
  const v = z - (j + 0.33 + (0.34 * ((code >> 16) & 255)) / 255) * step
  const r = Math.sqrt(u * u + v * v) / (3100 + (code >>> 24) * 7)
  if (r >= 1) return
  const rim = 0.115 + (0.108 * ((code >> 3) & 31)) / 31
  const cone = 1 - smooth(rim - 0.04, 1, Math.max(rim, r))
  const mass = cone * cone * (0.55 + (0.45 * ((code >> 11) & 31)) / 31)
  return {
    volcanic: mass * (0.39 + 0.61 * smooth(0.031, rim, r)),
    crater: mass * (1 - smooth(0, rim, r)),
  }
}

// Scout the original surface, independent of which pages are resident.
export function survey(w: World, x: number, z: number) {
  return w.shape(x, z)
}

function landform(w: Crust, x: number, z: number, air: Air) {
  const { seed } = w
  const {
    u,
    v,
    distance,
    water: grade,
    lake,
    lakeBank,
    enclosed,
    coast: coarseCoast,
    bend,
  } = w.drainage(x, z)
  const wx = noise(x, z, 3600, seed + 36)
  const wz = noise(x, z, 3150, seed + 905)
  const a = x + 530 * wx + 84 * noise(x, z, 690, seed + 106)
  const b = z + 650 * wz + 87 * noise(x, z, 620, seed + 315)
  const spur = noise(a, b, 430, seed + 517)
  const scree = noise(x, z, 137, seed + 510)
  const shelf = noise(a + 836, b - 271, 2820, seed + 291)
  const shelfEdge = coarseCoast + 0.037 * noise(a, b, 1090, seed + 186) + 0.017 * spur
  // The same beds emerge above a headland and continue offshore as shoals.
  // Leave sheltered sediment flats much smoother than resistant shores.
  const tidal = 1 - smooth(0.026, 0.086, Math.abs(shelfEdge))
  const margin = 1 - smooth(48, 205, Math.abs(distance))
  let ledges = 0,
    resistance = 0
  if (tidal || margin) {
    const across = 0.83 * x - 0.56 * z + 92 * spur + 22 * scree
    const along = 0.56 * x + 0.83 * z + 81 * wx
    const rock = noise(across, along * 0.56, 187, seed + 153)
    const joint = noise(across + 37 * rock, along * 0.48, 71, seed + 154)
    const chips = noise(0.68 * x + 0.73 * z, 0.68 * z - 0.73 * x, 43, seed + 155)
    resistance = smooth(-0.53, 0.59, shelf * 0.51 + 0.8 * spur + 0.66 * rock + 0.31 * scree)
    ledges = (rock + 0.56 * joint + 0.29 * chips) * (0.44 + 0.86 * resistance)
  }
  // Exposed headlands keep their joints. Sediment fills the little
  // gaps between them on a shelving beach, above and below the water.
  const coast = shelfEdge + 0.004 * scree + tidal * (0.004 + 0.009 * resistance) * ledges
  // Wider variation on drowned valley sides than on narrow streams.
  // Do not move the bed out from under a channel's centreline.
  const pool = 1 - smooth(0, 180, lakeBank)
  const edge = (9 * scree + (10 + 19 * pool) * ledges) * margin
  const d = distance + clamp(edge, -38, 10 + 22 * pool) * smooth(-33, -5, distance)
  const cone = vent(a, b, seed)
  const volcanic = cone?.volcanic ?? 0
  const continentality = clamp(0.5 + coast + 0.28 * volcanic)
  const relief = noise(u + 3587, v + 1643, 11600, seed + 664)
  const erosion = noise(a - 5178, b + 940, 8150, seed + 758)
  const terrain = smooth(-0.29, 0.34, relief + 0.17 - 0.41 * erosion + 0.17 * wx)
  // Crests follow a regional strike. Branching ridge skeletons lift
  // individual massifs, and folds sharpen in areas of young uplift.
  const sx = x + 0.53 * (a - x) + 18 * noise(x, z, 365, seed + 341),
    sz = z + 0.51 * (b - z) + 19 * noise(x, z, 344, seed + 342)
  const crags = spines(w, sx, sz)
  const fold = 1 - Math.abs(noise(0.86 * sx + 0.49 * sz, 0.74 * sz - 0.41 * sx, 3890, seed + 523))
  const rib = 1 - Math.abs(noise(sx, sz, 1850, seed + 921))
  const ridgeH = fold * fold * (0.47 + 0.53 * rib * rib)
  const belt = 0.5 + 0.5 * noise(sx + 4891, sz - 2565, 6380, seed + 522)
  const peak =
    0.105 + 0.245 * belt + 0.24 * shelf + 0.535 * ridgeH + (0.185 * crags) / (1 + 0.15 * crags)
  // Oblique folds displace the range across its strike. Restrict their
  // relief to the uplift rather than growing independent local summits.
  const strike = Math.abs(noise(0.91 * sx - 0.42 * sz, 0.83 * sz + 0.38 * sx, 830, seed + 341))
  const alpine =
    terrain * (1090 * peak * peak + 767 * peak + 111 * peak * (0.33 - strike) + 17 * spur + 4 * scree)
  const basin = smooth(-0.5, 0.45, erosion + 0.12 * wx)
  const hills = (0.16 + 0.84 * (1 - basin)) * (142 + 115 * shelf + 59 * wx + 35 * spur + 9 * scree)
  // Let the regional shelf expose each bed over a span proportional to
  // its thickness. Fine detail here would raise entire cliffs in one cell.
  const mesa =
    238 * smooth(-0.22, 0.03, shelf) +
    178 * smooth(0.075, 0.265, shelf) +
    130 * smooth(0.34, 0.48, shelf)
  const dune = 1 - Math.abs(noise(0.9 * x - 0.4 * z + 52 * spur, 0.14 * x + 0.25 * z, 192, seed + 8))
  const desert = 38 + 42 * shelf + 28 * dune * dune + mesa + 19 * spur + 6 * scree
  const lowlands = 9 + 7 * noise(a, b, 780, seed + 713) + 3 * spur + 1.1 * scree
  const upland = mix(hills + alpine, desert + 0.19 * alpine, air.sandstone)
  const cliff = smooth(-0.16, 0.52, shelf + 0.39 * terrain)
  const shelfHeight =
    coast * (195 + 418 * cliff + tidal * (275 * resistance + 296 * smooth(0.004, 0.055, -coast)))
  const shoreline = mix(
    Math.max(-242, shelfHeight),
    Math.max(3, lowlands + coast * 204),
    smooth(0, 0.055, coast),
  )
  // The regional uplift follows the broad coastline. Short ledges
  // should not turn into spires where the mountains reach the sea.
  const reach = clamp((shelfEdge + 0.006 * scree + tidal * 0.003 * ledges) / (0.235 - 0.095 * cliff))
  const uplift = mix(reach * reach * (3 - 2 * reach), reach, cliff)
  const massif = shoreline + uplift * Math.max(0, upland)
  const volcanicRock = volcanic * (1510 + 120 * spur + 41 * scree + 115 * ridgeH)
  const rock = massif * (1 - 0.89 * smooth(0, 0.69, volcanic)) + volcanicRock
  // The river grade and lake datum are independent of bed height. Flat
  // floodplains widen in soft basins; resistant strata give narrow gorges.
  // Only ocean outlets fall to sea level. The local relief of the bank
  // must never tilt a lake or turn its tributaries into dry valleys.
  const protectedReach = (1 - smooth(60, 500, d)) * smooth(0.2, 0.82, enclosed)
  const gradeAtCoast = grade * mix(smooth(-0.011, 0.029, coarseCoast), 1, protectedReach)
  const water = gradeAtCoast * (1 - smooth(220, 560, d))
  const apron = Math.max(8, 40 + basin * 222 + 78 * wx)
  const width = 1430 + 323 * basin + 113 * wz
  const fan = noise(a * 0.92 + b * 0.38, b * 0.75 - a * 0.38, 918, seed + 757)
  const shoulder = d + (165 * wx + 146 * shelf + 187 * fan + 45 * spur + 11 * scree) * smooth(60, 760, d)
  const valley = clamp((shoulder - apron) / (width - apron))
  // A shallow depositional shelf gives way to the scoured channel.
  // The sides of a deep basin meet gradually instead of on a flat cap.
  // Sediment collects on the inside of a bend. The opposing bank is
  // steeper, with the deepest part of the stream against the cut bank.
  const sediment = smooth(-0.34, 0.5, fan + 0.46 * spur) * (1 - resistance)
  const benchWidth = pool * (18 + 84 * sediment)
  const cut = mix(
    0.16,
    (0.066 + 0.23 * resistance) * (1 - 0.68 * bend) * (1 - 0.58 * pool * sediment),
    margin,
  )
  const scour = (0.11 + 0.105 * (1 + spur) + 0.075 * fan) * (1 - 0.42 * bend)
  const depth = -d * mix(cut, scour, smooth(benchWidth, 93 + benchWidth, -d))
  const bottom = 19 + 12 * basin + pool * (36 + 25 * shelf)
  const bank = d < 0 ? (-depth * bottom) / (depth + bottom) : Math.min(17, d * cut)
  const bench = lowlands + 4 + (1 - basin) * 9 + Math.max(0, d) * (0.025 + 0.028 * fan)
  const floor = mix(bank, Math.max(4, bench), smooth(0, 138, d))
  const rise = gradeAtCoast + floor
  const valleyFloor =
    mix(rise, Math.max(rise, rock), valley) +
    smooth(28, 320, d) * (1 - valley) * (32 * fan + 12 * spur + 6 * scree) * terrain
  let h = mix(
    mix(Math.min(rock, rise), rock, smooth(0, 140, d)),
    Math.max(gradeAtCoast + Math.min(3, bank), valleyFloor),
    (1 - smooth(1260, 1840, d)) * mix(smooth(-0.018, 0.04, coast + 0.28 * volcanic), 1, protectedReach),
  )
  // The river supplies the floodplain through its water table. A steep
  // terrace can be dry within metres of the same stream. Avoid treating
  // every low ocean shore as an unlimited freshwater source.
  const above = Math.max(0, h - gradeAtCoast)
  const waterTable =
    (1 - smooth(15, 295, d)) * (1 - smooth(2, 31, above)) * smooth(0.002, 0.085, coarseCoast)
  const temp = warmth(air.heat, h)
  const supply = waterSupply(air.moisture, h)
  const wet = clamp(supply + waterTable * (0.19 + 0.18 * (1 - clamp(supply))))
  // Isolated dry soils support steppe. Only a regional deficit can
  // expose extensive sand, and fresh water still suppresses it locally.
  const dry = waterDeficit(temp, wet) * mix(0.42, 1, air.aridity)

  // In saturated lowlands the water table reaches shallow depressions
  // in the floodplain. Keep hillsides and the main channel intact.
  const marsh =
    smooth(0.74, 0.94, wet) *
    smooth(0.18, 0.37, temp) *
    smooth(0.03, 0.12, coast) *
    smooth(0, 39, d) *
    (1 - smooth(112, 215, d)) *
    (1 - smooth(17, 44, h - gradeAtCoast))
  if (marsh > 0) {
    const hollows = 2.86 * noise(x, z, 107, seed + 603) + 1.85 * spur + 1.35 * scree
    h = mix(h, gradeAtCoast + 0.85 + hollows, marsh)
  }
  return {
    h,
    water,
    continentality,
    volcanic,
    crater: cone?.crater ?? 0,
    marsh,
    lakeBank,
    riverBank: d,
    lake: lake > 0 && d <= 0,
    pool,
    bend,
    temp,
    wet,
    dry,
    terrain,
    ridgeH,
    crags,
    valley,
    alpine,
    hills,
    desert,
    berg: 0,
    glacier: 0,
    dune,
    shelf,
  }
}
// One page owns exactly its interior. Rain reads an immutable apron, so a
// drop that crosses a page edge follows the same path from either side.
const halo = 16,
  width = tile + 2 * halo

// Keep the graded runway clear even when a small stream meanders into
// the footprint between two dry regional samples.
function fieldWater(a: Airport, x: number, z: number, h: number, level: number) {
  const limit = Math.max(0, Math.min(a.y, h) - 5)
  if (level <= limit) return level
  const { across, aft } = localPoint(a, x, z)
  return mix(limit, level, smooth(35, 185, fieldMargin(a, across, aft)))
}

// A trunk can fall anywhere inside the cell. The rounded mesh uses a
// four-by-four footprint there, including samples across page boundaries.
function rootSupport(base: Float32Array, i: number, rock: number) {
  let east = 0, south = 0
  for (let z = -1; z <= 2; z++) {
    const row = i + z * width
    for (let x = -1; x <= 2; x++) {
      const k = row + x
      if (x < 2) east = Math.max(east, Math.abs(base[k + 1] - base[k]))
      if (z < 2) south = Math.max(south, Math.abs(base[k + width] - base[k]))
    }
  }
  // Leave less room for roots on exposed rock where fine ledges add slope.
  const grade = Math.sqrt(east * east + south * south) / cell
  return 1 - smooth(0.55, 0.9, grade + 0.6 * rock)
}

export function generatePage(w: World, page: Page) {
  const job = pageRows(w, page)
  while (!job.next().done) {
    /* Initial load can finish a page in one go. */
  }
  w.slots[pageIndex(page.x, page.z)] = page
}

// Only one page per chart at a time owns its erosion scratch arrays. Invalidate
// the old slot before writing. The caller publishes the slot once the page
// and any associated uploads are finished, even if a turn interrupts streaming.
export function* pageRows(w: World, page: Page) {
  w.slots[pageIndex(page.x, page.z)] = undefined
  const ox = page.x * tile,
    oz = page.z * tile
  const { seed, maps, climate } = w
  const { base, datum, sediment, flow } = w.erosion
  // Project the pole onto the chart. The cooler aspect swaps hemispheres
  // and fades near the equator and the poles.
  const frame = w.atlas?.frame
  const poleX = frame ? 2 * frame[7] * frame[1] : 0
  const poleZ = frame ? -2 * frame[7] * frame[4] : -1
  // The planet already carries the regional erosion and drainage solution.
  if (w.geology) yield* w.geology.prepare((ox - halo) / 4, (oz - halo) / 4, width / 4)
  const site = w.atlas
    ? w.airports.at((ox + tile / 2) * cell, (oz + tile / 2) * cell)
    : yield* w.airports.prepare(ox * cell, oz * cell)
  // Skip the grading pass entirely on pages outside the approach clearing.
  const airport =
    site &&
    Math.max(Math.abs(site.x - (ox + tile / 2) * cell), Math.abs(site.z - (oz + tile / 2) * cell)) <
      site.halfLength + 900 + (width * cell) / 2
      ? site
      : undefined
  yield
  for (let row = 0; row < width; row++) {
    if (row && row % 4 === 0) yield
    const z = (oz + row - halo) * cell
    for (let col = 0; col < width; col++) {
      const x = (ox + col - halo) * cell
      const i = row * width + col
      const k = ((ox + col - halo) & mask) + N * ((oz + row - halo) & mask)
      // Neighbours already hold the original heights needed for erosion.
      // Check the world coordinates since distant pages reuse the same slot.
      const border = row < halo || col < halo || row >= width - halo || col >= width - halo
      if (border) {
        const a = page.x + Math.floor((col - halo) / tile)
        const b = page.z + Math.floor((row - halo) / tile)
        const resident = w.slots[pageIndex(a, b)]
        if (resident?.x === a && resident.z === b) {
          datum[i] = w.water[k]
          base[i] = w.initial[k]
          continue
        }
      }
      const {
        h,
        water: level,
        continentality,
        volcanic,
        pool,
        bend,
        temp,
        wet,
        dry,
        terrain,
        ridgeH,
        crags,
        valley,
        alpine,
        hills,
        desert,
        berg,
        glacier,
        dune,
        shelf,
      } = survey(w, x, z)
      const natural = w.geology ? h + w.geology.incision(x, z, h - level) : h
      const water = w.atlas && airport ? fieldWater(airport, x, z, h, level) : level
      const grade = airport && gradeSite(airport, x, z, natural, water)
      base[i] = grade?.height ?? natural
      datum[i] = water
      if (border) continue
      // Carry the construction mask to the erosion and displacement pass.
      climate[k * 4 + 3] = Math.round(255 * (grade?.weight ?? 1))
      w.water[k] = water
      w.hydrology[4 * k] = 255 * pool
      w.hydrology[4 * k + 2] = glacier
      w.hydrology[4 * k + 3] = berg ? 255 : 0
      // Carry the signed sediment bias into the slope pass.
      w.hydrology[4 * k + 1] = Math.round(127 + 127 * bend)
      const packed = clamp(Math.round(water * (w.atlas ? 8 : 32)), 0, 65535)
      w.geography[k * 4] = packed >> 8
      w.geography[k * 4 + 1] = packed & 255
      w.geography[k * 4 + 2] = 255 * continentality
      w.geography[k * 4 + 3] = 255 * volcanic
      climate[k * 4] = 255 * temp
      climate[k * 4 + 1] = 255 * wet
      climate[k * 4 + 2] = 255 * dry
      maps.mountains[k] = 255 * terrain
      maps.ridges[k] = 255 * clamp(0.4 * ridgeH + 0.33 * crags)
      maps.valley[k] = 255 * valley
      maps.alpine[k] = 255 * clamp(alpine / 3500)
      maps.hills[k] = 255 * clamp(hills / 500)
      maps.desert[k] = 255 * clamp(desert / 650)
      maps.dunes[k] = 255 * dune
      maps.plateau[k] = 255 * clamp(0.5 + 0.5 * shelf)
    }
  }
  yield
  sediment.fill(0)
  flow.fill(0)
  if (w.drops) yield* erode(ox, oz, w)
  const weathering = smooth(0, 200000, w.drops)
  for (let row = 0; row < tile; row++) {
    if (row % 16 === 0) yield
    for (let col = 0; col < tile; col++) {
      const i = (row + halo) * width + col + halo,
        k = ((ox + col) & mask) + N * ((oz + row) & mask)
      const x = (ox + col) * cell,
        z = (oz + row) * cell
      // Loose sand buries small gullies and rock outcrops on slip faces.
      const sand = w.atlas ? smooth(0, 42, maps.dunes[k]) : 0
      const weight = smooth(2, 27, base[i] - datum[i]) * (climate[k * 4 + 3] / 255) * (1 - sand)
      const slope = Math.hypot(base[i + 1] - base[i - 1], base[i + width] - base[i - width]) / (2 * cell)
      // Sand and silt smooth the bed of a low-gradient bay or point bar.
      // At a cut bank or a rocky headland the joints stay exposed.
      const bend = (w.hydrology[4 * k + 1] - 127) / 127
      w.hydrology[4 * k + 1] = 255 * smooth(0.018, 0.285, slope - 0.12 * bend)
      // On an elevated plain, exposed rock still follows the local slope.
      const exposure = w.atlas
        ? 0.71 * (maps.mountains[k] / 255) * smooth(0.06, 0.44, slope)
        : 0.91 * smooth(630, 1340, base[i])
      climate[k * 4 + 3] = 255 * weight * Math.max(0.029 + 0.971 * smooth(0.055, 1.04, slope), exposure)
      // Compare the site with the surrounding 336 m of terrain. Sheltered
      // hollows retain moisture while crests shed soil and expose stone.
      const shelter =
        (base[i + 7] + base[i - 7] + base[i + 7 * width] + base[i - 7 * width]) * 0.25 - base[i]
      const wooded =
        smooth(25, 160, base[i]) * (1 - smooth(800, 1260, base[i])) * (1 - climate[k * 4 + 2] / 255)
      // Measure over a hillside so individual boulders cannot change its climate.
      const aspect = clamp((poleX * (base[i - 4] - base[i + 4]) +
        poleZ * (base[i - 4 * width] - base[i + 4 * width])) / (5 * cell), -1, 1)
      const runoff = 1 - Math.exp(-flow[i] * 0.205)
      const retention =
        (frame ? 0.16 : 0.085) * aspect +
        clamp(shelter * (frame ? 0.005 : 0.0024), -0.085, 0.095) +
        0.047 * runoff -
        0.08 * smooth(0.28, 0.92, slope)
      climate[k * 4 + 1] =
        255 * clamp(climate[k * 4 + 1] / 255 + retention * (1 - climate[k * 4 + 2] / 255))

      maps.flow[k] = 255 * runoff
      w.landUse[4 * k] = maps.flow[k]
      // Long channels follow the regional fall line. Rain cuts finer
      // tributaries into their sides, leaving ribs between them.
      const strength = smooth(45, 490, base[i]) * smooth(0.12, 0.78, slope)
      const channels = strength > 0 ? gullies(base, ox + col, oz + row, i, seed) * strength : 0
      const incision = wooded * smooth(0.06, 0.38, slope) * smooth(0, 32, shelter)
      const cut =
        weathering *
        ((runoff - 0.34) * Math.min(14, slope * 16) + channels + incision * (6 + 8 * runoff))
      // Check the entire planting cell, including the apron on page edges.
      let clear = false
      if (airport) {
        const { across, aft } = localPoint(airport, x + cell / 2, z + cell / 2)
        const pastEnd = Math.abs(aft) - airport.halfLength
        clear =
          fieldMargin(airport, across, aft) < 23 ||
          (Math.abs(runwayOffset(airport, across)) < 68 && pastEnd < 820 && base[i] + 33 > airport.y + 0.035 * pastEnd)
      }
      w.dryFooting[k] = Number(
        !clear &&
          Math.min(
            base[i] - datum[i],
            base[i + 1] - datum[i + 1],
            base[i + width] - datum[i + width],
            base[i + width + 1] - datum[i + width + 1],
          ) >= 2.4,
      )
      w.initial[k] = base[i]
      // Spread the sediment carried by each drop across its neighbours.
      // Keep deposition shallow on the floodplain and cut along the flow.
      const s = sediment
      const deposit =
        (4 * s[i] +
          2 * (s[i - 1] + s[i + 1] + s[i - width] + s[i + width]) +
          s[i - width - 1] +
          s[i - width + 1] +
          s[i + width - 1] +
          s[i + width + 1]) /
        16
      const relief = Math.min(1, slope)
      w.h[k] =
        base[i] +
        weight *
          clamp(
            0.36 * deposit - cut,
            -Math.min(Math.max(0, base[i] - datum[i] - 3), 6 + 40 * relief + 44 * strength),
            5 + 14 * relief + 26 * strength,
          )
      // The biome, planting pass and inspector share the same growing
      // conditions on the finished terrain, including across page seams.
      const rock = climate[k * 4 + 3] / 255
      const growth = treeSuitability(
        climate[k * 4] / 255,
        climate[k * 4 + 1] / 255,
        climate[k * 4 + 2] / 255,
        rock,
        w.h[k] - (w.atlas ? 1200 : 0),
        w.h[k] - datum[i],
      )
      maps.suitability[k] = growth && Math.round(255 * growth * rootSupport(base, i, rock))
    }
  }
  if (w.atlas) yield* develop(w, page, airport, width, halo)
  yield
}

// Blend four local, slope-oriented drainage patterns. Both the anchors
// and their gradients lie within the apron of every tile using them.
function gullies(base: Float32Array, x: number, z: number, index: number, seed: number) {
  const step = 9,
    reach = 5
  const i = Math.floor(x / step) * step,
    j = Math.floor(z / step) * step
  const u = smooth(0, step, x - i),
    v = smooth(0, step, z - j)
  let depth = 0
  for (let b = 0; b <= 1; b++)
    for (let a = 0; a <= 1; a++) {
      const dx = x - i - a * step,
        dz = z - j - b * step
      const k = index - dx - dz * width
      const gx = base[k + reach] - base[k - reach]
      const gz = base[k + reach * width] - base[k - reach * width]
      const size = Math.sqrt(gx * gx + gz * gz + 900)
      const across = (dx * gz - dz * gx) / size
      const along = (dx * gx + dz * gz) / size
      const code = hash(i + a * step, j + b * step, seed)
      // Stretch the cuts downhill and let narrower tributaries diverge.
      const bend = noise(across + 15, along + 7, 5, code)
      const trunk = noise(across + 1.3 * bend + 13, along * 0.26 + 28, 5.2, code + 1)
      const fork = noise(across + 0.225 * along + 41, along * 0.33 + 9, 3.1, code + 2)
      const cut = 20 * trunk + 23 * (0.31 - Math.abs(fork))
      depth += (a ? u : 1 - u) * (b ? v : 1 - v) * cut
    }
  return depth
}

function* erode(ox: number, oz: number, w: World) {
  const { base, datum, sediment, flow } = w.erosion
  for (let j = 0; j < width; j += 8)
    for (let i = 0; i < width; i += 8) {
      if (!i && j && j % 32 === 0) yield
      const rng = random(hash(ox + i - halo, oz + j - halo, w.seed))
      const count = Math.floor((w.drops * 64) / (N * N) + rng())
      for (let n = 0; n < count; n++) {
        let x = i + rng() * 8,
          z = j + rng() * 8,
          dx = 0,
          dz = 0,
          load = 0
        for (let s = 0; s < 13; s++) {
          if (x < 2 || z < 2 || x >= width - 2 || z >= width - 2) break
          const k = Math.floor(x) + width * Math.floor(z),
            u = x % 1,
            v = z % 1
          if (base[k] <= datum[k]) break
          const gx = mix(base[k + 1] - base[k], base[k + width + 1] - base[k + width], v)
          const gz = mix(base[k + width] - base[k], base[k + width + 1] - base[k + 1], u)
          dx = 0.65 * dx - gx / cell
          dz = 0.65 * dz - gz / cell
          const len = Math.sqrt(dx * dx + dz * dz)
          if (len < 0.0001) break
          dx /= len
          dz /= len
          const capacity = Math.max(0, -dx * gx - dz * gz) * 1.6 * (1 - s / 13)
          const delta = (load - capacity) * 0.32
          load -= delta
          flow[k] += (1 - u) * (1 - v)
          flow[k + 1] += u * (1 - v)
          flow[k + width] += (1 - u) * v
          flow[k + width + 1] += u * v
          sediment[k] += delta * (1 - u) * (1 - v)
          sediment[k + 1] += delta * u * (1 - v)
          sediment[k + width] += delta * (1 - u) * v
          sediment[k + width + 1] += delta * u * v
          x += dx
          z += dz
        }
      }
    }
}
export const pageIndex = (x: number, z: number) => (x & (pages - 1)) + pages * (z & (pages - 1))
export function pendingPages(w: World, x: number, z: number) {
  const result: Page[] = []
  const a = Math.round(x / (tile * cell)),
    b = Math.round(z / (tile * cell))
  for (let i = a - pages / 2; i < a + pages / 2; i++)
    for (let j = b - pages / 2; j < b + pages / 2; j++) {
      const old = w.slots[pageIndex(i, j)]
      if (old?.x !== i || old?.z !== j) result.push({ x: i, z: j })
    }
  return result
}
export function mountains(seed: number, drops = 220000) {
  const w = createWorld(seed, drops)
  for (const p of pendingPages(w, 0, 0)) generatePage(w, p)
  return w
}
function channel(data: Uint8Array, n: number, x: number, z: number, stride: number, offset: number) {
  const i = Math.floor(x),
    j = Math.floor(z),
    u = x - i,
    v = z - j,
    m = n - 1
  const a = (i & m) * stride + offset,
    b = ((i + 1) & m) * stride + offset,
    c = (j & m) * n * stride,
    d = ((j + 1) & m) * n * stride
  return (
    ((1 - v) * ((1 - u) * data[c + a] + u * data[c + b]) +
      v * ((1 - u) * data[d + a] + u * data[d + b])) /
    255
  )
}
// The same quadratic B-spline as the terrain mesh. Keep the original
// interpolation on flat ground and shorelines where relief fades out.
function roundedHeight(h: Float32Array, x: number, z: number) {
  const i = Math.round(x),
    j = Math.round(z)
  const u = x - i + 0.5,
    v = z - j + 0.5
  const left = 0.5 * (1 - u) ** 2,
    right = 0.5 * u * u
  const top = 0.5 * (1 - v) ** 2,
    bottom = 0.5 * v * v
  const row = (k: number) => {
    const start = (k & mask) * N
    return (
      left * h[start + ((i - 1) & mask)] +
      (1 - left - right) * h[start + (i & mask)] +
      right * h[start + ((i + 1) & mask)]
    )
  }
  return top * row(j - 1) + (1 - top - bottom) * row(j) + bottom * row(j + 1)
}
function chartPoint(world: World, x: number, z: number) {
  // Resolve the rolling cache address to the same absolute point used by the shader.
  const px = Math.floor(x / (tile * cell)),
    pz = Math.floor(z / (tile * cell))
  const page = world.slots[pageIndex(px, pz)]
  const u = x + ((page?.x ?? px) - px) * tile * cell,
    v = z + ((page?.z ?? pz) - pz) * tile * cell
  return [u, v] as const
}

export function frozenWater(world: World, x: number, z: number, level: number) {
  if (!world.atlas) return false
  const [u, v] = chartPoint(world, x, z)
  if (level > 0 && channel(world.hydrology, N, x / cell, z / cell, 4, 3) > 0) {
    if (level >= iceEdge) return true
    level = 0
  }
  return iceCover(...direction(world.atlas.frame, u, v), level, world.seed) >= 0.5
}

export function ground(world: World, x: number, z: number) {
  const h = naturalGround(world, x, z)
  return world.districts ? graded(world.districts, x, z, h) : h
}
function naturalGround(world: World, x: number, z: number) {
  let h = sample(world.h, x, z)
  const amplitude = channel(world.climate, N, x / cell, z / cell, 4, 3)
  const water = sample(world.water, x, z)
  if ((!amplitude || h <= 2) && Math.abs(h - water) >= 6) return h
  if (amplitude > 0.04)
    h = mix(h, roundedHeight(world.h, x / cell, z / cell), smooth(0.04, 0.44, amplitude))
  const [u, v] = chartPoint(world, x, z)
  if (amplitude && h > 2) h += amplitude * smooth(2, 62, h) * relief(u, v, world.seed, h)
  const margin = 1 - smooth(1, 6, Math.abs(h - water))
  if (!margin) return h
  const rock = channel(world.hydrology, N, x / cell, z / cell, 4, 1)
  return h + margin * (0.14 + 0.86 * rock) * shoreRelief(u, v, world.seed)
}
export function surface(world: World, x: number, z: number) {
  return Math.max(ground(world, x, z), sample(world.water, x, z))
}
export function climateCell(x: number, z: number) {
  return (Math.round(x / cell) & mask) + (Math.round(z / cell) & mask) * N
}

export function biome(world: World, x: number, z: number) {
  const k = climateCell(x, z)
  const i = k * 4
  const t = world.climate[i] / 255,
    w = world.climate[i + 1] / 255,
    d = world.climate[i + 2] / 255
  const water = sample(world.water, x, z)
  // The full biome overlay visits a million cells. Resolve small spits
  // only where the extra displacement can change a land/water decision.
  const bed = sample(world.h, x, z)
  const y = Math.abs(bed - water) < 6 ? ground(world, x, z) : bed
  const site = world.airports.at(x, z)
  if (site) {
    const { across, aft } = localPoint(site, x, z)
    if (fieldMargin(site, across, aft) < 0) return 'Airfield'
  }
  if (y <= water) {
    if (frozenWater(world, x, z, water)) return 'Frozen water'
    if (world.hydrology[i] > 232) return 'Lake'
    if (world.geography[i + 2] <= 127) return 'Ocean'
    return 'River'
  }
  if (world.hydrology[i + 2] >= 20) return 'Ice and snow'
  if (y < 7 && world.geography[i + 2] < 139) return 'Coast'
  if (world.geography[i + 3] > 65) return 'Volcanic'
  if (t < 0.107 || (!world.atlas && y > 1200 + 900 * t)) return 'Ice and snow'
  if (world.atlas ? t < 0.21 && y > 850 : y > treeline(t)) return 'Alpine'
  if (w > 0.8 && y - water < 8 && world.climate[i + 3] < 38) return 'Wetland'
  if (world.climate[i + 3] > 185) return 'Rock face'
  const aridity = drylandStage(d)
  if (aridity >= 1.5) return 'Desert'
  if (aridity >= 0.5) return 'Steppe'
  const stage = forestStage(world.maps.suitability[k] / 255)
  if (stage >= 1.5) {
    if (t > 0.74 && w > 0.62 && y < 1030) return 'Rainforest'
    return t > 0.49 ? 'Woodland' : 'Pine forest'
  }
  if (t < 0.32 || (!world.atlas && y > treeline(t) - 260)) {
    if (stage >= 0.5) return 'Forest tundra'
    if (t < 0.25 || y > treeline(t) - 150) return 'Tundra'
  }
  return 'Grassland'
}

export function sample(h: Float32Array, x: number, z: number) {
  x /= cell
  z /= cell
  const i = Math.floor(x),
    j = Math.floor(z)
  const a = i & mask,
    b = (i + 1) & mask,
    c = (j & mask) * N,
    d = ((j + 1) & mask) * N
  const u = x - i,
    v = z - j
  return (1 - v) * ((1 - u) * h[c + a] + u * h[c + b]) + v * ((1 - u) * h[d + a] + u * h[d + b])
}

// Concavity uses neighbouring resident pages. Directional shadows are sampled at draw time.
// Re-bake the narrow band influenced by each incoming page.
export function bake(w: World, area: Region = full) {
  const { h, pixels } = w
  for (let z = area.z; z < area.z + area.height; z++)
    for (let x = area.x; x < area.x + area.width; x++) {
      const i = (x & mask) + N * (z & mask)
      const packed = clamp(Math.round((h[i] + 256) * (w.atlas ? 8 : 12)), 0, 65535)
      pixels[i * 4] = packed >> 8
      pixels[i * 4 + 1] = packed & 255
      let relief = 0
      for (let r = 1; r <= 32; r *= 2) {
        const sum =
          h[((x + r) & mask) + N * (z & mask)] +
          h[((x - r) & mask) + N * (z & mask)] +
          h[(x & mask) + N * ((z + r) & mask)] +
          h[(x & mask) + N * ((z - r) & mask)]
        relief += (sum - 4 * h[i]) / (cell * r)
      }
      // Broad sky exposure for objects rooted on the terrain.
      pixels[i * 4 + 2] = 255 * clamp(1 - relief * 0.12)
      pixels[i * 4 + 3] = 255 * clamp(0.65 - relief * 0.075)
    }
  return pixels
}

// A coarser cache shares the same world function out to the skyline.
// The regional pass includes the full upstream catchment, without
// simulating local droplets or planting trees in the far distance.
export function distantPages(w: World, x: number, z: number) {
  const result: Page[] = []
  const a = Math.round(x / (tile * cell * 4)),
    b = Math.round(z / (tile * cell * 4))
  for (let i = a - 4; i < a + 4; i++)
    for (let j = b - 4; j < b + 4; j++) {
      const slot = w.farSlots[(i & 7) + 8 * (j & 7)]
      if (slot?.x !== i || slot.z !== j) result.push({ x: i, z: j })
    }
  return result
}
export function streamingPages(w: World, x: number, z: number) {
  const pageSpan = tile * cell
  // Compare distance to the edge of each visible ring. A newly needed
  // horizon tile can be more urgent than the corners of the near cache.
  const task = (page: Page, far: boolean) => {
    const span = far ? 4 * pageSpan : pageSpan
    const dx = Math.max(0, Math.abs((page.x + 0.5) * span - x) - span / 2)
    const dz = Math.max(0, Math.abs((page.z + 0.5) * span - z) - span / 2)
    return { page, far, margin: Math.hypot(dx, dz) - (far ? 20600 : 9950) }
  }
  const jobs = pendingPages(w, x, z).map((page) => task(page, false))
  for (const page of distantPages(w, x, z)) jobs.push(task(page, true))
  return jobs.sort((a, b) => a.margin - b.margin)
}
export function generateDistant(w: World, page: Page) {
  const job = distantRows(w, page)
  while (!job.next().done) {
    /* Initial load. */
  }
}

export function* distantRows(w: World, page: Page) {
  w.farSlots[(page.x & 7) + 8 * (page.z & 7)] = undefined
  const ox = page.x * tile,
    oz = page.z * tile
  if (w.geology) {
    const { horizon, water } = yield* w.geology.block(page.x, page.z)
    for (let row = 0; row < tile; row++) {
      const k = 4 * ((ox & 511) + 512 * ((oz + row) & 511))
      w.far.set(horizon.subarray(4 * row * tile, 4 * (row + 1) * tile), k)
      w.farWater.set(water.subarray(2 * row * tile, 2 * (row + 1) * tile), k / 2)
    }
  } else yield* planetHorizon(w, ox, oz)
  w.farSlots[(page.x & 7) + 8 * (page.z & 7)] = page
}

function* planetHorizon(w: World, ox: number, oz: number) {
  const spacing = 4 * cell
  const reach = tile * spacing / 2 + 600 // Include the approach clearing past the runway end.
  const sites = w.airports.nearby((ox + tile / 2) * spacing, (oz + tile / 2) * spacing, reach)
  for (let row = 0; row < tile; row++) {
    if (row % 8 === 0) yield
    for (let col = 0; col < tile; col++) {
      const x = (ox + col) * spacing, z = (oz + row) * spacing
      const s = survey(w, x, z)
      let h = s.h, water = s.water
      for (const a of sites) {
        water = fieldWater(a, x, z, h, water)
        h = gradeSite(a, x, z, h, water).height
      }
      const k = 4 * (((ox + col) & 511) + 512 * ((oz + row) & 511))
      const height = Math.round((h + 256) * 8)
      const level = clamp(Math.round(water * 8), 0, 65535)
      w.far[k] = height >> 8
      w.far[k + 1] = height & 255
      w.far[k + 2] = s.temp * 255
      w.far[k + 3] = 128 + Math.round(127 * (Math.max(0, s.wet - 0.365) / 0.635 - s.dry))
      w.farWater[k / 2] = level >> 8
      w.farWater[k / 2 + 1] = level & 255
    }
  }
}
