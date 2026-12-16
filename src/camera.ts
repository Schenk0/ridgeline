import { mat4, quat, vec3 } from 'gl-matrix'
import type { Flight } from './flight.ts'
import { tau } from './noise.ts'
import { clamp, surface, type World } from './terrain.ts'

const ahead = [0, 0, -1] as const
const above = [0, 1, 0] as const
const rest = 1.1
const closest = 0.65
const degree = Math.PI / 180

export const pilotSeat = {
  cub: [0, 0.65, -0.5],
  raptor: [0, 1.15, -5.7],
  spirit: [-0.53, 1.76, -6.68],
  blackbird: [0, 1.1, -12.7],
} as const

export type CameraMode = 'chase' | 'horizon' | 'tail' | 'pilot' | 'cinematic'

export class FlightCamera {
  readonly eye = vec3.create()
  readonly forward = vec3.create()
  readonly up = vec3.create()
  private readonly view = quat.create()
  readonly matrix = mat4.create()
  private readonly delta = quat.create()
  private readonly axis = vec3.create()
  private lastFlight?: Flight
  private mode?: CameraMode
  private course = 0
  private slope = 0
  private lastTime = 0
  private yaw = 0
  private lookPitch = 0
  private targetYaw = 0
  private targetPitch = 0
  private idle = 0
  private distance = 1
  private targetDistance = 1
  private shot?: { x: number; y: number; z: number; cut: number; orbitRadius?: number }
  private angle = 0
  flybyFov = 0

  zoom(factor: number) {
    this.targetDistance = clamp(this.targetDistance * factor, closest, 6)
  }

  look(dx: number, dy: number) {
    const f = this.lastFlight
    const shot = this.shot
    if (shot && f && !shot.orbitRadius) {
      // Start a manual orbit from the current flyby, wherever the plane is in the pass.
      const x = shot.x - f.originX - f.x
      const y = shot.y - f.y
      const z = shot.z - f.originZ - f.z
      shot.orbitRadius = Math.hypot(x, y, z)
      this.yaw = this.targetYaw = Math.atan2(-x, z)
      this.lookPitch = this.targetPitch = Math.atan2(-y, Math.hypot(x, z))
    } else if (this.idle > rest) {
      // Restart at the current view if the player interrupts the return.
      this.targetYaw = this.yaw
      this.targetPitch = this.lookPitch
    }
    this.idle = 0
    this.targetYaw += dx
    if (this.mode === 'pilot') {
      this.targetYaw = clamp(this.targetYaw, -Math.PI, Math.PI)
    } else if (Math.abs(this.targetYaw) > Math.PI) {
      // Shift both angles together so smoothing stays continuous and the return takes the short way.
      const turns = Math.round(this.targetYaw / tau) * tau
      this.targetYaw -= turns
      this.yaw -= turns
    }
    this.targetPitch = clamp(this.targetPitch - dy, -1.16, 1.52)
  }

  resetShot() {
    this.shot = undefined
  }

  private center() {
    this.mode = undefined
    this.yaw = this.lookPitch = this.targetYaw = this.targetPitch = this.idle = 0
    this.shot = undefined
  }

  private updateLook(dt: number) {
    this.idle += dt
    const t = clamp((this.idle - rest) / 1.8)
    const remaining = 1 - t * t * (3 - 2 * t)
    const smoothing = 1 - Math.exp(-18 * dt)
    this.yaw += (this.targetYaw * remaining - this.yaw) * smoothing
    this.lookPitch += (this.targetPitch * remaining - this.lookPitch) * smoothing
  }

  private get pitch() {
    // Limit the combined pitch so looking around in a dive can't flip the horizon.
    return this.mode === 'horizon' ? clamp(this.slope - 9 * degree + this.lookPitch, -1.52, 1.52) : this.lookPitch
  }

  // Follow the flight path in world space so the aircraft can roll independently.
  private follow(f: Flight, dt: number) {
    const [x, , z] = f.track
    const horizontal = Math.hypot(x, z)
    const course = Math.atan2(x, -z)
    if (this.mode !== 'horizon') {
      this.course = horizontal > 0.01 ? course : f.heading
      this.slope = f.path
      return
    }
    // At the top of a loop the horizontal track reverses. Ease around the
    // short way, with less influence from the track near vertical.
    const turn = course - this.course
    this.course += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-4 * horizontal * dt))
    this.slope += (f.path - this.slope) * (1 - Math.exp(-4 * dt))
  }

  // Minimum camera elevation for the entire sight line to clear the terrain.
  private clearance(f: Pick<Flight, 'x' | 'y' | 'z'>, world: World, dx: number, dz: number, margin = 32) {
    const steps = Math.ceil(Math.hypot(dx, dz) / 32)
    let floor = surface(world, f.x + dx, f.z + dz) + margin
    for (let i = 1; i < steps; i++) {
      const t = i / steps
      const ground = surface(world, f.x + dx * t, f.z + dz * t)
      floor = Math.max(floor, f.y + (ground + Math.min(7, t * margin) - f.y) / t)
    }
    return floor
  }

  // Keep the horizon upright even if the plane hit nose first or inverted.
  private explosion(f: Flight, hit: NonNullable<Flight['impact']>, world: World, time: number) {
    const radius = f.profile.chase + 10 * (1 - Math.exp(-3 * time))
    const dx = -Math.sin(f.heading) * radius
    const dz = Math.cos(f.heading) * radius
    const shake = Math.sin(time * 43) * Math.exp(-time * 5)
    const y = Math.max(hit.y + radius * 0.32 + shake, this.clearance(hit, world, dx, dz, 3))
    vec3.set(this.eye, hit.x + dx, y, hit.z + dz)
    mat4.lookAt(this.matrix, this.eye, [hit.x, hit.y + 3, hit.z], above)
  }

  private flyby(f: Flight, time: number, world: World) {
    const x = f.x + f.originX,
      z = f.z + f.originZ
    const { eye, forward, up } = this
    let shot = this.shot
    const radius = f.profile.chase
    if (shot?.orbitRadius && this.idle <= rest) {
      const horizontal = shot.orbitRadius * Math.cos(this.lookPitch)
      const dx = -horizontal * Math.sin(this.yaw)
      const dz = horizontal * Math.cos(this.yaw)
      shot.x = x + dx
      shot.z = z + dz
      shot.y = Math.max(f.y - shot.orbitRadius * Math.sin(this.lookPitch), this.clearance(f, world, dx, dz))
    } else if (
      !shot ||
      time >= shot.cut ||
      Math.hypot(shot.x - x, shot.z - z) < radius ||
      shot.y < this.clearance(f, world, shot.x - x, shot.z - z)
    ) {
      // Vary the side, height and length of successive passes. Keep the
      // camera in absolute coordinates as the flight origin rolls over.
      const angle = this.angle++ % 4
      const lead = Math.min(2.35 + angle * 0.18, 1150 / Math.max(1, f.speed))
      const travel = Math.max(4 * radius, f.speed * lead)
      const offset = (angle % 2 ? -1 : 1) * (radius * 1.8 + travel * (angle < 2 ? 0.16 : 0.32))
      const dx = f.track[0] * travel + Math.cos(f.heading) * offset
      const dz = f.track[2] * travel + Math.sin(f.heading) * offset
      const y = f.y + f.track[1] * travel + travel * [0.18, 0.045, 0.36, -0.095][angle]
      shot = {
        x: x + dx,
        z: z + dz,
        y: Math.max(y, this.clearance(f, world, dx, dz) + 12),
        cut: time + 2.1 * lead,
      }
      this.shot = shot
    } else {
      shot.orbitRadius = undefined
    }
    vec3.set(eye, shot.x - f.originX, shot.y, shot.z - f.originZ)
    vec3.set(forward, f.x - eye[0], f.y - eye[1], f.z - eye[2])
    // Let the plane grow in frame on approach without losing the wings.
    this.flybyFov = 2 * Math.atan(0.018 + (0.68 * radius) / vec3.length(forward))
    vec3.normalize(forward, forward)
    vec3.cross(up, forward, above)
    vec3.normalize(up, vec3.cross(up, up, forward))
    mat4.lookAt(this.matrix, eye, [f.x, f.y, f.z], up)
  }

  update(f: Flight, mode: CameraMode, time: number, world: World, impactTime: number) {
    if (f.impact) return this.explosion(f, f.impact, world, impactTime)
    if (f !== this.lastFlight) {
      this.center()
      this.distance = this.targetDistance = 1
    } else {
      if (mode !== this.mode) this.center()
      const dt = time - this.lastTime
      this.updateLook(dt)
      this.distance += (this.targetDistance - this.distance) * (1 - Math.exp(-10 * dt))
    }
    if (mode === 'horizon') this.follow(f, time - this.lastTime)
    this.mode = mode
    this.lastTime = time
    this.lastFlight = f
    if (mode === 'cinematic') return this.flyby(f, time, world)
    const pilot = mode === 'pilot'
    const { view, eye, axis, delta, up, forward } = this
    const jet = f.kind !== 'cub'
    if (mode === 'horizon') quat.setAxisAngle(view, above, -this.course)
    else quat.copy(view, f.orientation)
    if (pilot) {
      vec3.transformQuat(eye, pilotSeat[f.kind], view)
      quat.rotateY(view, view, -this.yaw)
      quat.rotateX(view, view, this.pitch - 0.075)
    } else {
      const arm = closest * f.profile.chase * (0.95 + 0.08 * clamp(f.speed / f.profile.top))
      quat.rotateY(view, view, -this.yaw)
      // Look down a little more to show the flying wing's outline.
      const chaseAngle = (f.kind === 'spirit' ? 14 : 9) * degree
      quat.rotateX(view, view, this.pitch - (mode === 'chase' ? chaseAngle : 0))
      vec3.transformQuat(eye, [0, 0, arm * Math.hypot(1, jet ? 0.39 : 0.3)], view)
    }
    // Project clearance back along the zoom line. At rotation the default chase
    // distance must clear the runway too, or zoom snaps in as the nose rises.
    const floorAt = (scale: number) =>
      (this.clearance(f, world, eye[0] * scale, eye[2] * scale, 1.45) - f.y) / scale
    const chase = mode === 'chase'
    const floor = chase ? Math.max(floorAt(1), floorAt(1 / closest)) : floorAt(1)
    if (eye[1] < floor) {
      // Keep the plane framed when the orbit would put the eye underground.
      vec3.normalize(axis, eye)
      eye[1] = floor
      if (!pilot) {
        vec3.normalize(forward, eye)
        quat.rotationTo(delta, axis, forward)
        quat.multiply(view, delta, view)
      }
    }
    if (!pilot) {
      // Stop additional zoom at intervening terrain.
      let scale = this.distance / closest
      if (!(chase && this.distance === 1) && eye[1] < floorAt(scale)) {
        let near = 1
        while (scale - near > 0.005) {
          const mid = (near + scale) / 2
          if (eye[1] >= floorAt(mid)) near = mid
          else scale = mid
        }
        scale = near
      }
      vec3.scale(eye, eye, scale)
    }
    vec3.add(eye, eye, [f.x, f.y, f.z])
    vec3.transformQuat(forward, ahead, view)
    vec3.transformQuat(up, above, view)
    mat4.fromRotationTranslation(this.matrix, view, eye)
    mat4.invert(this.matrix, this.matrix)
  }
}
