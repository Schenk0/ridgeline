import { vec3 } from 'gl-matrix'
import { gravity } from './aerodynamics.ts'
import type { Flight } from './flight.ts'
import { wingtips } from './jets.ts'
import { smooth } from './noise.ts'

export const lifetime = 0.55
const frequency = 60
export const samples = Math.ceil(lifetime * frequency) + 2

// Each row holds three vec4s for the vertex shader: left and right tip
// positions with their densities, then downwash velocity and release time.
export class WingtipTrails {
  readonly points = new Float32Array(samples * 12)
  count = 0
  private tick = 0
  private expires = 0

  reset() {
    this.count = this.expires = 0
  }

  record(f: Flight, time: number) {
    if (f.kind === 'cub') return
    const lift = f.loads.lift
    const load = vec3.dot(lift, f.up) / gravity
    // A raised aileron unloads its wing. Approximate the imbalance from
    // differential deflection so the Blackbird's shared pitch input cancels.
    const differential = 2.2 * (f.surfaces.right - f.surfaces.left)
    const flow = f.status === 'flying'
      ? smooth(0.8, 1.2, f.speed / f.profile.stall) * (1 - f.stallWarning)
      : 0
    const left = flow * smooth(1.25, 3.8, Math.abs(load + differential))
    const right = flow * smooth(1.25, 3.8, Math.abs(load - differential))
    if (time > this.expires) this.count = 0
    if (left || right) this.expires = time + lifetime
    else if (!this.count) return

    // Keep the head attached on every physics step, even between samples.
    const { points } = this
    const tick = Math.floor(time * frequency)
    if (!this.count || tick !== this.tick) {
      points.copyWithin(12, 0, this.count * 12)
      this.count = Math.min(samples, this.count + 1)
      this.tick = tick
    }
    const tip = wingtips[f.kind]
    for (let j = 0; j < 3; j++) {
      const center = j === 0 ? f.x : j === 1 ? f.y : f.z
      const aft = center + tip.y * f.up[j] - tip.z * f.forward[j]
      points[j] = aft - tip.x * f.right[j]
      points[4 + j] = aft + tip.x * f.right[j]
      // Drift opposite the lift at release, independent of subsequent rolls.
      points[8 + j] = -0.06 * lift[j]
    }
    points[3] = left
    points[7] = right
    points[11] = time
  }
}
