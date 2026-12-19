import { airportNetwork, approachStart, localPoint, runwayNumber, sectorSize } from '../src/airports.ts'
import { relief } from '../src/relief.ts'
import { smooth } from '../src/noise.ts'
import { mat4, quat, vec3 } from 'gl-matrix'
import { contact } from '../src/landing.ts'
import { FlightCamera } from '../src/camera.ts'
import { WingtipTrails } from '../src/trails.ts'
import { layers } from '../src/overlays.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  N,
  mountains,
  generatePage,
  pageRows,
  pageIndex,
  pageRegion,
  createWorld,
  tile,
  pages,
  cell,
  pendingPages,
  river,
  survey,
  size,
  ground,
  surface,
  sample,
  biome,
} from '../src/terrain.ts'
import { Flight, input, departure, type Kind } from '../src/flight.ts'
import { densityRatio, gravity, loading, profiles, propulsion, trim } from '../src/aerodynamics.ts'
import { blockIndex, blockSize, plant, hitsTree } from '../src/forest.ts'
const world = mountains(458)
const strip = world.airports.nearest(0, 0)
const range = world.h
for (const p of world.slots) if (p) plant(world, p)

test('distant terrain replaces a page and regenerates exactly on the return flight', () => {
  const moving = createWorld(458)
  const page = { x: 0, z: 0 }
  const visit = (x: number) => {
    generatePage(moving, { x, z: 0 })
    plant(moving, { x, z: 0 })
    return [moving.h.slice(), moving.climate.slice(), moving.forest[0].slice()]
  }
  const initial = visit(page.x)
  assert.ok(moving.h.some((v, i) => v < moving.initial[i] - 0.05))
  assert.ok(moving.h.some((v, i) => v > moving.initial[i] + 0.05))
  const next = visit(pages)
  assert.notDeepEqual(next[0], initial[0])
  assert.notDeepEqual(next[1], initial[1])
  assert.deepEqual(visit(page.x), initial)
})
test('turning back mid-stream restores the evicted page and its map overlays', () => {
  const cache = createWorld(458)
  const page = { x: -1, z: 0 }
  const index = pageIndex(page.x, page.z)
  generatePage(cache, page)
  plant(cache, page)
  const layersToCheck = layers.filter((layer) => layer.data && layer.categories)
  const original = layersToCheck.map((layer) => layer.data!(cache))
  const heights = cache.h.slice()
  const originalClimate = cache.climate.slice()
  const interrupted = pageRows(cache, { x: page.x + pages, z: 0 })
  // Let generation overwrite some climate data before reversing course.
  while (!interrupted.next().done && cache.climate.every((v, i) => v === originalClimate[i])) continue
  assert.notDeepEqual(cache.climate, originalClimate)
  assert.equal(cache.slots[index], undefined)
  assert.ok(pendingPages(cache, 0, 0).some((p) => p.x === page.x && p.z === page.z))
  interrupted.return()
  generatePage(cache, page)
  plant(cache, page)
  assert.deepEqual(cache.h, heights)
  assert.deepEqual(cache.climate, originalClimate)
  for (const [i, layer] of layersToCheck.entries()) {
    const pixels = new Uint8Array(original[i].length)
    layer.data!(cache, pageRegion(page), pixels)
    assert.deepEqual(pixels, original[i], layer.name)
  }
})
test('fine relief follows the streamed world through a coordinate wrap', () => {
  const w = createWorld(458)
  const page = { x: pages + 1, z: -pages - 1 }
  generatePage(w, page)
  const x = tile * cell + 192,
    z = -240
  const u = x + size,
    v = z - size
  const i = x / cell + (N + z / cell) * N
  const amplitude = w.climate[i * 4 + 3] / 255
  assert.ok(amplitude > 0 && w.h[i] > 62)
  // At a lattice point the quadratic spline has weights 1:6:1 on each axis.
  const row = (k: number) => (w.h[k - 1] + 6 * w.h[k] + w.h[k + 1]) / 8
  const rounded = (row(i - N) + 6 * row(i) + row(i + N)) / 8
  // Gentler slopes only partially transition from the bilinear mesh to the spline.
  const bed = w.h[i] + smooth(0.04, 0.44, amplitude) * (rounded - w.h[i])
  const expected = bed + relief(u, v, w.seed, bed) * amplitude
  assert.ok(Math.abs(ground(w, x, z) - expected) < 1e-5)
  assert.equal(ground(w, u, v), ground(w, x, z))
  assert.notEqual(relief(u, v, w.seed, w.h[i]), relief(u + 768, v, w.seed, w.h[i]))
})
test('level alpine shelves retain fine relief while the runway stays flat', () => {
  const { initial, climate } = world
  let shelves = 0
  for (let i = N; i < initial.length - N; i++) {
    if (initial[i] < 1340 || i % N === 0 || i % N === N - 1) continue
    const rise = Math.hypot(initial[i + 1] - initial[i - 1], initial[i + N] - initial[i - N])
    if (rise > 2 * cell * 0.18) continue
    shelves++
    assert.ok(climate[4 * i + 3] > 230)
  }
  assert.ok(shelves > 0)
  for (let dz = -strip.halfLength; dz <= strip.halfLength; dz += 11) {
    assert.ok(
      Math.abs(ground(world, strip.x - dz * strip.sin, strip.z + dz * strip.cos) - strip.y) < 1e-6,
    )
  }
})
test('airport siting is seeded, survives sector eviction and rejects water and steep ground', () => {
  const flat = { h: 96, water: 0, temp: 0.6, volcanic: 0, marsh: 0 }
  const network = airportNetwork(7, cell, () => flat)
  const site = network.at(0, 0)
  assert.ok(site)
  network.at(16 * sectorSize, 0)
  assert.deepEqual(network.at(0, 0), site)
  assert.notDeepEqual(airportNetwork(99, cell, () => flat).at(0, 0), site)
  assert.equal(airportNetwork(7, cell, () => ({ ...flat, water: 100 })).at(0, 0), undefined)
  assert.equal(airportNetwork(7, cell, (x) => ({ ...flat, h: 250 + x })).at(0, 0), undefined)
})

test('an airport across the floating origin stays dry, clear and usable from both ends', () => {
  const w = createWorld(458)
  const a = w.airports.nearest(0, size / 2)
  assert.notEqual(a.name, strip.name)
  assert.equal(Math.abs(runwayNumber(a) - runwayNumber(a, true)), 18)
  const span = tile * cell
  for (const page of pendingPages(w, a.x, a.z)) {
    const dx = (page.x + 0.5) * span - a.x,
      dz = (page.z + 0.5) * span - a.z
    if (Math.max(Math.abs(dx), Math.abs(dz)) > span / 2 + a.halfLength + 550) continue
    generatePage(w, page)
    plant(w, page)
  }
  for (let d = -a.halfLength; d <= a.halfLength; d += 11) {
    for (const u of [-a.halfWidth, 0, a.halfWidth]) {
      const x = a.x - d * a.sin + u * a.cos,
        z = a.z + d * a.cos + u * a.sin
      assert.equal(biome(w, x, z), 'Airfield')
      assert.ok(Math.abs(ground(w, x, z) - a.y) < 1e-6)
      assert.ok(a.y > sample(w.water, x, z))
      assert.ok(!hitsTree(w, x, z, 0))
    }
  }
  for (const end of [a, { ...a, sin: -a.sin, cos: -a.cos, heading: a.heading + Math.PI }]) {
    const f = new Flight(w, 'approach', 'raptor', approachStart(end))
    for (let i = 0; i < 10 * 120 && f.status === 'flying'; i++) f.advance(w, 1 / 120)
    assert.equal(f.status, 'landed', f.reason)
    for (let i = 0; i < 14 * 120; i++) f.advance(w, 1 / 120, { ...input, throttle: -1, brake: true })
    assert.equal(f.speed, 0)
    const { across, aft } = localPoint(a, f.x + f.originX, f.z + f.originZ)
    assert.ok(Math.abs(aft) < a.halfLength && Math.abs(across) < a.halfWidth)
  }
})

function fly(f: Flight, seconds: number, controls: Partial<typeof input> = {}) {
  const stick = { ...input, ...controls }
  for (let i = 0; i < seconds * 120; i++) f.advance(world, 1 / 120, stick)
}
test('displayed forces account for the change in airborne momentum', () => {
  const f = new Flight(world, 'valley', 'raptor')
  fly(f, 0.8, { bank: 1, yaw: 1 })
  const velocity = vec3.scale(vec3.create(), f.track, f.speed)
  const dt = 1 / 120
  f.advance(world, dt, { ...input, brake: true })
  assert.ok(vec3.dot(velocity, f.loads.drag) < 0)
  assert.ok(vec3.length(f.loads.side) > 0)
  assert.equal(vec3.length(f.loads.support) + vec3.length(f.loads.friction), 0)
  for (const load of Object.values(f.loads)) vec3.scaleAndAdd(velocity, velocity, load, dt)
  assert.ok(vec3.distance(velocity, vec3.scale(vec3.create(), f.track, f.speed)) < 0.0001)
})

test('level flight over rising terrain loses clearance without a descent', () => {
  const f = new Flight(world, 'valley', 'raptor')
  const speed = f.speed, altitude = f.y, clearance = f.agl
  fly(f, 1, { throttle: 0.3 })
  assert.ok(f.speed > speed && f.speedRate > 0)
  assert.ok(f.agl < clearance - 1)
  assert.ok(Math.abs(f.y - altitude) < 0.05 && Math.abs(f.climb) < 0.05)
})

test('the G meter reads zero when only gravity accelerates the plane', () => {
  const f = new Flight(world, 'valley')
  f.speed = f.power = f.throttle = 0
  f.advance(world, 1 / 120)
  assert.ok(f.climb < 0)
  assert.equal(f.normalG, 0)
})

test('the G meter follows signed acceleration along the aircraft up axis in a bank', () => {
  for (const pitch of [-1, 1]) {
    const f = new Flight(world, 'valley', 'raptor')
    fly(f, 0.8, { bank: 1 })
    fly(f, 0.5, { pitch })
    const velocity = vec3.scale(vec3.create(), f.track, f.speed)
    const up = vec3.clone(f.up)
    const dt = 1 / 120
    f.advance(world, dt, { ...input, pitch })
    const delta = vec3.scale(vec3.create(), f.track, f.speed)
    vec3.subtract(delta, delta, velocity)
    delta[1] += gravity * dt
    vec3.normalize(up, vec3.add(up, up, f.up))
    assert.ok(Math.abs(f.normalG - vec3.dot(delta, up) / (gravity * dt)) < 0.01)
    assert.ok(pitch * f.normalG > 1)
  }
})

test('the runway supports the parked plane without phantom braking force', () => {
  const f = new Flight(world, 'runway', 'raptor')
  fly(f, 0.1, { brake: true })
  assert.ok(Math.abs(f.normalG - 1) < 1e-4)
  assert.ok(vec3.length(f.loads.friction) < 1e-5)
  assert.ok(vec3.length(vec3.add(vec3.create(), f.loads.support, f.loads.weight)) < 1e-5)
})

test('steering and braking share tire grip and report the sideways acceleration', () => {
  const f = new Flight(world, 'runway', 'raptor')
  f.speed = 45
  fly(f, 1, { yaw: 1 })
  const dt = 1 / 120
  for (const brake of [false, true]) {
    const right = vec3.clone(f.right)
    const velocity = vec3.scale(vec3.create(), f.track, f.speed)
    f.advance(world, dt, { ...input, yaw: 1, brake })
    assert.ok(vec3.dot(right, f.loads.friction) > 1)
    for (const load of Object.values(f.loads)) vec3.scaleAndAdd(velocity, velocity, load, dt)
    assert.ok(vec3.distance(velocity, vec3.scale(vec3.create(), f.track, f.speed)) < 0.0001)
    assert.ok(vec3.length(f.loads.friction) <= 0.72 * vec3.length(f.loads.support) + 1e-5)
  }
})

test('elevator and throttle change forces without instant attitude or velocity changes', () => {
  const f = new Flight(world, 'valley')
  fly(f, 0.4, { pitch: -1, throttle: 1 })
  assert.ok(f.pitchRate < 0 && f.climb < 0)
  const throttle = f.throttle
  const speed = f.speed
  fly(f, 0.5)
  assert.equal(f.throttle, throttle)
  assert.ok(f.speed > speed && f.path < -0.01)
  fly(f, 1.5, { pitch: 1 })
  assert.ok(f.climb > 0)
})

// Mean absolute changes for both directions of the recorded half-second
// pulses. Compare in degrees at release and 300 ms later, at each plane's cruise.
const handling = {
  cub: { pitch: [11.2, 14.2], path: [6.6, 12.1], bank: [11.2, 21.1], yaw: [5.9, 5.6] },
  raptor: { pitch: [17.1, 24.1], path: [13.4, 22.9], bank: [27.4, 46], yaw: [5.3, 4.8] },
  blackbird: { pitch: [5.9, 11.8], path: [2.2, 7.2], bank: [12.4, 21.3], yaw: [2.7, 4.5] },
} as const

test('manual pitch, flight path, bank and rudder follow the measured cruise response', () => {
  for (const kind of ['cub', 'raptor', 'blackbird'] as const) {
    for (const axis of ['pitch', 'bank', 'yaw'] as const) {
      for (const sign of [-1, 1]) {
        const f = new Flight(world, 'valley', kind)
        const angle = () => axis === 'yaw' ? f.heading : f[axis]
        const start = angle()
        const degrees = (180 / Math.PI) * sign
        function check(i: 0 | 1) {
          const label = kind + ' ' + axis + (i ? ' after release' : ' at release')
          const error = (angle() - start) * degrees - handling[kind][axis][i]
          assert.ok(Math.abs(error) < (axis === 'bank' ? 3 : 2), label + ' error ' + error)
          if (axis === 'pitch') {
            const pathError = f.path * degrees - handling[kind].path[i]
            assert.ok(Math.abs(pathError) < 3, label + ' path error ' + pathError)
          }
        }
        fly(f, 0.5, { [axis]: sign })
        check(0)
        fly(f, 0.3)
        check(1)
      }
    }
  }
})

test('releasing pitch stops the turn without springing back toward the old flight path', () => {
  for (const kind of ['cub', 'blackbird', 'raptor'] as const) {
    for (const pitch of [-1, 1]) {
      const f = new Flight(world, 'valley', kind)
      const start = f.pitch
      fly(f, 0.4, { pitch })
      const release = f.pitch
      assert.ok((release - start) * pitch > 0.025, kind)
      let peak = 0
      for (let i = 0; i < 240; i++) {
        fly(f, 1 / 120)
        const change = (f.pitch - release) * pitch
        peak = Math.max(peak, change)
        assert.ok(peak - change < 0.008, kind + ' pitch reversed')
      }
      assert.ok(peak < (kind === 'cub' ? 0.07 : 0.13), kind + ' kept rotating')
      assert.ok(f.path * pitch > 0.02, kind)
    }
  }
})

test('a rudder correction changes course and the nose settles into the new track', () => {
  for (const kind of ['cub', 'blackbird', 'raptor'] as const) {
    const f = new Flight(world, 'valley', kind)
    const start = f.heading
    fly(f, 0.5, { yaw: 1 })
    const course = Math.atan2(f.track[0], -f.track[2])
    assert.ok(f.heading > course && course > start, kind)
    fly(f, 2)
    assert.ok(f.heading > course && f.heading - start > 0.01, kind)
    assert.ok(Math.abs(vec3.dot(f.track, f.right)) < 0.01, kind)
  }
})

test('a short tap gives fine control and a reversal has to unwind the roll', () => {
  for (const kind of ['cub', 'blackbird', 'raptor'] as const) {
    const f = new Flight(world, 'valley', kind)
    fly(f, 0.1, { bank: 1, pitch: 1 })
    assert.ok(f.rollRate > 0 && f.pitchRate > 0)
    fly(f, 0.75)
    assert.ok(f.bank > 0 && f.bank < 0.06)
    assert.ok(f.path > 0 && f.path < (kind === 'raptor' ? 0.075 : 0.04))
    fly(f, 0.8, { bank: 1 })
    const rolling = f.rollRate
    assert.ok(rolling > 0.6)
    fly(f, 0.12, { bank: -1 })
    assert.ok(f.rollRate > 0 && f.rollRate < rolling)
    fly(f, 0.7, { bank: -1 })
    assert.ok(f.rollRate < -0.3)
  }
})

test('pulling above the reference stall speed can separate the flow, unloading restores it', () => {
  for (const kind of ['cub', 'blackbird', 'raptor'] as const) {
    const f = new Flight(world, 'valley', kind)
    f.speed = 1.16 * f.profile.stall
    f.power = f.throttle = 0
    let warned = false
    for (let i = 0; i < 360 && !f.stall; i++) {
      fly(f, 1 / 120, { pitch: 1, brake: true })
      if (!f.stall && f.stallWarning > 0.5) warned = true
    }
    assert.ok(warned && f.stall && f.speed > f.profile.stall, kind)
    assert.ok(f.alpha >= f.profile.critical)
    const nose = f.pitch
    fly(f, 1.5, { pitch: 1, brake: true })
    assert.ok(f.climb < -4 && f.pitch < nose)
    fly(f, 1, { pitch: -0.3, throttle: 1 })
    assert.ok(!f.stall && f.stallWarning === 0)
    assert.equal(f.status, 'flying')
  }
})

test('the Raptor settles after a correction in thin air even as it loses altitude', () => {
  const f = new Flight(world, 'valley', 'raptor')
  f.y = 24000
  f.speed = 0.9 * f.profile.stall / Math.sqrt(densityRatio(f.y))
  f.power = f.throttle = 1
  fly(f, 0.5, { pitch: 1, bank: 1, yaw: 1 })
  fly(f, 3.5)
  for (let i = 0; i < 4 * 120; i++) {
    fly(f, 1 / 120)
    assert.ok(Math.hypot(f.pitchRate, f.rollRate, f.yawRate) < 0.04)
  }
  assert.ok(f.climb < 0)
})

test('a steady pull in thin air stalls without repeatedly pitching up and down', () => {
  for (const [kind, altitude] of [['raptor', 24000], ['blackbird', 32000], ['spirit', 12000]] as const) {
    const f = new Flight(world, 'valley', kind)
    f.y = altitude
    f.speed = f.profile.stall / Math.sqrt(densityRatio(altitude))
    f.power = f.throttle = 1
    let stalled = false
    for (let i = 0; i < 8 * 120; i++) {
      fly(f, 1 / 120, { pitch: 1 })
      stalled ||= f.stall
      if (i >= 3 * 120) assert.ok(Math.abs(f.pitchRate) < 0.04, kind + ' pitch rate ' + f.pitchRate)
    }
    assert.ok(stalled && f.y < altitude, kind)
  }
})

test('braking adds drag and a slow wing cannot support the aircraft', () => {
  for (const kind of ['cub', 'blackbird', 'raptor'] as const) {
    const coast = new Flight(world, 'valley', kind)
    const brake = new Flight(world, 'valley', kind)
    fly(coast, 1)
    fly(brake, 1, { brake: true })
    assert.ok(brake.speed < coast.speed - 1)
    brake.speed = brake.profile.stall * 1.16
    brake.throttle = brake.power = 0
    const height = brake.y
    fly(brake, 6, { brake: true })
    assert.ok(brake.y < height - 20 && brake.climb < -5, kind)
    assert.ok(brake.pitch > brake.path)
  }
})

test('at zero airspeed and idle the aircraft falls freely even with full back pressure', () => {
  const f = new Flight(world, 'valley', 'raptor')
  const pitch = f.pitch
  f.speed = f.throttle = f.power = 0
  fly(f, 0.2, { pitch: 1, brake: true })
  assert.ok(Math.abs(f.climb + 9.81 * 0.2) < 0.01)
  assert.ok(Math.abs(f.pitch - pitch) < 0.001)
  assert.ok(f.stall)
})

test('parked controls move the surfaces without moving the airframe', () => {
  for (const kind of ['cub', 'blackbird', 'raptor', 'spirit'] as const) {
    const f = new Flight(world, 'runway', kind)
    const { pitch, y, heading } = f
    for (const sign of [1, -1]) {
      fly(f, 1, { pitch: sign, yaw: sign })
      const { left, right, elevator, rudder } = f.surfaces
      assert.ok(rudder * sign > 0)
      if (kind === 'blackbird' || kind === 'spirit') assert.ok(left * sign > 0 && right === left)
      else assert.ok(elevator * sign > 0)
      assert.ok(Math.abs(f.pitch - pitch) < 1e-6 && Math.abs(f.y - y) < 1e-6)
      assert.ok(Math.abs(f.heading - heading) < 1e-6)
    }
    fly(f, 1, { bank: 1 })
    assert.ok(f.surfaces.left < 0 && f.surfaces.right > 0 && Math.abs(f.bank) < 1e-6)
  }
})

test('Spirit yaw opens one split panel and braking opens both', () => {
  const f = new Flight(world, 'runway', 'spirit')
  fly(f, 1, { yaw: -1 })
  assert.ok(f.surfaces.leftBrake > 0 && f.surfaces.rightBrake === 0)
  fly(f, 1, { brake: true })
  assert.ok(f.surfaces.leftBrake > 0 && f.surfaces.leftBrake === f.surfaces.rightBrake)
  fly(f, 1, { brake: true, yaw: 1 })
  assert.ok(f.surfaces.rightBrake > f.surfaces.leftBrake)
})

test('Blackbird and Spirit runway starts skip short strips', () => {
  const field = createWorld(10)
  const start = (kind: Kind) => {
    const { x, z } = departure(field, 'runway', kind)
    return field.airports.at(x, z)
  }
  const nearest = field.airports.nearest(0, 0)
  assert.equal(nearest.halfLength * 2, 1200)
  assert.equal(start('cub'), nearest)
  assert.equal(start('raptor'), nearest)
  for (const kind of ['blackbird', 'spirit'] as const) {
    const jet = start(kind)
    assert.ok(jet && jet.halfLength * 2 >= 1600)
  }
})

test('runway starts stay parked with the wheels locked until a manual takeoff', () => {
  for (const kind of ['cub', 'raptor', 'blackbird', 'spirit'] as const) {
    const f = new Flight(world, 'runway', kind)
    const home = localPoint(strip, f.x + f.originX, f.z + f.originZ)
    assert.ok(Math.abs(home.across) < 0.01 && home.aft > 0 && home.aft < strip.halfLength)
    f.toggleGear()
    fly(f, 2)
    assert.equal(f.status, 'landed')
    assert.equal(f.speed, 0)
    assert.equal(f.agl, 0)
    assert.equal(f.gearExtension, 1)
    const power = { ...input, throttle: 1 }
    for (let i = 0; i < 25 * 120 && f.speed < f.takeoffSpeed; i++) f.advance(world, 1 / 120, power)
    assert.equal(f.status, 'landed')
    assert.ok(f.speed >= f.takeoffSpeed, kind)
    const pull = { ...input, pitch: 1 }
    for (let i = 0; i < 3 * 120 && f.status === 'landed'; i++) f.advance(world, 1 / 120, pull)
    assert.equal(f.throttle, 1)
    assert.ok(Math.abs(localPoint(strip, f.x + f.originX, f.z + f.originZ).aft) < strip.halfLength)
    assert.equal(f.status, 'flying')
    if (kind === 'blackbird') {
      const knots = (f.speed * Math.sqrt(densityRatio(f.y)) * 3600) / 1852
      assert.ok(Math.abs(knots - 210) < 5, String(knots))
    }
    fly(f, 0.5, pull)
    assert.ok(f.agl > 0)
    f.toggleGear()
    fly(f, 2)
    assert.equal(f.gearExtension, kind === 'cub' ? 1 : 0)
  }
})

test('holding S through liftoff keeps the tail clear and preserves power', () => {
  // Early, on cue with immediate gear retraction, and late pulls that used to skim the wheels.
  for (const [kind, offset, retract] of [
    ['blackbird', -10, false],
    ['blackbird', 0, true],
    ['blackbird', 8, false],
    ['cub', 2, false],
  ] as const) {
    const f = new Flight(world, 'runway', kind)
    fly(f, 3, { throttle: 1 })
    const rotate = f.takeoffSpeed + offset
    const stick = { ...input, pitch: 1 }
    for (let i = 0; i < 22 * 120 && f.status === 'landed'; i++)
      f.advance(world, 1 / 120, f.speed >= rotate ? stick : input)
    assert.equal(f.status, 'flying')
    if (retract) f.toggleGear()
    for (let i = 0; i < 2 * 120; i++) {
      f.advance(world, 1 / 120, stick)
      assert.equal(f.throttle, 1)
      // The Cub can briefly load its tailwheel after the mains leave the ground.
      if (kind !== 'cub') assert.equal(f.status, 'flying')
      const hit = contact(world, f)
      if (hit.part === 'Tail') assert.ok(f.y > hit.height, 'tail scraped the runway')
    }
    assert.equal(f.status, 'flying')
    assert.equal(f.gearExtension, retract ? 0 : 1)
    assert.ok(f.agl > 1)
  }
})

test('lowering the gear adds drag without taking away pitch control', () => {
  for (const kind of ['raptor', 'blackbird', 'spirit'] as const) {
    const clean = new Flight(world, 'valley', kind)
    const down = new Flight(world, 'valley', kind)
    down.toggleGear()
    down.gearExtension = 1
    const start = clean.pitch
    for (const f of [clean, down]) fly(f, 0.5, { pitch: 1 })
    assert.ok(down.speed < clean.speed, kind)
    assert.ok(down.pitch - start > 0.95 * (clean.pitch - start), kind)
  }
})

test('jets must finish extending the gear before runway contact', () => {
  for (const delay of [2, 6, 10]) {
    const f = new Flight(world, 'approach', 'raptor')
    f.toggleGear()
    fly(f, delay)
    f.toggleGear()
    fly(f, 7)
    if (delay === 2) assert.equal(f.status, 'landed')
    else assert.equal(f.reason, 'Gear not down')
  }
})

test('touchdown, rollout, braking and a second takeoff', () => {
  const f = new Flight(world, 'approach')
  const throttle = f.throttle
  fly(f, 18)
  assert.equal(f.status, 'landed')
  assert.equal(f.throttle, throttle)
  // Let the Cub settle back onto its tailwheel after braking.
  fly(f, 10, { throttle: -1, brake: true })
  assert.equal(f.speed, 0)
  fly(f, 11, { throttle: 1, pitch: 1 })
  assert.equal(f.status, 'flying')
  assert.ok(f.y > contact(world, f).height && f.climb > 0)
})
test('a fast flare can lift back off the runway even with the throttle closed', () => {
  for (const kind of ['cub', 'blackbird', 'raptor'] as const) {
    const f = new Flight(world, 'approach', kind)
    f.x = strip.x
    f.z = strip.z
    f.speed = 1.15 * f.landingSpeed
    f.throttle = 0
    // Start just above wheel contact so the extra lift cannot arrest the descent before touchdown.
    f.y = contact(world, f).height + 0.1
    for (let i = 0; i < 240 && f.status === 'flying'; i++) f.advance(world, 1 / 120)
    assert.equal(f.status, 'landed', kind)
    assert.ok(f.speed > f.landingSpeed)
    fly(f, 0.5, { pitch: 0.3 })
    assert.equal(f.throttle, 0)
    assert.equal(f.status, 'flying')
    assert.ok(f.climb > 0)
  }
})

test('the Blackbird can rebound and settle without a change in pilot input', () => {
  const f = new Flight(world, 'approach', 'blackbird')
  const throttle = f.throttle
  for (let i = 0; i < 8 * 120 && f.status === 'flying'; i++) f.advance(world, 1 / 120)
  assert.equal(f.status, 'landed')
  for (let i = 0; i < 120 && f.status === 'landed'; i++) f.advance(world, 1 / 120)
  assert.equal(f.status, 'flying')
  assert.ok(f.climb > 0 && f.y > contact(world, f).height)
  fly(f, 2)
  assert.equal(f.status, 'landed')
  assert.equal(f.throttle, throttle)
})

test('touchdown preserves drift and descent while the struts compress and rebound', () => {
  const f = new Flight(world, 'approach', 'raptor')
  f.x = strip.x
  f.z = strip.z
  f.y = contact(world, f).height + 0.01
  vec3.scaleAndAdd(f.track, f.track, f.right, 3 / f.speed)
  vec3.normalize(f.track, f.track)
  const sideways = () => vec3.dot(f.track, f.right) * f.speed
  const drift = sideways()
  const descent = f.climb
  fly(f, 1 / 120)
  assert.equal(f.status, 'landed')
  assert.ok(sideways() > 2 && sideways() < drift)
  assert.ok(f.climb > descent && f.climb < -2)
  assert.ok(f.loads.support[1] > gravity)
  assert.ok(f.normalG > 1)
  assert.ok(f.pitchRate < 0 && f.rollRate > 0)
  const height = f.y
  fly(f, 0.2)
  assert.ok(f.y < height && f.climb > 0)
  fly(f, 0.8)
  assert.ok(Math.abs(sideways()) < 1)
})

test('one wheel rolls the plane toward a cross slope while rising ground can overload the gear', () => {
  const field = createWorld(458)
  // Use a northbound synthetic plane of known grade for the wheel-contact test.
  const strip = { x: 1176, z: -3072, y: 144, heading: 0 }
  const arrive = (grade: number, cross: number) => {
    const f = new Flight(field, 'approach', 'raptor', strip)
    f.y = strip.y + f.profile.gear + 0.6
    for (let z = Math.floor(f.z / cell) - 8; z <= Math.ceil(f.z / cell) + 2; z++)
      for (let x = strip.x / cell - 1; x <= strip.x / cell + 1; x++)
        field.h[x + (N + z) * N] = strip.y + (f.z - z * cell) * grade + (x * cell - strip.x) * cross
    for (let i = 0; i < 120; i++) f.advance(field, 1 / 120)
    return f
  }
  const gentle = arrive(0.01, 0.16)
  assert.equal(gentle.status, 'landed')
  const { tires } = contact(field, gentle)
  assert.equal(tires.length, 1)
  assert.ok(tires[0].right > 0 && gentle.rollRate < 0)
  assert.ok(gentle.bank < 0 && gentle.bank > -Math.atan(0.16))
  assert.ok(Math.abs(gentle.path - Math.atan(0.01)) < 0.003)
  const hard = arrive(0.065, 0)
  assert.equal(hard.status, 'crashed')
  assert.equal(hard.reason, 'Hard impact')
  assert.match(hard.impactDetail, /^\d+\.\d m\/s into the ground/)
  assert.equal(hard.impact?.effect, 'explosion')
  assert.equal(arrive(0, 0.35).reason, 'Wing strike')
})

test('a high-speed hard touchdown explodes at the wheels', () => {
  const f = new Flight(world, 'approach', 'raptor')
  f.x = strip.x
  f.z = strip.z
  f.y = contact(world, f).height + 0.01
  f.speed = 694 / 3.6
  f.track[1] = -8.6 / f.speed
  vec3.normalize(f.track, f.track)
  f.advance(world, 1 / 120)
  assert.equal(f.reason, 'Hard impact')
  assert.equal(f.impactDetail, '8.6 m/s into the ground\nLanding gear overloaded · 5.5 m/s combined limit')
  assert.equal(f.impact?.effect, 'explosion')
})

test('both a nose dive and a slow wing strike explode at contact', () => {
  const dive = new Flight(world, 'approach', 'raptor')
  dive.y += 10 // Allow the nose to rotate below the extended wheels.
  fly(dive, 3, { pitch: -1 })
  assert.equal(dive.reason, 'Nose strike')
  assert.equal(dive.impact?.effect, 'explosion')
  assert.ok(dive.impact && dive.impact.y < dive.y - 3)

  const banked = new Flight(world, 'approach')
  fly(banked, 1, { bank: 1 })
  banked.x = strip.x
  banked.z = strip.z
  banked.y = strip.y + 2.4
  fly(banked, 0.2)
  assert.equal(banked.reason, 'Wing strike')
  assert.equal(banked.impact?.effect, 'explosion')
  assert.ok(banked.agl > 0)
})

test('wheels roll through excess forward speed but sideways drift can collapse them', () => {
  for (const drift of [0, 14]) {
    const f = new Flight(world, 'approach')
    f.x = strip.x
    f.z = strip.z
    f.y = contact(world, f).height + 0.01
    f.speed = 60
    vec3.scaleAndAdd(f.track, f.track, f.right, drift / f.speed)
    vec3.normalize(f.track, f.track)
    f.advance(world, 1 / 120)
    if (drift) assert.equal(f.reason, 'Sideways impact')
    else assert.equal(f.status, 'landed')
  }
})

test('a banked water crash frames the splash at the point of contact', () => {
  const f = new Flight(world, 'approach', 'raptor')
  fly(f, 1, { bank: 1 })
  f.x = river(0, 458)
  f.z = 0
  f.y = contact(world, f).height + 0.01
  f.speed = 300
  f.track[1] = -53 / f.speed
  vec3.normalize(f.track, f.track)
  f.advance(world, 1 / 120)
  assert.equal(f.reason, 'Water impact')
  assert.equal(f.impact?.effect, 'splash')
  const { x, y, z } = f.impact
  assert.ok(Math.hypot(x - f.x, z - f.z) > 5)
  assert.equal(y, surface(world, x, z))

  const camera = new FlightCamera()
  camera.update(f, 'chase', 1, world, 0.4)
  const hit = vec3.transformMat4(vec3.create(), [x, y, z], camera.matrix)
  assert.ok(Math.abs(hit[0]) < 0.001 && hit[2] < 0)
  assert.ok(Math.abs(camera.matrix[4]) < 0.001, 'horizon stays level')
})

test('a fast wingtip clips a tree between ticks even when the fuselage clears it', () => {
  const f = new Flight(world, 'approach', 'raptor')
  f.x = strip.x
  f.z = strip.z
  f.y = strip.y + 10
  f.speed = 600
  const x = f.x + 7 * f.right[0] + 2 * f.forward[0]
  const z = f.z + 7 * f.right[2] + 2 * f.forward[2]
  const forest = world.forest.slice()
  forest[blockIndex(Math.floor(x / blockSize), Math.floor(z / blockSize))] =
    new Float32Array([x, z, 16, 0])
  f.advance({ ...world, forest }, 1 / 60)
  assert.equal(f.reason, 'Tree strike')
  assert.equal(f.impact?.effect, 'explosion')
  assert.ok(Math.hypot(f.x - x, f.z - z) > 6)
})

test('scenic starts find each climate and clear their immediate flight path', () => {
  for (const [start, expected] of [
    ['forest', /Woodland|Pine forest/],
    ['desert', /Desert/],
    ['grassland', /Grassland/],
  ] as const) {
    const scene = createWorld(458)
    const site = departure(scene, start, 'cub')
    for (const page of pendingPages(scene, site.x, site.z)) {
      if (
        Math.hypot((page.x + 0.5) * tile * cell - site.x, (page.z + 0.5) * tile * cell - site.z) > 3700
      )
        continue
      generatePage(scene, page)
      plant(scene, page)
    }
    const f = new Flight(scene, start, 'cub', site)
    assert.match(biome(scene, site.x, site.z), expected)
    for (let i = 0; i < 60 * 14; i++) f.advance(scene, 1 / 60)
    assert.equal(f.status, 'flying')
  }
  const patch = world.forest.find((batch) => batch.length > 0)!
  assert.ok(hitsTree(world, patch[0], patch[1], 5))
  assert.ok(!hitsTree(world, strip.x, strip.z, 0))
})

test('tree overlays track the planted species and leave the runway clear', () => {
  const placement = layers.find((l) => l.name === 'Tree placement')!.data!(world)
  for (const patch of world.forest) {
    if (!patch.length) continue
    const index = Math.floor(patch[0] / (cell / 2)) + 2 * N * Math.floor(patch[1] / (cell / 2))
    assert.equal(placement[index], patch[3] < 1 ? 128 : 255)
  }
  const treeCell = (x: number) => Math.floor(x / (cell / 2)) & (2 * N - 1)
  const runway = treeCell(strip.x) + 2 * N * treeCell(strip.z)
  assert.equal(placement[runway], 0)
  assert.equal(world.maps.treeChance[runway], 0)
})

test('the erosion overlay distinguishes removal, no change and deposition', () => {
  const modified = { ...world, h: world.initial.slice() }
  modified.h[0] -= 25
  modified.h[2] += 25
  const values = layers.find((l) => l.name === 'Erosion & deposition')!.data!(modified)
  assert.ok(values[0] < values[1] && values[1] < values[2])
  assert.equal(values[1], 128)
  assert.notDeepEqual(world.initial, range)
})

test('the Blackbird outruns the Raptor from the valley up and peaks near 17 km', () => {
  function excessThrust(kind: 'blackbird' | 'raptor', height: number, speed: number) {
    const p = profiles[kind]
    const density = densityRatio(height)
    const level = trim(p, loading(p, speed, density), 0, 0, speed)
    return propulsion(p, speed, density) - level.thrust
  }

  // At each speed only the Blackbird should still accelerate in level flight.
  for (const [height, speed] of [[0, 480], [2000, 520], [10000, 700], [18000, 900]]) {
    assert.ok(excessThrust('blackbird', height, speed) > 0, String(height))
    assert.ok(excessThrust('raptor', height, speed) < 0, String(height))
  }
  assert.ok(excessThrust('blackbird', 17000, 950) > 0)
  assert.ok(excessThrust('blackbird', 17000, 990) < 0)
  assert.ok(excessThrust('blackbird', 40000, 950) < 0)
})

test('jets keep their bank on release and pull toward the top of the cockpit', () => {
  const fast = new Flight(world, 'valley', 'blackbird')
  const agile = new Flight(world, 'valley', 'raptor')
  for (const f of [fast, agile]) {
    fly(f, f === agile ? 0.8 : 0.6, { bank: 1, throttle: 1 })
    fly(f, 1.3)
    const bank = f.bank
    fly(f, 0.7)
    assert.ok(Math.abs(f.bank - bank) < 0.01)
    assert.ok(Math.abs(f.rollRate) < 0.001)
    const heading = f.heading
    fly(f, 1, { pitch: 1 })
    if (f === agile) {
      assert.ok(Math.abs(bank - Math.PI / 2) < 0.2)
      assert.ok(f.heading - heading > 0.36)
      assert.ok(f.climb < 0, 'a knife-edge bank cannot support the aircraft')
    } else {
      assert.ok(bank > 0.5 && bank < 0.7)
      assert.ok(f.heading - heading < 0.2)
    }
  }
  assert.ok(fast.speed > agile.speed * 1.3)
})

test('rolling through inverted and upright costs altitude without back pressure', () => {
  for (const kind of ['cub', 'blackbird', 'raptor'] as const) {
    const f = new Flight(world, 'valley', kind)
    const start = f.y
    for (const target of [-1, 1]) {
      for (let i = 0; i < 720 && f.up[1] * target < 0.8; i++) fly(f, 1 / 120, { bank: 1 })
      assert.ok(f.up[1] * target >= 0.8, kind)
    }
    assert.ok(f.y < start && f.climb < 0)
    assert.equal(f.status, 'flying')
  }
})

test('a roll leaves the earlier wingtip positions behind and loads the rising wing', () => {
  for (const kind of ['raptor', 'blackbird', 'spirit'] as const) {
    const f = new Flight(world, 'valley', kind)
    const trails = new WingtipTrails()
    fly(f, 0.4, { bank: 1 })
    trails.record(f, 0.4)
    const { points } = trails
    assert.ok(points[3] > points[7], kind)
    const first = points.slice(0, 12)
    fly(f, 0.1, { bank: 1 })
    trails.record(f, 0.5)
    assert.deepEqual(points.slice(12, 24), first)
    assert.ok(points[1] > first[1] && points[5] < first[5], kind)
  }
})

test('wingtip vapor forms under load and dissipates after unloading', () => {
  const f = new Flight(world, 'valley', 'raptor')
  const trails = new WingtipTrails()
  fly(f, 0.1)
  trails.record(f, 0.1)
  assert.equal(trails.count, 0)
  fly(f, 0.6, { pitch: 1 })
  trails.record(f, 0.7)
  assert.ok(trails.points[3] > 0 && trails.points[7] > 0)
  assert.ok(trails.points[9] < 0)
  vec3.zero(f.loads.lift)
  trails.record(f, 0.8)
  assert.ok(trails.count > 1)
  assert.equal(trails.points[3], 0)
  trails.record(f, 1.4)
  assert.equal(trails.count, 0)
})

test('a flyby tracks the aircraft from one fixed point across an origin wrap, then cuts', () => {
  const f = new Flight(world, 'valley', 'raptor')
  const camera = new FlightCamera()
  f.y = 5000
  f.z = -size / 2 + 40
  const frame = (time: number) => {
    camera.update(f, 'cinematic', time, world, 0)
    const target = vec3.transformMat4(vec3.create(), [f.x, f.y, f.z], camera.matrix)
    assert.ok(Math.hypot(target[0], target[1]) < 0.01 && target[2] < 0)
    return vec3.add(vec3.create(), camera.eye, [f.originX, 0, f.originZ])
  }
  const anchor = frame(0)
  f.z += size - 200
  f.originZ -= size
  assert.ok(vec3.distance(anchor, frame(1)) < 0.01)
  f.z -= 480
  assert.ok(vec3.distance(anchor, frame(3)) < 0.01)
  assert.ok(vec3.distance(anchor, frame(6)) > 100)
})

test('cinematic tracking moves on the runway and hands the current angle to manual orbit', () => {
  const f = new Flight(world, 'runway', 'spirit')
  const camera = new FlightCamera()
  camera.update(f, 'cinematic', 0, world, 0)
  const start = vec3.clone(camera.eye)
  for (let frame = 1; frame <= 180; frame++) {
    const before = vec3.clone(camera.forward)
    camera.update(f, 'cinematic', frame / 60, world, 0)
    const [x, y, z] = camera.eye
    assert.ok(y > surface(world, x, z))
    assert.ok(vec3.angle(before, camera.forward) < 0.02)
  }
  assert.ok(vec3.distance(start, camera.eye) > f.profile.chase / 2)
  const previous = vec3.clone(camera.eye)
  const direction = vec3.clone(camera.forward)
  camera.look(0.01, 0)
  camera.update(f, 'cinematic', 3 + 1 / 60, world, 0)
  assert.ok(vec3.distance(previous, camera.eye) < 1)
  assert.ok(vec3.angle(direction, camera.forward) < 0.02)
})

test('a low cinematic orbit keeps the sight line above a steep ridge', () => {
  const f = new Flight(world, 'valley', 'blackbird')
  const camera = new FlightCamera()
  // This slope on seed 458 rises over 350 m in the next 200 m.
  f.x = -168
  f.z = -3608
  f.y = surface(world, f.x, f.z) + 10
  f.speed = f.profile.top
  camera.update(f, 'cinematic', 0, world, 0)
  for (let i = 1; i <= 180; i++) {
    camera.look(0.04, 0)
    camera.update(f, 'cinematic', i / 60, world, 0)
    const point = vec3.create()
    for (let j = 1; j <= 40; j++) {
      vec3.lerp(point, [f.x, f.y, f.z], camera.eye, j / 40)
      assert.ok(point[1] > surface(world, point[0], point[2]))
    }
  }
})

test('fast passes and tracking shots keep the Blackbird nose and tail in frame', () => {
  const f = new Flight(world, 'valley', 'blackbird')
  const camera = new FlightCamera()
  f.y = 6500
  f.speed = f.profile.top
  const model = mat4.create()
  for (let i = 0; i < 720; i++) {
    f.advance(world, 1 / 60, input)
    camera.update(f, 'cinematic', i / 60, world, 0)
    mat4.fromRotationTranslation(model, f.orientation, [f.x, f.y, f.z])
    mat4.multiply(model, camera.matrix, model)
    for (const z of [-18.31, 14.68]) {
      const point = vec3.transformMat4(vec3.create(), [0, 0, z], model)
      const half = -point[2] * Math.tan(camera.flybyFov / 2)
      assert.ok(Math.max(Math.abs(point[0]), Math.abs(point[1])) < half)
    }
  }
})

test('wheel contact leaves chase framing unchanged and tail view stays in line', () => {
  for (const kind of ['cub', 'raptor', 'blackbird', 'spirit'] as const) {
    const f = new Flight(world, 'runway', kind)
    const camera = new FlightCamera()
    const offset = (time: number) => {
      camera.update(f, 'chase', time, world, 0)
      return vec3.subtract(vec3.create(), camera.eye, [f.x, f.y, f.z])
    }
    const runway = offset(0)
    const aim = vec3.clone(camera.forward)
    // Isolate wheel contact from pitch and terrain clearance during rotation.
    f.status = 'flying'
    for (const time of [1 / 60, 1]) {
      assert.deepEqual(offset(time), runway, kind)
      assert.deepEqual(camera.forward, aim, kind)
    }
    f.y += 100
    const airborne = offset(2)
    const angle = Math.atan2(vec3.dot(airborne, f.up), -vec3.dot(airborne, f.forward))
    assert.ok(Math.abs((angle * 180) / Math.PI - (kind === 'spirit' ? 14 : 9)) < 0.01)
    assert.ok(vec3.dot(vec3.normalize(airborne, airborne), camera.forward) < -0.99999)
    camera.update(f, 'tail', 2, world, 0)
    const tail = vec3.subtract(vec3.create(), camera.eye, [f.x, f.y, f.z])
    assert.ok(vec3.dot(vec3.normalize(tail, tail), f.forward) < -0.99999)
    assert.ok(vec3.dot(camera.forward, f.forward) > 0.99999)
  }
})

test('pulling up off the runway keeps the aircraft centered without zooming in', () => {
  for (const kind of ['cub', 'raptor', 'blackbird', 'spirit'] as const) {
    const f = new Flight(world, 'runway', kind)
    const camera = new FlightCamera()
    const power = { ...input, throttle: 1 }
    for (let i = 0; i < 25 * 120 && f.speed < f.takeoffSpeed; i++) f.advance(world, 1 / 120, power)
    camera.update(f, 'chase', 0, world, 0)
    const distance = vec3.distance(camera.eye, [f.x, f.y, f.z])
    const pull = { ...input, pitch: 1 }
    for (let i = 1; i <= 4 * 60; i++) {
      f.advance(world, 1 / 60, pull)
      camera.update(f, 'chase', i / 60, world, 0)
      const target = vec3.transformMat4(vec3.create(), [f.x, f.y, f.z], camera.matrix)
      assert.ok(Math.hypot(target[0], target[1]) < 0.001, kind)
      assert.ok(-target[2] > 0.95 * distance, kind)
      assert.ok(camera.eye[1] > surface(world, camera.eye[0], camera.eye[2]), kind)
    }
    assert.equal(f.status, 'flying')
  }
})

test('external zoom eases along a fixed line and remembers distance across view changes', () => {
  const f = new Flight(world, 'valley', 'raptor')
  for (const mode of ['chase', 'horizon', 'tail'] as const) {
    const camera = new FlightCamera()
    const offset = () => vec3.subtract(vec3.create(), camera.eye, [f.x, f.y, f.z])
    camera.update(f, mode, 0, world, 0)
    const original = offset()
    const forward = vec3.clone(camera.forward)
    function checkZoom(time: number, factor: number) {
      camera.update(f, mode, time, world, 0)
      assert.ok(vec3.distance(offset(), vec3.scale(vec3.create(), original, factor)) < 0.01)
      assert.ok(vec3.distance(camera.forward, forward) < 0.0001)
    }
    camera.zoom(100)
    camera.update(f, mode, 1 / 60, world, 0)
    const ratio = vec3.length(offset()) / vec3.length(original)
    assert.ok(ratio > 1 && ratio < 2)
    camera.update(f, 'pilot', 1, world, 0)
    checkZoom(2, 6)
    camera.zoom(0.001)
    checkZoom(4, 0.65)
  }
})

test('horizon follows a rolling turn without banking or losing the aircraft', () => {
  const f = new Flight(world, 'valley', 'raptor')
  const camera = new FlightCamera()
  const stick = { ...input, bank: 1, pitch: 0.6 }
  fly(f, 0.6, stick)
  camera.update(f, 'horizon', 0, world, 0)
  const initial = vec3.clone(camera.forward)
  let inverted = false
  for (let i = 1; i <= 180; i++) {
    f.advance(world, 1 / 60, stick)
    camera.update(f, 'horizon', i / 60, world, 0)
    const target = vec3.transformMat4(vec3.create(), [f.x, f.y, f.z], camera.matrix)
    assert.ok(Math.hypot(target[0], target[1]) < 0.001 && target[2] < 0)
    // World up projects straight up even when the aircraft is upside down.
    assert.ok(Math.abs(camera.matrix[4]) < 0.001 && camera.up[1] > 0)
    assert.ok(vec3.dot(camera.forward, f.track) > 0.9)
    if (f.up[1] < -0.8) inverted = true
  }
  assert.ok(inverted && vec3.angle(camera.forward, initial) > 0.05)
})

test('horizon eases across south along the shortest turn, then follows the new course', () => {
  const f = new Flight(world, 'valley', 'raptor')
  const camera = new FlightCamera()
  vec3.set(f.track, Math.sin(0.2), 0, Math.cos(0.2))
  camera.update(f, 'horizon', 0, world, 0)
  const start = camera.forward[0]
  f.track[0] *= -1
  camera.update(f, 'horizon', 1 / 60, world, 0)
  assert.ok(camera.forward[0] > 0 && camera.forward[0] < start)
  camera.update(f, 'horizon', 2, world, 0)
  assert.ok(Math.abs(camera.forward[0] + start) < 0.001)
})

test('zoom stops above the runway without tilting the tail view during a climb', () => {
  const f = new Flight(world, 'runway', 'raptor')
  f.status = 'flying'
  f.y += 10
  quat.rotateX(f.orientation, f.orientation, 0.2)
  const camera = new FlightCamera()
  camera.update(f, 'tail', 0, world, 0)
  const forward = vec3.clone(camera.forward)
  const distance = () => vec3.distance(camera.eye, [f.x, f.y, f.z])
  const original = distance()
  camera.zoom(6)
  camera.update(f, 'tail', 2, world, 0)
  assert.ok(distance() > original && distance() < 6 * original)
  assert.ok(camera.eye[1] > surface(world, camera.eye[0], camera.eye[2]))
  assert.ok(vec3.distance(camera.forward, forward) < 0.0001)
})

test('chase, tail and pilot stay aligned with the airframe throughout a pitching barrel roll', () => {
  for (const mode of ['chase', 'tail', 'pilot'] as const) {
    const f = new Flight(world, 'valley', 'raptor')
    const camera = new FlightCamera()
    const model = mat4.create()
    const framing = (time: number) => {
      camera.update(f, mode, time, world, 0)
      mat4.fromRotationTranslation(model, f.orientation, [f.x, f.y, f.z])
      mat4.multiply(model, camera.matrix, model)
      // The chase distance changes with speed, but its direction stays fixed.
      const offset = mat4.getTranslation(vec3.create(), model)
      return [...Array.from(model).slice(0, 12), ...Array.from(vec3.normalize(offset, offset))]
    }
    const start = framing(0)
    const stick = { ...input, bank: 1, pitch: 0.6 }
    let inverted = false
    for (let i = 1; i <= 240; i++) {
      f.advance(world, 1 / 60, stick)
      const current = framing(i / 60)
      assert.ok(current.every((v, j) => Math.abs(v - start[j]) < 0.001))
      if (camera.up[1] < -0.8) inverted = true
      if (inverted && camera.up[1] > 0.95) break
    }
    assert.ok(inverted && camera.up[1] > 0.8)
  }
})

test('the chase camera stays continuous through a full loop', () => {
  const camera = new FlightCamera()
  for (const kind of ['cub', 'raptor'] as const) {
    const f = new Flight(world, 'valley', kind)
    const initial = vec3.clone(f.forward)
    const previous = vec3.create()
    const stick = { ...input, pitch: 1 }
    camera.update(f, 'chase', 0, world, 0)
    let stage = 0
    for (let i = 1; i <= 1800 && stage < 4; i++) {
      f.advance(world, 1 / 60, stick)
      vec3.copy(previous, camera.up)
      camera.update(f, 'chase', i / 60, world, 0)
      assert.ok(vec3.dot(previous, camera.up) > 0.995)
      if (stage === 0 && f.forward[1] > 0.99) stage++
      if (stage === 1 && f.up[1] < -0.99 && vec3.dot(f.forward, initial) < -0.99) stage++
      if (stage === 2 && f.forward[1] < -0.99) stage++
      if (stage === 3 && f.up[1] > 0.99 && vec3.dot(f.forward, initial) > 0.99) stage++
    }
    assert.equal(stage, 4, kind)
    assert.equal(f.status, 'flying')
  }
})

test('exterior cameras keep orbiting through repeated turns in either direction', () => {
  const f = new Flight(world, 'valley', 'raptor')
  f.y = 5000
  for (const mode of ['chase', 'horizon', 'tail', 'cinematic'] as const) {
    for (const direction of [-1, 1]) {
      const camera = new FlightCamera()
      camera.update(f, mode, 0, world, 0)
      const start = vec3.clone(camera.forward)
      const heading = () => Math.atan2(camera.forward[0], -camera.forward[2])
      for (let i = 1; i <= 480; i++) {
        const before = heading()
        camera.look(direction * Math.PI / 120, 0)
        camera.update(f, mode, i / 60, world, 0)
        const step = direction * Math.sin(heading() - before)
        assert.ok(step > 0 && step < 0.03, `${mode} frame ${i}`)
      }
      camera.update(f, mode, 9, world, 0)
      assert.ok(vec3.angle(start, camera.forward) < 0.001, mode)
      if (mode === 'cinematic') {
        camera.update(f, mode, 10, world, 0)
        assert.ok(vec3.angle(start, camera.forward) > 0.1, 'flybys resume')
      } else {
        for (let i = 541; i <= 660; i++) {
          camera.update(f, mode, i / 60, world, 0)
          assert.ok(vec3.angle(start, camera.forward) < 0.001, 'return skips completed turns')
        }
      }
    }
  }
})

test('pilot look still stops at half a turn in either direction', () => {
  const f = new Flight(world, 'valley', 'raptor')
  for (const direction of [-1, 1]) {
    const camera = new FlightCamera()
    camera.update(f, 'pilot', 0, world, 0)
    camera.look(direction * 2 * Math.PI, 0)
    camera.update(f, 'pilot', 1, world, 0)
    assert.ok(vec3.dot(camera.forward, f.forward) < -0.99)
  }
})

test('mouse look leaves the flight alone and eases back in each follow view', () => {
  const f = new Flight(world, 'valley', 'raptor')
  for (const mode of ['chase', 'horizon', 'tail', 'pilot'] as const) {
    const camera = new FlightCamera()
    camera.update(f, mode, 0, world, 0)
    const initial = vec3.clone(camera.forward)
    const eye = vec3.clone(camera.eye)
    camera.look(1.6, -0.1)
    const frames = (start: number, end: number) => {
      for (let i = start; i <= end; i++) camera.update(f, mode, i / 60, world, 0)
    }
    frames(1, 60)
    assert.ok(vec3.dot(camera.forward, f.right) > 0.95)
    assert.equal(vec3.distance(eye, camera.eye) < 0.01, mode === 'pilot')
    frames(61, 120)
    assert.ok(vec3.dot(camera.forward, f.right) > 0.4 && vec3.dot(camera.forward, f.right) < 0.85)
    const before = vec3.clone(camera.forward)
    camera.look(-0.15, 0)
    frames(121, 121)
    assert.ok(vec3.angle(before, camera.forward) < 0.08)
    assert.ok(vec3.dot(camera.forward, f.right) < vec3.dot(before, f.right))
    frames(122, 330)
    assert.ok(vec3.distance(initial, camera.forward) < 0.001)
    assert.ok(vec3.distance(eye, camera.eye) < 0.01)
  }
})
test('jets can touch down and brake on the practice strip', () => {
  for (const kind of ['blackbird', 'raptor', 'spirit'] as const) {
    const f = new Flight(world, 'approach', kind)
    fly(f, 8)
    assert.equal(f.status, 'landed')
    fly(f, 14, { throttle: -1, brake: true })
    assert.equal(f.speed, 0)
    const { across, aft } = localPoint(strip, f.x + f.originX, f.z + f.originZ)
    assert.ok(Math.abs(aft) < strip.halfLength && Math.abs(across) < strip.halfWidth)
  }
})

test('watershed boundaries remain continuous even beside a winding tributary', () => {
  const z = -9425.22,
    x = river(z, 458) - 3657
  assert.ok(Math.abs(survey(world, x - 0.001, z).h - survey(world, x + 0.001, z).h) < 0.01)
})
test('erosion keeps the river boundary and every tree root stays above water', () => {
  assert.ok(
    world.h.every((y, i) => {
      const submerged = world.initial[i] <= world.water[i]
      return submerged === y <= world.water[i]
    }),
  )
  for (const patch of world.forest)
    for (let k = 0; k < patch.length; k += 4) {
      const x = patch[k],
        z = patch[k + 1]
      if (ground(world, x, z) <= sample(world.water, x, z))
        assert.fail('submerged tree at ' + x + ', ' + z)
    }
})

test('sediment cannot build single-cell towers on the valley floor', () => {
  const { h, initial } = world
  for (let i = N; i < h.length - N; i++) {
    if (initial[i] > 460 || i % N === 0 || i % N === N - 1) continue
    const above = h[i] - Math.max(h[i - 1], h[i + 1], h[i - N], h[i + N])
    if (above > cell && h[i] > initial[i])
      assert.fail('isolated mound at ' + i + ' rises ' + above + ' m')
  }
})
