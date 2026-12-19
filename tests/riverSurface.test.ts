import { test } from 'node:test'
import assert from 'node:assert/strict'
import { orientation } from '../src/globe.ts'
import { riverMap } from '../src/riverSurface.ts'
import { cellAt, sphere } from '../src/sphere.ts'

function basin() {
  const grid = sphere(129), n = grid.area.length
  const receiver = new Int32Array(n).fill(-1), main = new Int32Array(n).fill(-1)
  const height = new Float32Array(n), lakeDepth = new Float32Array(n), flow = new Float32Array(n)
  const drift = new Float32Array(3 * n)
  return { grid, height, lakeDepth, flow, receiver, main, drift, seed: 458 }
}

test('a stream crosses the cube seam downhill with both ends outside the detail patch', () => {
  const w = basin()
  const i = cellAt(w.grid.size, 0.99, 0, 1), j = cellAt(w.grid.size, 1, 0, 0.99)
  w.receiver[i] = j
  w.main[j] = i
  w.height[i] = 270
  w.height[j] = 110
  w.flow[i] = w.flow[j] = 400
  const size = 128, map = new Uint8Array(size * size * 4)
  const draw = riverMap(w, w.main)
  const frame = orientation(Math.PI / 4, 0)
  draw(frame, 1024, size, map)
  const level = (k: number) => 64 * map[k + 2] + 0.25 * map[k + 3]
  let upstream = Infinity, south = size, north = 0, widest = 0
  for (let x = 0; x < size; x++) {
    let water = 0, sum = 0, moment = 0
    for (let y = 0; y < size; y++) {
      const k = 4 * (y * size + x)
      water += map[k]
      sum += map[k] * level(k)
      moment += map[k] * y
      if (map[k + 1]) {
        // Filtering across a bank must not pull the level toward sea level.
        assert.ok(level(k - size * 4) >= 110 && level(k + size * 4) >= 110)
      }
    }
    assert.ok(water >= 255)
    south = Math.min(south, moment / water)
    north = Math.max(north, moment / water)
    widest = Math.max(widest, water / 255)
    assert.ok(sum / water <= upstream)
    upstream = sum / water
    if (x === size / 2) assert.ok(Math.abs(upstream - 190) < 1)
  }
  // The regional reach points due east, but this stream should bend
  // far enough for the centerline to leave the straight channel.
  assert.ok(north - south > widest / 2)

  // After jumping away and back, the flat map's half-distance contour
  // should still follow the same bank as the flight mesh.
  const banks = new Uint8Array(size * size)
  draw(orientation(-1, 0), 1024, size, banks, 0, 'banks')
  assert.ok(banks.every(value => !value))
  draw(frame, 1024, size, banks, 0, 'banks')
  for (const [k, distance] of banks.entries()) {
    assert.equal(distance >= 128, map[4 * k] >= 128)
  }
  assert.ok(banks.some(value => value > 0 && value < 90))
})

test('only a large slow migrating bend leaves water across the floodplain', () => {
  const w = basin()
  const i = cellAt(w.grid.size, 0, 0, 1)
  for (let j = i - 2; j < i + 2; j++) {
    w.receiver[j] = j + 1
    w.main[j + 1] = j
  }
  w.height.fill(150)
  w.drift[3 * i + 1] = 1
  // Sample a north-south transect through the migrating bend.
  const size = 257, pixels = new Uint8Array(4 * size * size)
  function transect(flow: number) {
    w.flow.fill(flow, i - 2, i + 3)
    riverMap(w, w.main)(orientation(0, 0), 6500, size, pixels)
    const bands: number[] = []
    let wet = false
    for (let y = 0; y < size; y++) {
      const water = pixels[4 * (y * size + 128)] > 32
      if (water && !wet) bands.push(Math.sign(y - 128))
      wet = water
    }
    return bands
  }
  assert.deepEqual(transect(1500), [-1, 1])
  assert.deepEqual(transect(200), [1])
  w.height[i + 1] -= 10
  assert.deepEqual(transect(1500), [1])
})

test('a coastal channel continues at sea level past the coarse shoreline', () => {
  const w = basin()
  const j = cellAt(w.grid.size, 0, 0, 1), i = j - 1
  w.receiver[i] = j
  w.main[j] = i
  w.height[i] = 4
  w.height[j] = -4
  w.height[j + 1] = -40
  w.flow[i] = w.flow[j] = 400
  // The regional shoreline is halfway along the reach. Fine terrain can
  // push the beach farther out, so the bed must still cut through it.
  const n = 129, pixels = new Uint8Array(4 * n * n)
  const draw = riverMap(w, w.main)
  draw(orientation(-Math.atan(1 / w.grid.size), 0), n * 4, n, pixels)
  const center = 4 * Math.floor(n * n / 2)
  for (let k = center + 4 * 10; k <= center + 4 * 50; k += 4) {
    assert.equal(pixels[k], 255)
    assert.equal(256 * pixels[k + 2] + pixels[k + 3], 0)
  }
  // Even the first ocean cell can be exposed by fine coastal relief.
  draw(orientation(0, 0), n * 4, n, pixels)
  assert.equal(pixels[center + 4 * 20], 255)
  assert.equal(w.receiver[j], -1)
})

test('a diagonal inlet reaches lake level where the banks are already submerged', () => {
  const w = basin()
  const n = w.grid.size, i = cellAt(n, 0, 0, 1), j = i + n + 1
  w.receiver[i] = j
  w.main[j] = i
  w.flow[i] = w.flow[j] = 400
  w.height[i] = 370
  w.height[j] = 342
  w.lakeDepth[j] = 3
  for (const bank of [i + 1, i + n]) {
    w.height[bank] = 335
    w.lakeDepth[bank] = 10
  }
  // Two thirds along the diagonal, the bed is below 345 m even though
  // a straight slope between the two endpoints would still be above it.
  const angle = Math.atan(4 / (3 * n))
  const size = 129, pixels = new Uint8Array(4 * size * size)
  riverMap(w, w.main)(orientation(angle, -angle), 512, size, pixels)
  const k = 4 * Math.floor(size * size / 2)
  assert.equal(pixels[k], 255)
  assert.equal(64 * pixels[k + 2] + 0.25 * pixels[k + 3], 345)
})

test('a stream enters a shallow lake and resumes at its outlet without cutting across the lake', () => {
  const w = basin()
  const lake = cellAt(w.grid.size, 0, 0, 1), inlet = lake - 1, outlet = lake + 2
  for (let i = inlet; i <= outlet; i++) {
    w.receiver[i] = i + 1
    w.flow[i] = 140
  }
  w.main[lake] = inlet
  w.height[inlet] = 230
  w.height[lake] = 172.25
  w.lakeDepth[lake] = 3
  w.drift[3 * lake + 1] = 1
  w.height[lake + 1] = 174.75
  w.lakeDepth[lake + 1] = 0.5
  w.height[outlet] = 175.25
  w.height[outlet + 1] = 145
  w.flow[outlet + 1] = 150
  w.main[outlet + 1] = outlet
  const draw = riverMap(w, w.main)
  const n = 129, pixels = new Uint8Array(4 * n * n)
  draw(orientation(0, 0), 1024, n, pixels)
  const k = 4 * Math.floor(n * n / 2)
  assert.equal(pixels[k], 255)
  assert.equal(64 * pixels[k + 2] + 0.25 * pixels[k + 3], 175.25)
  assert.equal(pixels[k + 4 * 50], 0)
  draw(orientation(Math.atan2(w.grid.x[outlet], w.grid.z[outlet]), 0), 1024, n, pixels)
  for (let i = k - 4 * 30; i < k + 4 * 30; i += 4) assert.equal(pixels[i], 255)
  assert.equal(64 * pixels[k + 2] + 0.25 * pixels[k + 3], 175.25)
  draw(orientation(Math.PI, 0), 1024, n, pixels)
  assert.ok(pixels.every(value => !value))
})
