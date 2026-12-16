import { test } from 'node:test'
import assert from 'node:assert/strict'
import { civilisation, generations, independence, industry, sailing, statehood } from '../src/civilisation.ts'
import { generatePlanet } from '../src/geology.ts'
import { migrate, resources } from '../src/migration.ts'
import { countries, readSociety, trade } from '../src/societyMap.ts'
import { sphere } from '../src/sphere.ts'

const p = generatePlanet(458, sphere(80))
const s = civilisation(p)

test('seeded origins lead to settlements with traceable cultural ancestry', () => {
  const copy = civilisation({ ...p })
  assert.deepEqual(copy.arrival, s.arrival)
  assert.deepEqual(copy.towns, s.towns)
  assert.deepEqual(copy.owner, s.owner)
  assert.ok(s.origins.length && s.cultures.length > s.origins.length)
  for (const [k, family] of s.cultures.entries()) {
    assert.ok(family.parent <= k)
    if (!family.parent) assert.ok(s.origins.includes(family.cell))
    else assert.ok(s.cultures[family.parent - 1].born <= family.born)
  }
  for (const t of s.towns) {
    assert.ok(p.height[t.cell] > 0 && !p.lakeDepth[t.cell])
    assert.ok(s.culture[t.cell] && s.arrival[t.cell] && s.arrival[t.cell] <= t.founded)
    assert.equal(t.history[0], 0)
    assert.equal(t.history[generations], t.population)
    assert.equal(t.history[t.founded - 1], 0)
    assert.ok(t.history[t.founded] > 0)
    assert.equal(t.peak, Math.max(...t.history))
    assert.equal(s.owner[t.cell], t.country)
    assert.equal(s.towns[s.countries[t.country].capital].country, t.country)
  }
})

test('fertile islands require a voyage and can remain unreached', () => {
  const grid = p.grid
  const i = grid.size * grid.size / 2 + grid.size / 2
  const across = i + 3, remote = i + 5 * grid.size ** 2
  const height = new Float32Array(p.height.length).fill(-50)
  for (const cell of [i, across, remote]) height[cell] = 100
  const islands = { ...p, grid, height, ocean: Uint8Array.from(height, h => Number(h < 0)),
    lakeDepth: new Float32Array(height.length) }
  const r = resources(islands)
  r.habitat.fill(0)
  r.habitat[i] = 1
  r.fertility[across] = r.fertility[remote] = 1
  const { origins, arrival, culture } = migrate(islands, r)
  assert.deepEqual(origins, [i])
  assert.ok(arrival[across] >= sailing)
  assert.equal(arrival[remote], 0)
  assert.equal(culture[remote], 0)
})

test('roads stay on land and shipping connects ports across the sea', () => {
  assert.ok(s.routes.some(r => r.sea))
  assert.ok(s.routes.some(r => r.rail))
  for (const { from, to, path, sea, rail, opened } of s.routes) {
    assert.equal(path[0], s.towns[from].cell)
    assert.equal(path.at(-1), s.towns[to].cell)
    if (sea) assert.ok(!rail && s.towns[from].port && s.towns[to].port && opened >= sailing)
    for (let k = 1; k < path.length; k++) {
      const i = path[k-1], j = path[k]
      assert.ok(p.grid.neighbors.subarray(8*i, 8*i+8).includes(j))
      if (k < path.length-1) assert.equal(!!p.ocean[j], sea)
      assert.ok(!p.lakeDepth[j] && opened >= s.arrival[j])
    }
  }
})

test('shipments account for every freight load and international trade balances', () => {
  const importers = new Set(s.shipments.filter(v => v.good === 0).map(v => v.to))
  const loads = new Map(s.routes.map(r => [r, r.cargo.map(() => 0)]))
  assert.ok(s.shipments.some(v => v.good === 4 && v.legs.length > 1))
  for (const { from, to, good, volume, legs } of s.shipments) {
    const source = s.towns[from]
    if (good === 0) assert.ok(!importers.has(from))
    if (good >= 1 && good <= 3) {
      assert.equal(source.mine, good)
      assert.equal(s.mineral[source.cell], good)
    }
    if (good === 4) assert.ok(source.industry > 0)
    let at = from
    for (const r of legs) {
      assert.ok(r.from === at || r.to === at)
      at = r.from === at ? r.to : r.from
      loads.get(r)![good] += volume
    }
    assert.equal(at, to)
  }
  for (const [r, freight] of loads) {
    assert.deepEqual(r.cargo, freight)
    assert.equal(r.traffic, freight.reduce((a,b) => a+b))
  }
  const imports = s.countries.reduce((sum,c) => sum+c.imports, 0)
  assert.ok(imports > 0)
  assert.equal(imports, s.countries.reduce((sum,c) => sum+c.exports, 0))
})

test('scrubbing the map uses the borders and shipments of the selected generation', () => {
  const town = s.towns.find(t => t.firstCountry !== t.country && t.founded < statehood)
  assert.ok(town)
  const owner = (g: number) => readSociety(p, countries, town.cell, g).values.find(([k]) => k === 'Country')?.[1]
  assert.equal(owner(statehood - 1), undefined)
  assert.equal(owner(independence - 1), s.countries[town.firstCountry].name)
  assert.equal(owner(independence), s.countries[town.country].name)
  assert.equal(s.economy[industry - 1].mines.size, 0)
  assert.ok(s.economy[industry].mines.size > 0)
  assert.equal(s.economy[generations].shipments, s.shipments)
  const first = s.economy.findIndex(e => e.shipments.length)
  const largest = s.economy[first].shipments.reduce((a,b) => a.volume > b.volume ? a : b)
  const buyer = s.towns[largest.to].cell
  assert.equal(readSociety(p, trade, buyer, first - 1).story, '')
  assert.ok(readSociety(p, trade, buyer, first).story.includes(s.towns[largest.from].name))
})
