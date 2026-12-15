import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formerCollisions, velocity } from '../src/deformation.ts'
import { boundary, contact, displacement, generatePlanet, type Vector } from '../src/geology.ts'
import { orientation, unproject } from '../src/globe.ts'
import { cellAt, sphere } from '../src/sphere.ts'

test('rotating plates are stationary at the pole and move tangentially at the equator', () => {
  assert.deepEqual(velocity([0, 1, 0], 0, 1, 0), [0, 0, 0])
  assert.deepEqual(velocity([0, 1, 0], 0, 0, 1), [1, 0, 0])
  assert.deepEqual(velocity([0, 1, 0], 1, 0, 0), [0, 0, -1])
})

test('old continental ranges follow shortening and reverse sides when the motion reverses', () => {
  const grid = sphere(56)
  const crust = new Float32Array(grid.area.length).fill(1)
  const rise = (left: Vector, right: Vector) => formerCollisions(grid, crust, [
    { center: [-1, 0, 0], rotation: left }, { center: [1, 0, 0], rotation: right },
  ])
  const east: Vector = [0, 0.65, 0], west: Vector = [0, -0.65, 0]
  const front = cellAt(grid.size, 0, 0, 1), back = cellAt(grid.size, 0, 0, -1)
  const forward = rise(east, west), reverse = rise(west, east)
  assert.ok(forward[front] > 0 && forward[back] === 0)
  assert.ok(reverse[front] === 0 && reverse[back] > 0)
  assert.ok(!rise(east, east).some(Boolean))
  assert.ok(!rise([1, 0, 0], [-1, 0, 0]).some(Boolean))
  crust.set(grid.x.map(x => Number(x < 0)))
  assert.ok(!rise(east, west).some(Boolean))
})

test('normal motion and crust distinguish mountain belts, sinking slabs, rifts and spreading', () => {
  const close = boundary(-1, 0, true, true, true)
  const slab = boundary(-1, 0, true, false, false)
  const arc = boundary(-1, 0, false, false, false)
  const slide = boundary(-0.2, 1, true, true, true)
  const rift = boundary(1, 0, true, false, true)
  const ridge = boundary(1, 0, true, false, false)
  assert.equal(close, contact.collision)
  assert.equal(slab, contact.subduction)
  assert.equal(arc, contact.arc)
  assert.equal(slide, contact.transform)
  assert.equal(rift, contact.rift)
  assert.equal(ridge, contact.ridge)
  const h = (kind: number, km = 0, upper = true) => displacement(kind, 1, km, upper, 0)
  assert.ok(h(close) > h(close, 20) && h(close, 20) > 0)
  for (const kind of [slab, arc]) {
    assert.ok(h(kind) < 0 && h(kind, 13) > 0 && h(kind, 13, false) <= 0)
  }
  assert.equal(h(slide), 0)
  assert.ok(h(rift) < 0 && h(rift, 8) > 0)
  assert.ok(h(ridge) > h(ridge, 24))
})

test('the same seed reproduces the terrain and every cell accounts for its elevation and water', () => {
  const grid = sphere(56)
  const a = generatePlanet(458, grid)
  const b = generatePlanet(458, grid)
  assert.deepEqual(a.height, b.height)
  assert.deepEqual(a.receiver, b.receiver)
  assert.notDeepEqual(a.plates, generatePlanet(459, grid).plates)
  const { base, height, uplift, erosion, lakeDepth, receiver, flow, plate, crust } = a
  const continental = new Set<number>(), oceanic = new Set<number>()
  let drained = 0, dry = 0, crossings = 0
  for (let i = 0; i < height.length; i++) {
    assert.ok(Math.abs(height[i] - (base[i] + uplift[i] - a.weathering[i] - a.glacial[i] - erosion[i] + a.deposition[i])) < 0.002)
    if (crust[i] > 0.5) continental.add(plate[i])
    else oceanic.add(plate[i])
    const j = receiver[i]
    if (a.ocean[i]) {
      assert.ok(height[i] <= 0)
      assert.equal(j, -1)
      drained += flow[i]
    } else {
      dry += grid.area[i]
      assert.ok(j >= 0 && height[i] + lakeDepth[i] >= height[j] + lakeDepth[j])
      if (Math.floor(i / grid.size ** 2) !== Math.floor(j / grid.size ** 2)) crossings++
    }
  }
  assert.ok([...continental].some(id => oceanic.has(id)))
  assert.ok(crossings > 0)
  assert.ok(Math.abs(drained / dry - 1) < 1e-6)
})

test('picking a rotated globe round-trips surface directions across faces and poles', () => {
  const { size, x, y, z } = sphere(12)
  for (let i = 0; i < x.length; i++) {
    const view = orientation(Math.atan2(x[i], z[i]), Math.asin(y[i]))
    assert.equal(cellAt(size, ...unproject(view, 0, 0)!), i)
  }
  const front = orientation(0, 0)
  assert.deepEqual(unproject(front, 0, 1), [0, 1, 0])
  assert.equal(unproject(front, 1, 1), undefined)
})
