import type { Vector } from './geology.ts'
import { tau } from './noise.ts'

const tilt = 23.44 * tau / 360
export const year = 365.2422

// Days since the March equinox, with noon at longitude zero at the epoch.
// A circular orbit and one extra axial turn per year give a 24 h mean solar day.
export function skyAt(days: number) {
  const orbit = tau * days / year
  const spin = tau * days + orbit
  const s = Math.sin(spin), c = Math.cos(spin)
  const x = Math.sin(orbit) * Math.cos(tilt), z = Math.cos(orbit)
  const sun: Vector = [x * c - z * s, Math.sin(orbit) * Math.sin(tilt), x * s + z * c]
  return { sun, spin: [c, s], days }
}
export type Sky = ReturnType<typeof skyAt>

// Both map and flight use east, north, up. Flight converts to Y-up on upload.
export function localSun(frame: number[], sun: Vector): Vector {
  const dot = (i: number) => frame[i] * sun[0] + frame[i + 1] * sun[1] + frame[i + 2] * sun[2]
  return [dot(0), dot(3), dot(6)]
}

function localDay(point: number[], sun: Vector) {
  const hourAngle = Math.atan2(point[0], point[2]) - Math.atan2(sun[0], sun[2])
  return (1.5 + hourAngle / tau) % 1
}

export function setSolarTime(days: number, point: number[], minutes: number) {
  const fraction = minutes / 1440
  // Correct once for the small change in orbital position during the jump.
  const shift = fraction - localDay(point, skyAt(days).sun)
  days += shift - Math.round(shift)
  const error = fraction - localDay(point, skyAt(days).sun)
  return days + error - Math.round(error)
}

export function solarMinutes(point: number[], sun: Vector) {
  return Math.round(localDay(point, sun) * 1440) % 1440
}

export function clockLabel(minutes: number) {
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0')
}
