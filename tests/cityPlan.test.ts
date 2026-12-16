import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cityPlan, contains, lots } from '../src/cityPlan.ts'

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

test('avenues cross to dry banks, and every block fronts the connected network', () => {
  const { streets, blocks } = survey()
  const hub = streets.flatMap((l) => [l.a, l.b]).find((a) => a.x === 0 && a.z === 0)
  assert.ok(hub)
  const reached = new Set([hub])
  for (const a of reached)
    for (const l of a.links) {
      reached.add(l.a)
      reached.add(l.b)
    }
  assert.ok(streets.some((l) => l.avenue && l.a.x <= 380 && l.b.x >= 490))
  assert.ok(streets.some((l) => !l.avenue))
  for (const a of reached) assert.ok(river(a.x).h > 0)
  for (const b of blocks) {
    assert.ok(
      b.corners.some(
        (a) => reached.has(a) && a.links.some((l) => b.corners.includes(l.a) && b.corners.includes(l.b)),
      ),
    )
    assert.ok(river(b.x).h > 0)
    lots(b, site.town.population, (x, z) => assert.ok(contains(b, x, z)))
  }
})

test('districts are reproducible, with transition blocks and an avenue hospital', () => {
  const { blocks } = survey()
  assert.deepEqual(
    blocks.map((b) => b.zone),
    survey().blocks.map((b) => b.zone),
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

test('street tiles agree on every exit and form straight runs, T junctions and crossroads', () => {
  const { streets } = survey()
  const junctions = new Set(streets.flatMap((l) => [l.a, l.b]))
  const degrees = new Set([...junctions].map((j) => j.links.length))
  assert.ok(degrees.has(2) && degrees.has(3) && degrees.has(4))
  for (const l of streets) {
    assert.ok(l.a.links.includes(l) && l.b.links.includes(l))
    assert.ok(l.a.x === l.b.x || l.a.z === l.b.z)
  }
  const signature = (edges: typeof streets) => edges.map((l) => [l.a.x, l.a.z, l.b.x, l.b.z])
  assert.deepEqual(signature(streets), signature(survey().streets))
})
