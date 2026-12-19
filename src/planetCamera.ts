import type { Vector } from './geology.ts'
import { clamp, smooth } from './noise.ts'
import { radius } from './sphere.ts'

export const rad = Math.PI / 180
export const closest = 80
export const orbitalSpan = 70000

export function detailOpacity(span: number) {
  return smooth(128000, orbitalSpan, span)
}

// Descend along a logarithmic zoom path. Start with a north-up globe,
// reveal the skyline at valley scale and approach eye level in the last stretch.
export function pitchFor(span: number) {
  return 68 + 5 * smooth(15000, 600, span) + 14 * smooth(320, closest, span)
}

export function viewingAngles(span: number, terrain: boolean, pitchOffset: number, heading: number) {
  const approach = terrain ? smooth(Math.log(orbitalSpan), Math.log(13500), Math.log(span)) : 0
  const pitch = clamp(pitchFor(span) + pitchOffset, 10, span <= closest + .1 ? 118 : 88)
  return { tilt: approach * rad * pitch, bearing: approach * heading }
}

// Ease out of the flat chart as the camera tips toward the horizon.
// The projection, terrain patch and click targets must expand together.
export function perspective(tilt: number) {
  return smooth(0, 10 * rad, tilt)
}

// Intersect a pointer ray with the tangent plane at the target. Near the
// horizon, limit the leverage of a distant point. At eye level zoom
// converges on the target itself. x and y are fractions of the long side.
export function pointerOffset(x: number, y: number, span: number, { tilt, bearing }: { tilt: number, bearing: number }) {
  const angle = Math.min(tilt, 65 * rad)
  const depth = Math.max(.5, 1 - perspective(tilt) * y * Math.tan(angle) / .86)
  const scale = span / (radius * 1000) * (tilt ? smooth(closest, 290, span) : 1) / depth
  const north = y / Math.cos(angle)
  return [
    scale * (x * Math.cos(bearing) + north * Math.sin(bearing)),
    scale * (north * Math.cos(bearing) - x * Math.sin(bearing)),
  ] as const
}

// Keep the point under the cursor fixed as the scale and tilt change together.
export function zoomCenter(lon: number, lat: number, from: number, to: number,
  x: number, y: number, terrain: boolean, pitch: number, heading: number) {
  const offset = (span: number) => pointerOffset(x, y, span, viewingAngles(span, terrain, pitch, heading))
  return anchorGlobe(lon, lat, ...offset(from), ...offset(to))
}

// Rotate the globe so the point at (x,y) moves to (u,v) in disc coordinates.
export function anchorGlobe(lon: number, lat: number, x: number, y: number, u: number, v: number) {
  const p = unproject(orientation(lon, lat), x, y)
  if (!p || u*u + v*v >= 1) return { lon, lat }
  const w = Math.sqrt(1 - u*u - v*v)
  lat = clamp(Math.asin(clamp(p[1] / Math.hypot(v, w), -1, 1)) - Math.atan2(v, w), -Math.PI / 2, Math.PI / 2)
  lon = Math.atan2(p[0], p[2]) - Math.atan2(u, w * Math.cos(lat) - v * Math.sin(lat))
  return { lon, lat }
}

export function orientation(longitude: number, latitude: number) {
  const s = Math.sin(longitude), c = Math.cos(longitude), a = Math.sin(latitude), b = Math.cos(latitude)
  return [c, 0, -s, -s * a, b, -c * a, s * b, a, c * b]
}

export function unproject(frame: number[], u: number, v: number): Vector | undefined {
  const w = 1 - u * u - v * v
  if (w < 0) return
  const depth = Math.sqrt(w)
  const project = (i: number) => frame[i] * u + frame[i + 3] * v + frame[i + 6] * depth
  return [project(0), project(1), project(2)]
}
