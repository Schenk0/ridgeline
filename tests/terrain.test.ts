import { test } from 'node:test'
import assert from 'node:assert/strict'
import { regionalClimate, treeSuitability } from '../src/climate.ts'
import { regionalErosion } from '../src/erosion.ts'
import { distantTrees, plant } from '../src/forest.ts'
import {
  biome,
  cell,
  climateCell,
  createWorld,
  generateDistant,
  generatePage,
  ground,
  N,
  pageIndex,
  pendingPages,
  distantPages,
  streamingPages,
  sample,
  river,
  surface,
  survey,
  tile,
} from '../src/terrain.ts'

test('a range wets the windward slope and casts a continuous, fading rain shadow', () => {
  const region = (height: number) =>
    regionalClimate(458, (x) => ({
      h: Math.abs(x) < 1000 ? height : 40,
      water: 0,
      continentality: 0.9,
    }))
  const flat = region(40),
    ridge = region(1560)
  const change = (x: number) => ridge(x, 0).moisture - flat(x, 0).moisture
  assert.ok(change(-1900) > 0.1)
  assert.ok(change(1900) < -0.15)
  for (let x = 2400; x < 12000; x += 240) {
    assert.ok(change(x) < 0 && change(x) >= change(x - 240) - 1e-6)
  }
  assert.equal(change(22000), 0)
})

test('a low island shares a maritime climate across its interior', () => {
  const w = createWorld(458)
  const moisture = []
  for (let z = -28224; z <= -25728; z += 96) {
    const site = survey(w, 17760, z)
    if (site.h < 7) continue
    moisture.push(site.wet)
    assert.ok(site.dry < 0.2)
  }
  assert.ok(moisture.length >= 10)
  assert.ok(Math.max(...moisture) - Math.min(...moisture) < 0.15)
})

test('a local rain shadow stays steppe while a broad dry basin supports desert', () => {
  const w = createWorld(458)
  // Both terraces are hot and dry. Only the second is in a dry region.
  for (const [x, z, expected] of [
    [-30648, -20263, 'Steppe'],
    [9600, 2880, 'Desert'],
  ] as const) {
    const site = survey(w, x, z)
    assert.ok(site.temp > 0.75 && site.wet < 0.2)
    generatePage(w, { x: Math.floor(x / (tile * cell)), z: Math.floor(z / (tile * cell)) })
    assert.equal(biome(w, x, z), expected)
  }
  const bank = survey(w, -31488, -19200)
  const terrace = survey(w, -31488, -19680)
  assert.ok(bank.wet > 0.5 && terrace.wet < 0.25)
  assert.ok(terrace.dry > 0.22 && terrace.dry < 0.58 && bank.dry < 0.1)
})

test('the sandstone mesas around X 44273, Z 50139 retain relief without single-cell walls', () => {
  const world = createWorld(458)
  const span = tile * cell
  const page = { x: Math.floor(44273 / span), z: Math.floor(50139 / span) }
  generatePage(world, page)

  let low = Infinity,
    high = -Infinity,
    steepest = 0
  for (let j = 0; j < tile; j++)
    for (let i = 0; i < tile; i++) {
      const x = page.x * span + i * cell
      const z = page.z * span + j * cell
      const h = sample(world.h, x, z)
      low = Math.min(low, h)
      high = Math.max(high, h)
      if (i) steepest = Math.max(steepest, Math.abs(h - sample(world.h, x - cell, z)))
      if (j) steepest = Math.max(steepest, Math.abs(h - sample(world.h, x, z - cell)))
    }
  assert.ok(high - low > 500)
  assert.ok(steepest < 2 * cell, `height changed by ${steepest} m over ${cell} m`)
})

test('a desert retains a narrow band of moist soil along fresh water', () => {
  const w = createWorld(458)
  const bank = survey(w, 11712, 3264)
  const terrace = survey(w, 11232, 3264)
  assert.ok(bank.water > 0 && bank.h > bank.water)
  assert.ok(bank.wet > 0.5 && terrace.wet < 0.25)
  assert.ok(terrace.dry > 0.8 && bank.dry < 0.1)
})

test('the forest edge on seed 458 transitions through sparse conifers as warmth increases', () => {
  const w = createWorld(458)
  let previous = -1
  for (const [x, z, expected] of [
    [-17373, 494, 'Tundra'],
    [-18168, 71, 'Forest tundra'],
    [-18355, -29, 'Forest tundra'],
    [-18376, -40, 'Forest tundra'],
    [-22141, -2042, 'Pine forest'],
  ] as const) {
    const page = { x: Math.floor(x / (tile * cell)), z: Math.floor(z / (tile * cell)) }
    generatePage(w, page)
    plant(w, page)
    const k = climateCell(x, z)
    const growth = w.maps.suitability[k]
    assert.equal(biome(w, x, z), expected)
    assert.ok(growth > previous)
    previous = growth
    const first = 2 * (k % N) + 4 * N * Math.floor(k / N)
    for (const offset of [0, 1, 2 * N, 2 * N + 1])
      assert.ok(w.maps.treeChance[first + offset] <= growth)
  }
})

test('mature trees close over a moist plain while dry ground stays open', () => {
  const w = createWorld(458), half = tile / 2
  // Two halves of the same gentle slope, crossed by a no-plant strip.
  for (let z = 0; z < tile; z++) for (let x = 0; x < tile; x++) {
    const k = x + z * N, wet = x < half ? 0.77 : 0.39
    w.dryFooting[k] = Number(z !== half)
    w.climate[4 * k] = 0.6 * 255
    w.climate[4 * k + 1] = Math.round(wet * 255)
    w.maps.suitability[k] = Math.round(255 * treeSuitability(0.6, wet, 0, 0, 120, 23))
  }
  plant(w, { x: 0, z: 0 })
  // Count occupied ground cells so a few dense clumps cannot pass for a forest.
  const mature = new Set<number>(), dry = new Set<number>()
  w.forest.forEach((trees) => {
    for (let i = 0; i < trees.length; i += 4) {
      const x = Math.floor(trees[i] / cell), z = Math.floor(trees[i + 1] / cell)
      assert.notEqual(z, half)
      if (x >= half) dry.add(x + z * N)
      else if (trees[i + 2] >= 12) mature.add(x + z * N)
    }
  })
  const available = half * (tile - 1)
  assert.ok(mature.size > 0.95 * available)
  assert.ok(dry.size < 0.5 * available)
})

test('distant silhouettes retain whole trees across species and block replacements', () => {
  const block = new Float32Array(2 * 256 * 4)
  for (let i = 0; i < 512; i++) block.set([i, 12, 8 + i % 20, i / 256], 4 * i)
  const far = distantTrees(block)
  const counts = [0, 0]
  for (let i = 0; i < far.length; i += 4) {
    const start = 4 * far[i]
    assert.deepEqual(far.subarray(i, i + 4), block.subarray(start, start + 4))
    counts[Math.floor(far[i + 3])]++
  }
  assert.deepEqual(counts, [32, 32])
  assert.equal(distantTrees(new Float32Array()).length, 0)
})

test('a fast crossing loads both visible rings before their distant corners', () => {
  const world = createWorld(458)
  const span = tile * cell
  for (const p of pendingPages(world, span, 0)) world.slots[pageIndex(p.x, p.z)] = p
  for (const p of distantPages(world, span, 0)) world.farSlots[(p.x & 7) + 8 * (p.z & 7)] = p

  // The horizon moves halfway between two near-cache replacements.
  const before = streamingPages(world, 2 * span - 1, 0)
  assert.ok(before.every((job) => !job.far))
  const after = streamingPages(world, 2 * span + 1, 0)
  const horizon = after.findIndex((job) => job.far)
  assert.ok(horizon > 0)
  assert.ok(after.slice(horizon).some((job) => !job.far))
  assert.equal(after[horizon].page.x, 4)
})

test('the starting river crosses multiple pages and descends from the divide', () => {
  const world = createWorld(458)
  const section = (z: number) => survey(world, river(z, world.seed), z)
  for (let z = -13000; z <= 1600; z += cell) {
    const { h, water } = section(z)
    assert.ok(h < water, 'dry channel at ' + z)
  }
  assert.ok(section(-3000).water > section(-13000).water)
})

test('inland lakes keep a level surface above the eroded bed when streamed in', () => {
  const world = createWorld(458)
  const x = 28416, z = 8064
  const { water, h } = survey(world, x, z)
  assert.ok(water > 0 && water > h)
  const span = tile * cell
  generatePage(world, { x: Math.floor(x / span), z: Math.floor(z / span) })
  for (const offset of [-2 * cell, 0, 2 * cell]) {
    assert.equal(biome(world, x + offset, z), 'Lake')
    assert.ok(Math.abs(surface(world, x + offset, z) - water) < 0.001)
  }
})

test('both tributaries remain submerged as they enter the tundra inlet', () => {
  const world = createWorld(458)
  for (const x of [14, 15]) for (const z of [-17, -16]) generatePage(world, { x, z })
  // Follow each channel from upstream of the old dry reaches to their shared outlet.
  const mouth = [22520, -24976]
  for (const path of [
    [[23477, -24048], [23397, -24234], [23229, -24456], [23020, -24625], [22781, -24830], mouth],
    [[23814, -24930], [23526, -25012], [23330, -24988], [23177, -25012], [22778, -24993], mouth],
  ]) {
    let previous = Infinity
    for (let i = 1; i < path.length; i++) {
      const [x, z] = path[i - 1]
      const dx = path[i][0] - x,
        dz = path[i][1] - z
      const n = Math.ceil(Math.hypot(dx, dz) / cell)
      for (let j = 0; j <= n; j++) {
        const px = x + (dx * j) / n,
          pz = z + (dz * j) / n
        const water = sample(world.water, px, pz)
        assert.ok(ground(world, px, pz) < water)
        assert.ok(water <= previous + 0.01)
        previous = water
      }
    }
    assert.equal(previous, 0)
  }
})

test('a coastal lake stays level over a varied bed, including the outer coves', () => {
  const world = createWorld(458)
  const x = -20880,
    z = 5592
  const datum = survey(world, x, z).water
  const depths = new Set<number>()
  for (let i = -32; i <= 32; i++)
    for (let j = -32; j <= 32; j++) {
      const { lake, h, water } = survey(world, x + cell * i, z + cell * j)
      if (!lake) continue
      assert.equal(water, datum)
      assert.ok(h < water)
      depths.add(Math.floor(water - h))
    }
  assert.ok(depths.size > 24)
})

test('regional runoff crosses a four-tile junction exactly as it crosses one large tile', () => {
  const mountain = (x: number, z: number) => ({
    h: 2200 + 0.4 * Math.abs(x - z * 0.42 - 1700) - 0.29 * z,
    water: 0,
    temp: 0.3,
    dry: 0,
    wet: 0.5,
  })
  function sampleCut(side: number) {
    const field = regionalErosion(901, 96, side, mountain)
    for (const _ of field.prepare(24, 24, 16)) {
      /* Drain the incremental solver. */
    }
    const cut = []
    for (let z = 24; z <= 40; z++)
      for (let x = 24; x <= 40; x++) cut.push(field.incision(x * 96, z * 96, mountain(x * 96, z * 96).h))
    return cut
  }
  const whole = sampleCut(64)
  assert.ok(Math.min(...whole) < -10)
  assert.deepEqual(sampleCut(32), whole)
})

test('horizon tiles match the local eroded heights and water levels in mountains and lakes', () => {
  const world = createWorld(458)
  for (const page of [
    { x: -3, z: -5 },
    { x: -14, z: 3 },
  ]) {
    generateDistant(world, { x: Math.floor(page.x / 4), z: Math.floor(page.z / 4) })
    generatePage(world, page)
    for (let z = page.z * tile; z < (page.z + 1) * tile; z += 4)
      for (let x = page.x * tile; x < (page.x + 1) * tile; x += 4) {
        const k = 4 * (((x / 4) & 511) + ((z / 4) & 511) * 512)
        const far = (256 * world.far[k] + world.far[k + 1]) / 12 - 256
        const local = sample(world.initial, x * cell, z * cell)
        assert.ok(Math.abs(local - far) <= 1 / 24 + 0.001)
        const datum = (256 * world.farWater[k / 2] + world.farWater[k / 2 + 1]) / 32
        assert.ok(Math.abs(sample(world.water, x * cell, z * cell) - datum) <= 1 / 64 + 0.001)
      }
  }
})
