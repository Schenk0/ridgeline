import { clamp, smooth } from './noise.ts'
import { radius } from './sphere.ts'

export const rad = Math.PI / 180
export const closest = 80
export const orbitalSpan = 70000

// Both globes resolve the surface and elevation layers at regional scale.
export function detailOpacity(span: number, layer: number) {
  return layer <= 1 ? smooth(128000, orbitalSpan, span) : 0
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

// Intersect a pointer ray with the tangent plane at the target. Near the
// horizon, limit the leverage of a distant point. At eye level zoom
// converges on the target itself. x and y are fractions of the long side.
export function pointerOffset(x: number, y: number, span: number, { tilt, bearing }: { tilt: number, bearing: number }) {
  const angle = Math.min(tilt, 65 * rad)
  const depth = Math.max(.5, 1 - y * Math.tan(angle) / .86)
  const scale = span / (radius * 1000) * (tilt ? smooth(closest, 290, span) : 1) / depth
  const north = y / Math.cos(angle)
  return [
    scale * (x * Math.cos(bearing) + north * Math.sin(bearing)),
    scale * (north * Math.cos(bearing) - x * Math.sin(bearing)),
  ] as const
}
