import { mat4, quat, vec3 } from 'gl-matrix'
import type { Flight } from './flight.ts'
import { mix, smooth, tau } from './noise.ts'
import { clamp, surface, type World } from './terrain.ts'

const ahead = [0, 0, -1] as const
const above = [0, 1, 0] as const
const rest = 1.1
const trackingDuration = 7
const closest = 0.65
const degree = Math.PI / 180

export const pilotSeat = {
  cub: [0, 0.65, -0.5],
  raptor: [0, 1.15, -5.7],
  spirit: [-0.53, 1.76, -6.68],
  blackbird: [0, 1.1, -12.7],
} as const

export type CameraMode = 'chase' | 'horizon' | 'tail' | 'pilot' | 'cinematic'

// World-space angles keep the horizon stable through rolls and vertical climbs.
type Shot =
  | { kind: 'pass'; cut: number; x: number; y: number; z: number }
  | { kind: 'track'; cut: number; heading: number; high: boolean }
  | { kind: 'orbit'; radius: number }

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
  private shot?: Shot
  private sequence = 0
  private lead = 0
  flybyFov = 0

  zoom(factor: number) {
    this.targetDistance = clamp(this.targetDistance * factor, closest, 6)
  }

  look(dx: number, dy: number) {
    const f = this.lastFlight
    const shot = this.shot
    if (shot && f && shot.kind !== 'orbit') {
      // Pick up the actual position, including any lift over a ridge.
      const x = this.eye[0] - f.x
      const y = this.eye[1] - f.y
      const z = this.eye[2] - f.z
      this.shot = { kind: 'orbit', radius: Math.hypot(x, y, z) }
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
    this.sequence = this.lead = 0
  }

  private updateLook(dt: number) {
    this.idle += dt
    if (this.shot?.kind === 'orbit' && this.idle > rest) {
      // Continue around the plane from the released angle until the next cut.
      this.yaw += 0.24 * dt * smooth(rest, rest + 0.5, this.idle)
      this.targetYaw = this.yaw
      this.targetPitch = this.lookPitch
      return
    }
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
  private clearance(
    f: Pick<Flight, 'x' | 'y' | 'z'>,
    world: World,
    dx: number,
    dz: number,
    margin: number,
    cinematic = false,
  ) {
    const steps = Math.ceil(Math.hypot(dx, dz) / (cinematic ? 8 : 32))
    // A long pass can skim a ridge near the aircraft. Keep a buffer there
    // too, bounded by the aircraft's own clearance during takeoff.
    const near = cinematic ? clamp(f.y - surface(world, f.x, f.z), 0, 4) : 0
    let floor = surface(world, f.x + dx, f.z + dz) + margin
    for (let i = 1; i < steps; i++) {
      const t = i / steps
      const ground = surface(world, f.x + dx * t, f.z + dz * t)
      floor = Math.max(floor, f.y + (ground + clamp(t * margin, near, 7) - f.y) / t)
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

  private nextShot(f: Flight, time: number, world: World): Shot {
    // Alternate long-lens passes with a low side dolly and a descending rear arc.
    // On the ground a fixed camera would just hold a still frame.
    if (f.speed < 12 && this.sequence % 2 === 0) this.sequence++
    const index = this.sequence++ % 4
    if (index % 2) return { kind: 'track', cut: time + trackingDuration, heading: f.heading, high: index === 3 }

    const lead = Math.min(2.6, 1600 / f.speed)
    const travel = Math.max(3 * f.profile.chase, f.speed * lead)
    const side = (index ? -1 : 1) * (1.45 * f.profile.chase + 0.25 * travel)
    const dx = f.track[0] * travel + Math.cos(f.heading) * side
    const dz = f.track[2] * travel + Math.sin(f.heading) * side
    const y = f.y + (f.track[1] + (index ? -0.07 : 0.14)) * travel
    const floor = this.clearance(f, world, dx, dz, 8, true)
    // If the view would be almost straight down, stay close to the aircraft.
    if (floor - f.y > travel) return this.nextShot(f, time, world)
    return {
      kind: 'pass',
      cut: time + 2.1 * lead,
      x: f.x + f.originX + dx,
      z: f.z + f.originZ + dz,
      y: Math.max(y, floor + 6),
    }
  }

  private flyby(f: Flight, time: number, world: World, dt: number) {
    const { eye, forward, up, axis } = this
    const radius = f.profile.chase
    let shot = this.shot
    if (shot?.kind === 'pass') {
      const dx = shot.x - f.originX - f.x
      const dz = shot.z - f.originZ - f.z
      // Cut to a nearby moving shot if the pilot turns into the lens or
      // a ridge enters the line of sight.
      if (Math.hypot(dx, dz) < radius || shot.y < this.clearance(f, world, dx, dz, 8, true)) shot = undefined
    }
    if (!shot || (shot.kind === 'orbit' ? this.idle > rest + 3 : time >= shot.cut)) {
      this.shot = shot = this.nextShot(f, time, world)
      this.lead = 0
    }

    if (shot.kind === 'pass') {
      vec3.set(eye, shot.x - f.originX, shot.y, shot.z - f.originZ)
    } else {
      let yaw = this.yaw
      let pitch = -this.lookPitch
      let distance = radius
      if (shot.kind === 'orbit') {
        distance = shot.radius
        this.lead *= Math.exp(-6 * dt)
      } else {
        const t = 1 - (shot.cut - time) / trackingDuration
        const arc = smooth(0, 1, t)
        yaw = shot.heading + (shot.high ? mix(-1.6, -0.28, arc) : mix(2.7, 1.1, arc))
        pitch = shot.high ? mix(0.94, 0.22, arc) : mix(-0.15, 0.26, arc)
        distance *= shot.high ? mix(2.6, 1.15, arc) : mix(1.05, 1.85, arc)
        this.lead = Math.sin(Math.PI * t) * 0.24
      }
      const dx = -distance * Math.cos(pitch) * Math.sin(yaw)
      const dz = distance * Math.cos(pitch) * Math.cos(yaw)
      const y = Math.max(f.y + distance * Math.sin(pitch), this.clearance(f, world, dx, dz, 4, true))
      vec3.set(eye, f.x + dx, y, f.z + dz)
    }

    vec3.set(axis, f.x, f.y, f.z)
    const distance = vec3.distance(axis, eye)
    // Fit the flying wing span and the long Blackbird fuselage even in portrait.
    // Limit zoom-out on distant passes so fast jets stay legible.
    const half = Math.max(0.81 * f.profile.span, radius * 0.54) + Math.min(radius * 0.55, distance * 0.01)
    this.flybyFov = 2 * Math.atan(half / distance)
    // Leave room ahead of the aircraft on tracking shots.
    vec3.scaleAndAdd(axis, axis, f.track, half * this.lead)
    vec3.normalize(forward, vec3.subtract(forward, axis, eye))
    vec3.cross(up, forward, above)
    vec3.normalize(up, vec3.cross(up, up, forward))
    mat4.lookAt(this.matrix, eye, axis, up)
  }

  update(f: Flight, mode: CameraMode, time: number, world: World, impactTime: number) {
    if (f.impact) return this.explosion(f, f.impact, world, impactTime)
    const dt = time - this.lastTime
    if (f !== this.lastFlight) {
      this.center()
      this.distance = this.targetDistance = 1
    } else {
      if (mode !== this.mode) this.center()
      this.updateLook(dt)
      this.distance += (this.targetDistance - this.distance) * (1 - Math.exp(-10 * dt))
    }
    if (mode === 'horizon') this.follow(f, dt)
    this.mode = mode
    this.lastTime = time
    this.lastFlight = f
    if (mode === 'cinematic') return this.flyby(f, time, world, dt)
    const pilot = mode === 'pilot'
    const { view, eye, axis, delta, up, forward } = this
    const jet = f.kind !== 'cub'
    if (mode === 'horizon') quat.setAxisAngle(view, above, -this.course)
    else quat.copy(view, f.orientation)
    if (pilot) {
      vec3.transformQuat(eye, pilotSeat[f.kind], view)
      quat.rotateY(view, view, -this.yaw)
      quat.rotateX(view, view, this.pitch - 0.105)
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
      if (!pilot) {
        // Even a small lift needs a matching tilt. rotationTo rounds small angles to zero.
        const horizontal = Math.hypot(eye[0], eye[2])
        const lift = Math.atan2(floor, horizontal) - Math.atan2(eye[1], horizontal)
        if (horizontal) vec3.set(axis, -eye[2] / horizontal, 0, eye[0] / horizontal)
        else vec3.set(axis, 1, 0, 0)
        quat.setAxisAngle(delta, axis, lift)
        quat.multiply(view, delta, view)
      }
      eye[1] = floor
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
