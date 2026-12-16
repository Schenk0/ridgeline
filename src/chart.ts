import type { Planet, Vector } from './geology.ts'
import { radius } from './sphere.ts'

export const radiusM = radius * 1000
export type Atlas = { planet: Planet; frame: number[] }
type Point = ArrayLike<number>

// Each chart has three columns in planet coordinates: east, north, radial up.
// In the aircraft renderer +Z points south. All chart distances are metres.
export function frameAt(unit: Point, heading = 0) {
  const horizontal = Math.hypot(unit[0], unit[2])
  const s = horizontal ? unit[0] / horizontal : 0
  const c = horizontal ? unit[2] / horizontal : 1
  const length = Math.hypot(horizontal, unit[1])
  const a = unit[1] / length, b = horizontal / length
  const u = Math.cos(heading), v = Math.sin(heading)
  return [
    c * u + s * a * v, -b * v, -s * u + c * a * v,
    c * v - s * a * u, b * u, -s * v - c * a * u,
    s * b, a, c * b,
  ]
}

// Spherical exponential map and its inverse. Neither needs a preferred meridian.
export function direction(frame: number[], x: number, z: number): Vector {
  const d = Math.hypot(x, z)
  const k = d ? Math.sin(d / radiusM) / d : 0
  const c = Math.cos(d / radiusM)
  const axis = (i: number) => frame[6 + i] * c + (x * frame[i] - z * frame[3 + i]) * k
  return [axis(0), axis(1), axis(2)]
}

function dot(frame: number[], offset: number, p: Point) {
  return frame[offset] * p[0] + frame[offset + 1] * p[1] + frame[offset + 2] * p[2]
}

export function project(frame: number[], unit: Point) {
  const x = dot(frame, 0, unit), z = -dot(frame, 3, unit)
  const r = Math.hypot(x, z), up = dot(frame, 6, unit)
  if (r < 1e-14) return { x: 0, z: up < 0 ? Math.PI * radiusM : 0 }
  const k = radiusM * Math.atan2(r, up) / r
  return { x: x * k, z: z * k }
}

// Parallel transport both tangent axes along the shortest great circle.
// This is continuous even at the poles, where longitude changes by 180°.
export function transport(frame: number[], p: Point) {
  const d = 1 + dot(frame, 6, p)
  if (d < 1e-12) return frameAt(p)
  const e = dot(frame, 0, p) / d, n = dot(frame, 3, p) / d
  const x = frame[6] + p[0], y = frame[7] + p[1], z = frame[8] + p[2]
  return [
    frame[0] - x * e, frame[1] - y * e, frame[2] - z * e,
    frame[3] - x * n, frame[4] - y * n, frame[5] - z * n,
    p[0], p[1], p[2],
  ]
}

export function convergence(frame: number[], x: number, z: number) {
  const axes = transport(frame, direction(frame, x, z))
  return Math.atan2(-axes[1], axes[4])
}

export function course(frame: number[], x: number, z: number, target: Point) {
  const here = direction(frame, x, z)
  const delta = project(transport(frame, here), target)
  return { bearing: Math.atan2(delta.x, -delta.z), distance: Math.hypot(delta.x, delta.z) }
}

// Move from the aircraft's current tangent plane. The change in local basis
// rotates both track and attitude, including when switching terrain charts.
export function advanceOnSphere(frame: number[], x: number, z: number, dx: number, dz: number, next = frame) {
  const local = transport(frame, direction(frame, x, z))
  const p = direction(local, dx, dz)
  const before = transport(local, p), after = transport(next, p)
  const north = before.slice(3, 6)
  return { ...project(next, p), yaw: Math.atan2(dot(after, 0, north), dot(after, 3, north)) }
}

export function coordinates(point: Point) {
  const degrees = (a: number) => (Math.abs(a) * 180 / Math.PI).toFixed(3) + '°'
  const lon = Math.atan2(point[0], point[2])
  const lat = Math.atan2(point[1], Math.hypot(point[0], point[2]))
  return degrees(lat) + (lat < 0 ? ' S' : ' N') + '  ·  ' + degrees(lon) + (lon < 0 ? ' W' : ' E')
}
