import { test } from 'node:test'
import assert from 'node:assert/strict'
import { frameAt } from '../src/chart.ts'
import { localSun, setSolarTime, skyAt, solarMinutes, year } from '../src/solar.ts'

test('one global sun rises in the east, transits overhead and sets in the west at the equinox', () => {
  const { sun } = skyAt(0)
  const morning = frameAt([-1, 0, 0])
  const noon = frameAt([0, 0, 1])
  const evening = frameAt([1, 0, 0])
  assert.equal(localSun(morning, sun)[0], 1)
  assert.equal(localSun(noon, sun)[2], 1)
  assert.equal(localSun(evening, sun)[0], -1)
  assert.equal(localSun(frameAt([0, 0, -1]), sun)[2], -1)
  assert.ok(localSun(noon, skyAt(-.25).sun)[0] > .999)
  assert.ok(localSun(noon, skyAt(.25).sun)[0] < -.999)
})

test('the stars complete a turn before solar noon and the poles have opposite seasons', () => {
  const turn = year / (year + 1)
  assert.ok(Math.abs(skyAt(turn).spin[1]) < 1e-12)
  assert.ok(skyAt(turn).sun[0] > .01)
  assert.equal(solarMinutes([0, 0, 1], skyAt(1).sun), 720)
  for (const days of [year / 4, year / 4 + .5]) {
    const { sun } = skyAt(days)
    assert.ok(Math.abs(Math.hypot(...sun) - 1) < 1e-12)
    assert.ok(sun[1] > .397 && sun[1] < .399)
    assert.ok(skyAt(days + year / 2).sun[1] < -.397)
  }
})

test('setting the local clock works across midnight and the date line', () => {
  for (const x of [-.001, .001]) {
    const site = [x, .3, -1]
    let days = year / 8
    for (const minute of [1439, 0, 1, 360, 720, 1080]) {
      const next = setSolarTime(days, site, minute)
      if (minute === 0) assert.ok(Math.abs((next - days) * 1440 - 1) < .001)
      days = next
      const { sun } = skyAt(days)
      assert.equal(solarMinutes(site, sun), minute)
      assert.equal(solarMinutes(site.map(v => -v), sun), (minute + 720) % 1440)
    }
  }
})
