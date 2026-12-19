import assert from 'node:assert/strict'
import { test } from 'node:test'
import { alignment } from '../src/roads.ts'
import { mix } from '../src/noise.ts'

// Cross the direct line halfway between 155 m survey stakes on every bend.
const river = (x: number, z: number) => Math.abs(z - 300 * Math.cos((x + 77.5) * Math.PI / 620)) < 16
const infield = (x: number, z: number) => Math.abs(x - 1400) < 600 && Math.abs(z) < 165

function survey(length: number, rail: boolean, airport: boolean) {
  const route = alignment({ x: 0, z: 0 }, { x: length, z: 0 }, (x, z) => ({
    water: 0, h: river(x, z) ? -1 : 1, reserved: airport && infield(x, z),
  }), rail)
  // Inspect the graded centreline between stations, including rounded corners.
  let distance = 0, crossings = 0, wet = false
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i]
    const run = Math.hypot(b.x - a.x, b.z - a.z)
    distance += run
    for (let d = 0; d < run; d += 2) {
      const x = mix(a.x, b.x, d / run), z = mix(a.z, b.z, d / run)
      if (airport) assert.ok(!infield(x, z))
      const next = river(x, z)
      if (next && !wet) crossings++
      wet = next
    }
  }
  assert.ok(distance >= length && distance < length * 1.1)
  return crossings
}

test('same-bank routes stay dry through ten bends after smoothing', () => {
  for (const rail of [false, true]) assert.equal(survey(6200, rail, false), 0)
})

test('opposite-bank routes cross once and stay clear of a reserved airfield', () => {
  for (const rail of [false, true]) assert.equal(survey(5580, rail, true), 1)
})
