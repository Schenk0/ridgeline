import { hitsBuilding } from './airportBuildings.ts'
import { hitsTree } from './forest.ts'
import { localPoint, runwayNumber, type Airport } from './airports.ts'
import type { Flight } from './flight.ts'
import { sample, surface, type World } from './terrain.ts'
import { speedKmh } from './units.ts'

// Wheel locations in the aircraft mesh, measured forward and right in metres.
// The bush plane rides on a smaller tailwheel instead of a nosewheel.
export const wheels = {
  cub: { main: 0.84, halfTrack: 1.11, third: -4.39 },
  raptor: { main: -2.45, halfTrack: 1.04, third: 5.5 },
  blackbird: { main: -2.45, halfTrack: 1.46, third: 8 },
}

// Extremities of the mesh in metres (forward, right, up). Mirror lateral points.
const hull = {
  cub: [
    ['Nose', 2.5, 0, -0.94],
    ['Belly', 0, 0, -0.55],
    ['Wing', 0.15, 5.7, 0.95],
    ['Tail', -4.5, 0, 0.16],
    ['Fin', -4.1, 0, 1.59],
  ],
  raptor: [
    ['Nose', 10, 0, -0.19],
    ['Belly', 1.5, 0, -0.95],
    ['Wing', -3, 6.79, -0.18],
    ['Tail', -9, 2.82, -0.05],
    ['Fin', -5.3, 3.07, 3.43],
  ],
  blackbird: [
    ['Nose', 17.32, 0, -0.06],
    ['Belly', 0, 0, -0.66],
    ['Wing', -10.68, 8.46, -0.06],
    ['Engine', -7.6, 4.27, -0.71],
    ['Tail', -14.68, 0, 0.34],
    ['Fin', -10, 3.62, 3.66],
  ],
} as const

type Part = (typeof hull)[keyof typeof hull][number][0] | 'Wheel'

export function contact(world: World, f: Flight, site?: Airport) {
  const { main, halfTrack, third } = wheels[f.kind]
  const leg = f.profile.gear * f.gearExtension
  let height = -Infinity
  const point: { part: Part; x: number; y: number; z: number } = {
    part: 'Wheel',
    x: f.x,
    y: f.y,
    z: f.z,
  }
  let water = false
  let rotation = 0
  let obstacle: 'Tree strike' | 'Building strike' | undefined
  function probe(name: Part, ahead: number, right: number, up: number) {
    if (obstacle) return
    const x = f.x + ahead * f.forward[0] + right * f.right[0] + up * f.up[0]
    const dy = ahead * f.forward[1] + right * f.right[1] + up * f.up[1]
    const z = f.z + ahead * f.forward[2] + right * f.right[2] + up * f.up[2]
    const y = f.y + dy
    const floor = surface(world, x, z)
    if (hitsTree(world, x, z, y - floor)) obstacle = 'Tree strike'
    if (site && y - site.y < 30) {
      const { across, aft } = localPoint(site, x + f.originX, z + f.originZ)
      if (hitsBuilding(site, across, aft, y - site.y)) obstacle = 'Building strike'
    }
    if (!obstacle && floor - dy <= height) return
    height = floor - dy
    point.part = name
    point.x = x
    point.y = obstacle ? y : floor
    point.z = z
    water = !obstacle && floor <= sample(world.water, x, z)
    // Downward component of the point's velocity as the airframe rotates.
    rotation =
      (right * f.rollRate - ahead * f.pitchRate) * f.up[1] -
      (ahead * f.yawRate + up * f.rollRate) * f.right[1] +
      (up * f.pitchRate + right * f.yawRate) * f.forward[1]
  }
  if (leg > 0) {
    probe('Wheel', main, -halfTrack, -leg)
    probe('Wheel', main, halfTrack, -leg)
    probe('Wheel', third, 0, f.kind === 'cub' ? -0.435 : -leg)
  }
  for (const [name, ahead, right, up] of hull[f.kind]) {
    probe(name, ahead, right, up)
    if (right) probe(name, ahead, -right, up)
  }

  // Measure slope in horizontal heading axes, even when the aircraft is inverted.
  const sin = Math.sin(f.heading),
    cos = Math.cos(f.heading)
  const ground = (ahead: number, right = 0) =>
    surface(world, f.x + ahead * sin + right * cos, f.z - ahead * cos + right * sin)
  const span = Math.abs(third - main)
  const cross = (ground(main, halfTrack) - ground(main, -halfTrack)) / (2 * halfTrack)
  const grade = (ground(span) - ground(-span)) / (2 * span)
  const normal = Math.hypot(1, grade, cross)
  const pitch = Math.atan(grade)
  const bank = -Math.atan(cross * Math.cos(pitch))
  const alongSpeed = f.speed * (f.track[0] * sin - f.track[2] * cos)
  const acrossSpeed = f.speed * (f.track[0] * cos + f.track[2] * sin)
  const sink = Math.max(0, (alongSpeed * grade + acrossSpeed * cross - f.climb + rotation) / normal)
  return { height, ...point, water, obstacle, pitch, bank, sink, acrossSpeed }
}

const rate = (speed: number) => speed.toFixed(1) + ' m/s'

// A slope under the approach path can give a false sink-rate warning.
// When lined up and clear of the ground, reference the runway instead.
export function finalApproach(f: Flight, site: Airport) {
  const { across, aft } = localPoint(site, f.x + f.originX, f.z + f.originZ)
  const distance = Math.abs(aft) - site.halfLength
  if (distance <= 0 || distance > 1600 || Math.abs(across) > site.halfWidth + 0.12 * distance) return
  if (Math.cos(f.heading - site.heading) * Math.sign(aft) < 0.94) return
  if (f.speed > f.landingSpeed) return 'Slow to ' + speedKmh(f.landingSpeed) + ' km/h'
  if (f.climb < -3.2) return 'Reduce descent · ' + rate(-f.climb)
  const number = String(runwayNumber(site, aft < 0)).padStart(2, '0')
  return site.name + ' · RWY ' + number + ' · ' + Math.ceil(distance) + ' m'
}

export function landingHint(f: Flight, surface: ReturnType<typeof contact>) {
  if (surface.water) return 'Water below'
  if (Math.hypot(surface.pitch, surface.bank) > 0.27) return 'Steep ground'
  if (Math.abs(surface.acrossSpeed) > 8) return 'Align with the flight path'
  if (surface.sink > 3.2) return 'Reduce descent · ' + rate(surface.sink)
  if (surface.part === 'Wing' || Math.abs(f.bank - surface.bank) > 0.16) return 'Level the wings'
  if (f.pitch - surface.pitch < -0.1) return 'Raise the nose'
  if (surface.part === 'Tail' || f.pitch - surface.pitch > 0.28) return 'Lower the nose'
  if (f.speed > f.landingSpeed) return 'Slow to ' + speedKmh(f.landingSpeed) + ' km/h'
  return 'Gentle approach'
}

// Wheels can roll out forward speed, but have to absorb both sink and side load.
export function touchdown(f: Flight, hit: ReturnType<typeof contact>) {
  const side = Math.abs(hit.acrossSpeed)
  const load = Math.hypot(hit.sink, side * 0.5)
  if (hit.part !== 'Wheel' || f.gearExtension < 1) {
    // A sliding airframe also sheds a fraction of its forward speed on contact.
    const severity = Math.hypot(load, f.speed * 0.25)
    if (f.gearExtension < 1 && (hit.part === 'Wheel' || hit.part === 'Belly' || hit.part === 'Tail'))
      return { reason: 'Gear not down', detail: 'Press G earlier on approach', severity }
    return { reason: hit.part + ' strike', detail: '', severity }
  }
  if (load <= 5.5) return
  return side * 0.5 > hit.sink
    ? { reason: 'Sideways impact', detail: rate(side) + ' sideways', severity: load }
    : { reason: 'Hard impact', detail: rate(hit.sink) + ' into the ground', severity: load }
}
