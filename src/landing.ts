import { vec3 } from 'gl-matrix'
import { gravity, profiles } from './aerodynamics.ts'
import { clamp } from './noise.ts'
import { hitsBuilding } from './airportBuildings.ts'
import { hitsTree } from './forest.ts'
import { localPoint, runwayNumber, type Airport } from './airports.ts'
import type { Flight } from './flight.ts'
import { frozenWater, sample, surface, type World } from './terrain.ts'
import { speedKmh } from './units.ts'

// Wheel locations in the aircraft mesh, measured forward and right in metres.
// The bush plane rides on a smaller tailwheel instead of a nosewheel.
export const wheels = {
  cub: { main: 0.84, halfTrack: 1.11, third: -4.39 },
  raptor: { main: -2.45, halfTrack: 1.04, third: 5.5 },
  blackbird: { main: -2.45, halfTrack: 1.46, third: 8 },
}

// The mesh gives the loaded gear height. Unloaded struts extend by the static sag.
export const sag = 0.045
const tailwheelHeight = 0.435
export const tailDown = Math.atan((profiles.cub.gear - tailwheelHeight) / (wheels.cub.main - wheels.cub.third))

type Tire = {
  ahead: number
  right: number
  up: number
  compression: number
  ice: boolean
  x: number
  z: number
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
  const leg = (f.profile.gear + sag) * f.gearExtension
  const tires: Tire[] = []
  let height = -Infinity
  const point: { part: Part; x: number; y: number; z: number } = {
    part: 'Wheel',
    x: f.x,
    y: f.y,
    z: f.z,
  }
  let water = false, ice = false
  let priority = -1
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
    // Sample each contact separately. The wheels can straddle the ice edge.
    const flooded = floor <= sample(world.water, x, z)
    const frozen = flooded && frozenWater(world, x, z, floor)
    const wet = flooded && !frozen
    if (name === 'Wheel' && y <= floor) {
      tires.push({ ahead, right, up, x, z, compression: floor - y, ice: frozen })
    }
    // A compressed strut must never mask a simultaneous hull or water strike.
    const rank = y > floor ? 0 : wet ? 3 : name === 'Wheel' ? 1 : 2
    if (!obstacle && (rank < priority || (rank === priority && floor - dy <= height))) return
    priority = rank
    height = floor - dy
    point.part = name
    point.x = x
    point.y = obstacle ? y : floor
    point.z = z
    water = !obstacle && wet
    ice = !obstacle && frozen
    // Downward component of the point's velocity as the airframe rotates.
    rotation =
      (right * f.rollRate - ahead * f.pitchRate) * f.up[1] -
      (ahead * f.yawRate + up * f.rollRate) * f.right[1] +
      (up * f.pitchRate + right * f.yawRate) * f.forward[1]
  }
  if (leg > 0) {
    probe('Wheel', main, -halfTrack, -leg)
    probe('Wheel', main, halfTrack, -leg)
    probe('Wheel', third, 0, f.kind === 'cub' ? -tailwheelHeight - sag : -leg)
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
  return { height, ...point, water, ice, obstacle, pitch, bank, sink, acrossSpeed, tires }
}

const gearLimit = 5.5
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
  return surface.ice ? 'Ice below · Low grip' : 'Gentle approach'
}

const normal = vec3.create()
const along = vec3.create()
const across = vec3.create()
const velocity = vec3.create()
const force = vec3.create()

// Sum each tire's spring, damper and friction at its own contact point.
// Forces are per unit mass, so the moments use squared radii of gyration.
export function groundReaction(
  world: World,
  f: Flight,
  hit: ReturnType<typeof contact>,
  steering: number,
  brake: boolean,
  dt: number,
) {
  if (hit.part !== 'Wheel' || f.gearExtension < 1) {
    if (f.gearExtension < 1 && (hit.part === 'Wheel' || hit.part === 'Belly' || hit.part === 'Tail'))
      return { reason: 'Gear not down', detail: 'Press G earlier on approach' }
    return { reason: hit.part + ' strike', detail: '' }
  }

  // Size the springs for equal static compression with no net pitching moment.
  const { main, third } = wheels[f.kind]
  const { loads, profile } = f
  const rest = f.kind === 'cub' ? tailDown : 0
  const mainArm = main + profile.gear * Math.tan(rest)
  const thirdArm = third + tailwheelHeight * Math.tan(rest)
  const thirdShare = mainArm / (mainArm - thirdArm)
  const stiffness = gravity / (sag * Math.cos(rest))
  let pitch = 0,
    roll = 0,
    turn = 0
  for (const { ahead, right, up, x, z, compression, ice } of hit.tires) {
    // Surface normal and velocity at the tire, including airframe rotation.
    vec3.set(
      normal,
      surface(world, x - 0.5, z) - surface(world, x + 0.5, z),
      1,
      surface(world, x, z - 0.5) - surface(world, x, z + 0.5),
    )
    vec3.normalize(normal, normal)
    const leg = up + compression / Math.max(0.5, f.up[1])
    vec3.scale(velocity, f.track, f.speed)
    vec3.scaleAndAdd(velocity, velocity, f.up, ahead * f.pitchRate - right * f.rollRate)
    vec3.scaleAndAdd(velocity, velocity, f.right, ahead * f.yawRate + leg * f.rollRate)
    vec3.scaleAndAdd(velocity, velocity, f.forward, -leg * f.pitchRate - right * f.yawRate)
    // Steer only the third wheel. A tailwheel turns opposite to a nosewheel.
    const steer = ahead === third ? steering * Math.sign(third) * 0.48 / (1 + (f.speed / 7) ** 2) : 0
    vec3.scaleAndAdd(along, f.forward, f.right, steer)
    vec3.cross(across, along, normal)
    vec3.normalize(across, across)
    vec3.cross(along, normal, across)
    const sink = -vec3.dot(velocity, normal)
    const slip = vec3.dot(velocity, across)
    const side = Math.abs(slip) * 0.5
    if (Math.hypot(Math.max(0, sink), side) > gearLimit) {
      const sideways = side > sink
      const speed = sideways ? rate(Math.abs(slip)) + ' sideways' : rate(sink) + ' into the ground'
      return {
        reason: sideways ? 'Sideways impact' : 'Hard impact',
        detail: speed + '\nLanding gear overloaded · ' + rate(gearLimit) + ' combined limit',
      }
    }

    // A rebounding strut can push but never pull the aircraft toward the ground.
    const share = ahead === third ? thirdShare : (1 - thirdShare) / 2
    const load = share * Math.max(0, stiffness * compression + 16 * sink)
    if (!load) continue
    vec3.scaleAndAdd(loads.support, loads.support, normal, load)
    const speed = vec3.dot(velocity, along)
    const grip = (ice ? 0.12 : 0.72) * load
    const resistance = brake ? grip : 0.025 * load
    // Limit low-speed resistance to the impulse needed to stop this wheel.
    const drive = vec3.dot(loads.thrust, along) + vec3.dot(loads.weight, along)
    const rolling = -clamp(share * (speed / dt + drive), -resistance, resistance)
    const lateral = -slip * Math.min(share / dt, 12 * load / Math.max(8, Math.abs(speed)))
    const fraction = Math.min(1, grip / Math.max(1e-8, Math.hypot(rolling, lateral)))
    vec3.scale(force, along, rolling * fraction)
    vec3.scaleAndAdd(force, force, across, lateral * fraction)
    vec3.add(loads.friction, loads.friction, force)
    vec3.scaleAndAdd(force, force, normal, load)
    const vertical = vec3.dot(force, f.up)
    const forward = vec3.dot(force, f.forward)
    const lateralForce = vec3.dot(force, f.right)
    pitch += ahead * vertical - leg * forward
    roll += leg * lateralForce - right * vertical
    turn += ahead * lateralForce - right * forward
  }
  return {
    pitch: pitch / (profile.span * 0.28) ** 2,
    roll: roll / (profile.span * 0.2) ** 2,
    yaw: turn / (profile.span * 0.32) ** 2,
  }
}
