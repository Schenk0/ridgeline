import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advanceOnSphere, convergence, course, direction, frameAt, project, radiusM, transport } from '../src/chart.ts'
import { Flight } from '../src/flight.ts'
import { generatePlanet } from '../src/geology.ts'
import { navigation } from '../src/map.ts'
import { sphere } from '../src/sphere.ts'
import { createWorld } from '../src/terrain.ts'

const equator = frameAt([0, 0, 1])

test('travel over both poles and around an oblique great circle closes after one circumference', () => {
  for (const bearing of [0, Math.PI / 2, 0.81]) {
    const start = direction(equator, 8000, -17000)
    let frame = equator, x = 8000, z = -17000
    let heading = bearing - convergence(frame, x, z)
    const length = Math.PI * radiusM * 2 / 4096
    for (let i = 0; i < 4096; i++) {
      const next = Math.hypot(x, z) > 32000 ? transport(frame, direction(frame, x, z)) : frame
      const step = advanceOnSphere(frame, x, z, Math.sin(heading) * length, -Math.cos(heading) * length, next)
      heading += step.yaw
      x = step.x
      z = step.z
      frame = next
      if (i === 2047) {
        const { distance } = course(frame, x, z, start)
        assert.ok(Math.abs(distance - Math.PI * radiusM) < 0.01)
      }
    }
    assert.ok(course(frame, x, z, start).distance < .01)
    assert.ok(Math.abs(Math.sin(heading + convergence(frame, x, z) - bearing)) < 1e-8)
  }
})

test('the shortest route crosses the date line and stays fixed when a flight changes charts', () => {
  const rad = Math.PI / 180
  const point = (lon: number) => [Math.sin(lon * rad), 0, Math.cos(lon * rad)]
  const frame = frameAt(point(179), 1.2)
  const unit = point(-179)
  const target = { ...project(frame, unit), unit }
  const planet = generatePlanet(458, sphere(64))
  const world = createWorld(458, 0, { planet, frame })
  const aircraft = new Flight(world, 'globe', 'cub', { x: 0, z: 0, y: 2000, heading: -1.2 })
  const route = navigation(aircraft, target, frame)
  assert.equal(route.label, 'Waypoint · 090° · 11.17 km')
  assert.ok(Math.abs(route.turn! - 90) < 1e-4)
  const next = frameAt(direction(frame, 19000, -37000), -2)
  aircraft.changeFrame(next)
  const after = navigation(aircraft, { ...project(next, unit), unit }, next)
  assert.equal(after.label, route.label)
  assert.ok(Math.abs(after.turn! - route.turn!) < 1e-4)
  assert.ok(Math.abs(aircraft.trueHeading) < 1e-5)
  assert.ok(aircraft.originX || aircraft.originZ)
  const start = direction(next, aircraft.x + aircraft.originX, aircraft.z + aircraft.originZ)
  const step = 1 / 120
  const travel = aircraft.speed * step * radiusM / (radiusM + aircraft.y)
  aircraft.advance(world, step)
  assert.ok(Math.abs(course(next, aircraft.x + aircraft.originX, aircraft.z + aircraft.originZ, start).distance - travel) < .001)
})
