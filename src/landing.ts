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

export function contact(world: World, f: Flight, floor: number) {
  const { main, halfTrack, third } = wheels[f.kind]
  const leg = f.profile.gear * f.gearExtension
  const drop = f.kind === 'cub' ? 0.435 : leg
  const sin = Math.sin(f.heading),
    cos = Math.cos(f.heading)
  const probe = (ahead: number, right = 0) => {
    const x = f.x + ahead * sin + right * cos
    const z = f.z - ahead * cos + right * sin
    const y = surface(world, x, z)
    return { y, wet: y <= sample(world.water, x, z) }
  }
  const { y: left, wet: wetLeft } = probe(main, -halfTrack)
  const { y: right, wet: wetRight } = probe(main, halfTrack)
  const { y: end, wet: wetEnd } = probe(third)
  const cross = (right - left) / (2 * halfTrack)
  const along = (end - (left + right) / 2) / (third - main)
  // Blend the grade at the axles with the grade over a longer stretch.
  // A small bump under one tyre shouldn't act like a head-on collision.
  const span = Math.abs(third - main)
  const grade = 0.5 * (along + (probe(span).y - probe(-span).y) / (2 * span))
  const normal = Math.hypot(1, grade, cross)
  const pitch = Math.atan(grade)
  const bank = -Math.atan(cross * Math.cos(pitch))
  const tilt = Math.sin(f.bank) * halfTrack
  const side = right + tilt > left - tilt ? 1 : -1
  const axle = Math.max(left - tilt, right + tilt) + leg - main * Math.sin(f.pitch)
  const single = end + drop - third * Math.sin(f.pitch)
  const onMain = axle >= single
  const rotation = onMain ? side * halfTrack * f.rollRate - main * f.pitchRate : -third * f.pitchRate
  // In a sideslip the ground track differs from the fuselage heading.
  const alongSpeed = f.speed * (f.track[0] * sin - f.track[2] * cos)
  const acrossSpeed = f.speed * (f.track[0] * cos + f.track[2] * sin)
  const sink = Math.max(0, (alongSpeed * grade + acrossSpeed * cross - f.climb + rotation) / normal)
  return {
    height: Math.max(axle, single, floor + 0.65 * f.profile.gear),
    water: wetLeft || wetRight || wetEnd || floor <= sample(world.water, f.x, f.z),
    steep: Math.hypot(grade, cross) > 0.27,
    pitch,
    bank,
    sink,
  }
}

const degrees = (radians: number) => Math.round((Math.abs(radians) * 180) / Math.PI) + '°'
const descent = (sink: number) => sink.toFixed(1) + ' m/s'

// A slope under the approach path can give a false sink-rate warning.
// When lined up and clear of the ground, reference the runway instead.
export function finalApproach(f: Flight, site: Airport) {
  const { across, aft } = localPoint(site, f.x + f.originX, f.z + f.originZ)
  const distance = Math.abs(aft) - site.halfLength
  if (distance <= 0 || distance > 1600 || Math.abs(across) > site.halfWidth + 0.12 * distance) return
  if (Math.cos(f.heading - site.heading) * Math.sign(aft) < 0.94) return
  if (f.speed > f.landingSpeed) return 'Slow to ' + speedKmh(f.landingSpeed) + ' km/h'
  if (f.climb < -3.2) return 'Reduce descent · ' + descent(-f.climb)
  const number = String(runwayNumber(site, aft < 0)).padStart(2, '0')
  return site.name + ' · RWY ' + number + ' · ' + Math.ceil(distance) + ' m'
}

export function landingHint(f: Flight, surface: ReturnType<typeof contact>) {
  if (surface.water) return 'Water below'
  if (surface.steep) return 'Steep ground'
  if (surface.sink > 3.2) return 'Reduce descent · ' + descent(surface.sink)
  if (Math.abs(f.bank - surface.bank) > 0.16) return 'Level the wings'
  if (f.pitch - surface.pitch < -0.1) return 'Raise the nose'
  if (f.pitch - surface.pitch > 0.28) return 'Lower the nose'
  if (f.speed > f.landingSpeed) return 'Slow to ' + speedKmh(f.landingSpeed) + ' km/h'
  return 'Gentle approach'
}

// Gameplay tolerances. Speed above the approach target progressively
// consumes the gear's impact margin rather than tripping a speed switch.
export function touchdown(f: Flight, surface: ReturnType<typeof contact>) {
  if (f.gearExtension < 1) return { reason: 'Gear not down', detail: 'Press G earlier on approach' }
  const bank = f.bank - surface.bank
  const pitch = f.pitch - surface.pitch
  const excess = Math.max(0, f.speed / f.landingSpeed - 1) / 0.4
  const impact = surface.sink / 5.5
  if (Math.abs(bank) > Math.PI / 12)
    return { reason: 'Uneven touchdown', detail: degrees(bank) + ' bank relative to ground' }
  if (pitch < -0.15 || pitch > 0.34)
    return {
      reason: pitch < 0 ? 'Nose strike' : 'Tail strike',
      detail: degrees(pitch) + ' pitch relative to ground',
    }
  if (impact ** 2 + excess ** 2 > 1) {
    if (excess > impact)
      return {
        reason: 'Too fast to land',
        detail: 'Aim for ' + speedKmh(f.landingSpeed) + ' km/h or less',
      }
    return { reason: 'Hard impact', detail: descent(surface.sink) + ' into the ground' }
  }
}
