import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendBlock } from '../src/settlements.ts'
import { cityGlow } from '../src/skyglow.ts'
import { cityPlan, planCity, contains, lots, overlaps, type Plot } from '../src/cityPlan.ts'
import {
  landscape,
  garden,
  patio,
  crossing,
  path,
  play,
  loading,
  corners,
  type Home,
} from '../src/neighbourhood.ts'

const site = {
  x: 0,
  z: 0,
  c: 1,
  s: 0,
  phase: 458,
  radius: 1800,
  town: { population: 350000, traffic: 2000, industry: 120, port: true, mine: 0 },
}
const river = (x: number) => ({ h: x > 380 && x < 490 ? -2 : 5 + 0.003 * Math.abs(x), water: 0 })
const survey = () =>
  cityPlan(
    site,
    river,
    () => false,
    (_, z) => Math.abs(z),
  )

test('skyglow follows occupied blocks when the town moves to a rotated chart', () => {
  const block = survey().blocks[0]
  const glow = cityGlow({ ...site, x: 12340, z: 970, c: 0.6, s: 0.8 })
  // Two blocks straddle a chart grid line but share the town centre.
  glow.add({ ...block, x: 12340, z: 670, density: 1, level: 30 })
  glow.add({ ...block, x: 12340, z: 1270, density: 1, level: 60 })
  // Along the town's main axis, a smaller suburb has its own weaker glow.
  glow.add({ ...block, x: 12880, z: 1690, density: 0, level: 18 })
  const pools: number[][] = []
  glow.emit((...pool) => pools.push(pool))
  assert.equal(pools.length, 2)
  assert.deepEqual(pools[0].slice(0, 3).map(Math.round), [12340, 970, 45])
  assert.deepEqual(pools[1].slice(0, 3).map(Math.round), [12880, 1690, 18])
  assert.ok(pools[0][3] > pools[1][3])
})

test('avenues cross to dry banks, and every block fronts the connected network', () => {
  const { streets, blocks } = survey()
  const reached = new Set([streets[0].a])
  for (const a of reached)
    for (const l of a.links) {
      reached.add(l.a)
      reached.add(l.b)
    }
  assert.ok(streets.some((l) => l.avenue && Math.min(l.a.x, l.b.x) <= 380 && Math.max(l.a.x, l.b.x) >= 490))
  assert.ok(streets.some((l) => !l.avenue))
  for (const a of reached) assert.ok(river(a.x).h > 0)
  for (const b of blocks) {
    assert.ok(
      b.corners.some(
        (a) => reached.has(a) && a.links.some((l) => b.corners.includes(l.a) && b.corners.includes(l.b)),
      ),
    )
    assert.ok(river(b.x).h > 0)
    lots(b, site.town.population, (x, z, a, d, c, s) => {
      for (const i of [-1, 1])
        for (const j of [-1, 1]) assert.ok(contains(b, x + i * c * a - j * s * d, z + i * s * a + j * c * d))
    })
  }
})

test('districts are reproducible, with transition blocks and an avenue hospital', () => {
  const { blocks } = survey()
  // Count terrain probes between scheduler checkpoints. A wall clock
  // assertion would measure the load on the test machine too.
  let probes = 0
  const work = planCity(site, (x) => {
    probes++
    return river(x)
  }, () => false, (_, z) => Math.abs(z))
  let step
  do {
    probes = 0
    step = work.next()
    assert.ok(probes < 1000, `Uninterrupted city survey made ${probes} probes`)
  } while (!step.done)
  assert.deepEqual(
    blocks.map((b) => b.zone),
    step.value.blocks.map((b) => b.zone),
  )
  assert.ok(blocks.some((b) => b.zone === 'High-rise'))
  assert.ok(blocks.some((b) => b.zone === 'Industry'))
  assert.ok(blocks.some((b) => b.zone === 'Waterfront'))
  const hospitals = blocks.filter((b) => b.zone === 'Hospital')
  assert.equal(hospitals.length, 1)
  assert.ok(hospitals[0].corners.some((a) => a.links.some((l) => l.avenue)))
  for (const b of blocks.filter((b) => b.zone === 'Industry')) {
    for (const n of blocks.filter((n) => n.corners.filter((p) => b.corners.includes(p)).length === 2))
      assert.ok(!['Hospital', 'Houses', 'High-rise'].includes(n.zone))
  }
})

test('industrial yards fit storage in the gaps behind the loading bays', () => {
  let stacks = 0,
    tanks = 0
  for (const b of survey().blocks.filter((b) => b.zone === 'Industry')) {
    const plots: Home[] = []
    lots(b, site.town.population, (x, z, a, d, c, s, _, style) => {
      const slot = { x, z, a, d, c, s, style }
      if (style >= 4) {
        assert.ok(corners(slot).every((p) => contains(b, p.x, p.z)))
        assert.ok(plots.every((p) => !overlaps(p, slot)))
        assert.ok(
          plots.some(
            (p) =>
              p.style < 4 &&
              p.c === c &&
              p.s === s &&
              Math.abs((z - p.z) * c - (x - p.x) * s - p.d - 14) < 1e-6 &&
              Math.abs((x - p.x) * c + (z - p.z) * s) <= 8.01,
          ),
        )
        if (style === 4.75) tanks++
        else stacks++
      }
      plots.push(slot)
    })
    const surfaces: number[] = []
    landscape(
      b,
      plots,
      () => true,
      (_, m) => surfaces.push(m),
      () => {},
      () => {},
    )
    assert.ok(surfaces.includes(loading))
  }
  assert.ok(stacks && tanks)
})

test('gentle slopes get stepped building pads, leaving steep terrain clear', () => {
  const { blocks } = cityPlan(
    site,
    (x, z) => ({ h: 300 + 0.08 * z + Math.max(0, x - 500), water: 0 }),
    () => false,
    () => Infinity,
  )
  assert.ok(blocks.length > 100)
  assert.ok(new Set(blocks.map((b) => b.level)).size > 10)
  for (const b of blocks) {
    assert.equal(b.level % 3, 0)
    assert.ok(b.x < 550)
  }
})

test('street tiles agree on every exit and form locally aligned irregular blocks', () => {
  const { streets } = survey()
  const junctions = new Set(streets.flatMap((l) => [l.a, l.b]))
  const degrees = new Set([...junctions].map((j) => j.links.length))
  assert.ok(degrees.has(2) && degrees.has(3) && degrees.has(4))
  for (const l of streets) {
    assert.ok(l.a.links.includes(l) && l.b.links.includes(l))
    assert.ok(l.length > 30)
  }
  const bearings = new Set(streets.map(({ a, b }) => Math.round(Math.atan2(a.z - b.z, a.x - b.x) * 12)))
  assert.ok(bearings.size > 20)
  const signature = (edges: typeof streets) => edges.map((l) => [l.a.x, l.a.z, l.b.x, l.b.z])
  assert.deepEqual(signature(streets), signature(survey().streets))
})

test('shoreline development follows a sloping bank and grows with the town', () => {
  const bank = (x: number, z: number) => ({ water: 35, h: 35 + (450 + 0.18 * z - x) * 0.065 })
  function plan(population: number) {
    return cityPlan(
      { ...site, town: { ...site.town, population } },
      bank,
      () => false,
      () => Infinity,
    )
  }
  const { fronts, junctions } = plan(350000)
  const shops = fronts.filter((f) => f.shop)
  const terraces = fronts.flatMap((f) => (f.terrace ? [f.terrace] : []))
  assert.ok(terraces.length)
  for (const p of terraces) {
    assert.ok(bank(p.x, p.z).h > 35)
    for (const q of [...terraces, ...shops.map((f) => f.shop!)]) {
      if (p !== q) assert.ok(Math.hypot(p.x - q.x, p.z - q.z) >= 22)
    }
  }
  assert.ok(shops.length > plan(500).fronts.filter((f) => f.shop).length)
  assert.ok(fronts.some((f) => f.access))
  assert.ok(fronts.some((f) => f.pier))
  for (const f of fronts) {
    assert.ok(Math.abs(bank(f.x, f.z).h - f.water) < 0.01)
    if (f.shop) assert.ok(bank(f.shop.x, f.shop.z).h > f.water)
    if (f.pier) assert.ok(bank(f.x + f.s * 60, f.z - f.c * 60).h < f.water)
    if (f.access) assert.ok(junctions.includes(f.access))
  }
})

test('both banks share paving joints through bends and end at streets around reserved land', () => {
  const river = (x: number, z: number) => {
    const water = 40 + z / 200
    const bank = Math.abs(x - 320 - 90 * Math.sin(z / 230)) - 34
    return { water, h: water + bank * 0.1 }
  }
  const reserved = (x: number, z: number) => x < 340 && Math.abs(z) < 120
  const { fronts } = cityPlan(site, river, reserved, () => Infinity)
  const banks = new Set<number>()
  let length = 0, longest = 0
  for (const [i, f] of fronts.entries()) {
    const previous = fronts[i - 1]
    if (previous?.walk[1] !== f.walk[0]) {
      assert.ok(f.access)
      if (previous) assert.ok(previous.access)
      length = 0
    } else {
      assert.equal(previous.walk[2], f.walk[3])
    }
    length += 2 * f.half
    longest = Math.max(longest, length)
    banks.add(Math.sign(f.s))
    for (const [j, p] of f.walk.entries()) {
      const q = f.walk[(j + 1) % 4], r = f.walk[(j + 2) % 4]
      assert.ok((q.x - p.x) * (r.z - p.z) > (q.z - p.z) * (r.x - p.x))
      const { h, water } = river(p.x, p.z)
      assert.ok(h > water && !reserved(p.x, p.z))
    }
  }
  assert.ok(fronts.at(-1)?.access)
  assert.equal(banks.size, 2)
  assert.ok(longest > 500)
})

test('shallow ground alone cannot create a waterfront without a waterline', () => {
  const inland = cityPlan(
    site,
    () => ({ water: 4, h: 8 }),
    () => false,
    () => Infinity,
  )
  assert.ok(inland.blocks.length)
  assert.equal(inland.fronts.length, 0)
  assert.ok(inland.blocks.every((b) => b.zone !== 'Waterfront'))
})

test('private gardens fit behind houses and public paths meet the street', () => {
  const materials = new Set<number>()
  for (const block of survey().blocks) {
    const homes: Home[] = []
    lots(block, site.town.population, (x, z, a, d, c, s, _, style) => homes.push({ x, z, a, d, c, s, style }))
    const occupied: Plot[] = [...homes]
    const entries: Plot[] = []
    landscape(
      block,
      homes,
      () => true,
      (points, material) => {
        materials.add(material)
        const [p, q, , r] = points
        const a = Math.hypot(q.x - p.x, q.z - p.z) / 2,
          d = Math.hypot(r.x - p.x, r.z - p.z) / 2
        const plot = {
          x: (p.x + points[2].x) / 2,
          z: (p.z + points[2].z) / 2,
          a,
          d,
          c: (q.x - p.x) / (a * 2),
          s: (q.z - p.z) / (a * 2),
        }
        if (material >= garden && material <= patio) {
          assert.ok(points.every((t) => contains(block, t.x, t.z)))
          assert.ok(occupied.every((other) => !overlaps(plot, other)))
          assert.ok(
            homes.some(
              (h) =>
                Math.hypot(plot.x - h.x + h.s * (h.d + d + 0.05), plot.z - h.z - h.c * (h.d + d + 0.05)) <
                0.001,
            ),
          )
          occupied.push(plot)
        }
        if (material === path) entries.push(plot)
        if (material === crossing) {
          assert.ok(entries.some((e) => Math.hypot(e.x - e.a * e.c - plot.x, e.z - e.a * e.s - plot.z) < 11))
          assert.ok(
            block.corners.some((p, i) => {
              const q = block.corners[(i + 1) % 4]
              return (
                p.links.some((l) => l.a === q || l.b === q) &&
                Math.abs((q.x - p.x) * (plot.z - p.z) - (q.z - p.z) * (plot.x - p.x)) < 0.001
              )
            }),
          )
        }
      },
      () => {},
      () => {},
    )
  }
  for (const kind of [garden, patio, play, crossing]) assert.ok(materials.has(kind))
})

test('distant blocks preserve roof area, individual tower heights and open parks', () => {
  const { blocks } = survey()
  const distant: number[] = []
  let area = 0
  const towers: number[] = []
  for (const block of blocks) {
    const start = distant.length
    appendBlock(distant, block, site.town.population, () => [])
    if (block.zone === 'Park') assert.equal(distant.length, start)
    lots(block, site.town.population, (x, z, a, d, c, s, h, style) => {
      area += a * d
      if (style >= 2 && style < 3) towers.push(x, z, h)
    })
  }
  let covered = 0
  const skyline: number[] = []
  for (let k = 0; k < distant.length; k += 8) {
    covered += distant[k + 2] * distant[k + 3]
    if (distant[k + 7] >= 2 && distant[k + 7] < 3)
      skyline.push(distant[k], distant[k + 1], distant[k + 6])
  }
  assert.ok(towers.length > 0)
  assert.deepEqual(skyline, towers)
  assert.ok(Math.abs(area - covered) < 1e-6)
})
