import {
  profiles,
  gravity,
  densityRatio,
  loading,
  propulsion,
  trim,
  deflections,
  forces,
  type Kind,
} from './aerodynamics.ts'
import { advanceOnSphere, convergence, course, direction, radiusM } from './chart.ts'
import { valleyCourse } from './planetSites.ts'
import { mix, smooth } from './noise.ts'
import { quat, vec3 } from 'gl-matrix'
import { sag, tailDown, contact, finalApproach, groundReaction, landingHint } from './landing.ts'
import { approachStart, finalDistance } from './airports.ts'
import { cell, survey, clamp, surface, river, tau, wrap, type World } from './terrain.ts'

export { profiles, type Kind }

export const input = { bank: 0, pitch: 0, yaw: 0, throttle: 0, brake: false }
const approach = (a: number, b: number, rate: number, dt: number) =>
  a + (b - a) * (1 - Math.exp(-rate * dt))
const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
// Ramp digital inputs for fine taps. Releasing stops the turn faster than reversing it.
function deflect(value: number, target: number, travel: number) {
  if (value * target < 0) {
    const center = Math.min(Math.abs(value) / 2, travel)
    value -= Math.sign(value) * center * 2
    travel -= center
  }
  const step = Math.abs(target) < Math.abs(value) ? travel * 4 : travel
  return value + clamp(target - value, -step, step)
}

const command = (v: number) => v * (0.65 + 0.35 * v * v)

export type Start = 'runway' | 'valley' | 'approach' | 'forest' | 'desert' | 'grassland' | 'globe'

// Allow room for the Blackbird's takeoff roll and a delayed pull at high fields.
export const minimumRunway = (kind: Kind) => kind === 'blackbird' ? 1600 : 0

// Scout a start before choosing the local pages to load.
export function departure(world: World, start: Start, kind: Kind) {
  if (start === 'runway') {
    const a = world.airports.nearest(0, 0, minimumRunway(kind))
    const d = a.halfLength - 115
    return { x: a.x - d * a.sin, z: a.z + d * a.cos, y: a.y, heading: a.heading }
  }
  if (start === 'approach') return approachStart(world.airports.nearest(0, 0))
  if (world.atlas || start === 'globe') {
    const { h, water } = survey(world, 0, 0)
    return { x: 0, z: 0, y: Math.max(h, water) + (start === 'globe' ? 350 : 210), heading: 0 }
  }
  if (start === 'valley') return { x: river(1780, world.seed), z: 1780, y: 795, heading: 0 }
  const affinity = ({ wet, dry, terrain, h, water, temp }: ReturnType<typeof survey>) => {
    if (h < 12 || h > 770 || h <= water + 7) return -1
    if (start === 'desert') return dry - 0.06 * terrain
    if (dry > 0.2) return -1
    if (start === 'forest') return temp > 0.25 && h - water > 29 ? wet - 0.12 * terrain : -1
    return 1 - 3 * Math.abs(wet - 0.31) - 0.34 * terrain
  }
  let best = -Infinity,
    point = { x: 0, z: 0, y: 880, heading: 0 }
  for (let radius = 0; radius <= 42; radius++) {
    for (let j = -radius; j <= radius; j++)
      for (let i = -radius; i <= radius; i++) {
        if (Math.max(Math.abs(j), Math.abs(i)) !== radius) continue
        const x = i * 960,
          z = j * 960
        const here = survey(world, x, z)
        if (affinity(here) < 0.64 || (start === 'grassland' && here.wet > 0.37)) continue
        // A broad dry basin can include steep mesa walls. Check the
        // starting cell itself before scoring the longer flight corridor.
        const dx = survey(world, x + cell, z).h - survey(world, x - cell, z).h
        const dz = survey(world, x, z + cell).h - survey(world, x, z - cell).h
        if (Math.hypot(dx, dz) / (2 * cell) > 0.6 || here.volcanic > 0.25) continue
        for (let n = 0; n < 8; n++) {
          const heading = (n * tau) / 8,
            s = Math.sin(heading),
            c = Math.cos(heading)
          let score = 0,
            high = here.h
          for (let d = 0; d <= 2400; d += 300)
            for (const side of [-390, 0, 390]) {
              const sample = survey(world, x + s * d + c * side, z - c * d + s * side)
              score += affinity(sample) - Math.abs(sample.h - here.h) * 0.002
              if (!side) high = Math.max(high, sample.h)
            }
          score -= 0.025 * (high - here.h)
          if (score > best) {
            best = score
            point = { x, z, heading, y: high + 110 }
          }
        }
      }
    if (best > 21 && radius >= 6) break
  }
  return point
}

export class Flight {
  z = 1780
  x = 0
  y = 710
  originX = 0
  originZ = 0
  heading = 0
  bank = 0
  rollRate = 0
  yawRate = 0
  pitchRate = 0
  private aileron = 0
  private elevator = 0
  private rudder = 0
  private separation = 0
  private stalled = false
  private warning = 0
  surfaces: ReturnType<typeof deflections>
  pitch = 0
  normalG = 1
  speedRate = 0
  // Unit velocity, independent of the nose direction.
  readonly track = vec3.create()
  // World-space forces per unit mass for the last physics step. The HUD
  // projects the same vectors we integrate, including signed lift and side force.
  readonly loads = {
    lift: vec3.create(),
    drag: vec3.create(),
    thrust: vec3.create(),
    weight: vec3.fromValues(0, -gravity, 0),
    side: vec3.create(),
    support: vec3.create(),
    friction: vec3.create(),
  }
  path = 0
  readonly kind: Kind
  readonly profile: (typeof profiles)[Kind]
  speed: number
  throttle: number
  power: number
  gearDown: boolean
  gearExtension: number
  alpha = 0
  guided = true
  agl = 0
  status: 'flying' | 'landed' | 'crashed' = 'flying'
  reason = ''
  impactDetail = ''
  impact?: { effect: 'explosion' | 'splash'; x: number; y: number; z: number }
  approachHint = ''
  // -Z points out the nose. These axes stay continuous even when
  // heading and bank are ambiguous at the top of a vertical climb.
  readonly orientation = quat.create()
  readonly forward = vec3.create()
  readonly right = vec3.create()
  readonly up = vec3.create()
  private readonly delta = quat.create()
  private frame?: number[]
  private route: number[][] = []
  destination?: number[]

  get northOffset() {
    return this.frame ? convergence(this.frame, this.x + this.originX, this.z + this.originZ) : 0
  }

  get trueHeading() {
    return this.heading + this.northOffset
  }

  // Start with the nose and velocity aligned in heading.
  private alignTrack() {
    const a = this.path,
      h = this.heading
    vec3.set(this.track, Math.sin(h) * Math.cos(a), Math.sin(a), -Math.cos(h) * Math.cos(a))
    this.pitch = this.path + this.alpha
    quat.setAxisAngle(this.orientation, [0, 1, 0], -this.heading)
    quat.rotateX(this.orientation, this.orientation, this.pitch)
    quat.rotateZ(this.orientation, this.orientation, -this.bank)
    this.readAxes()
  }

  private readAxes() {
    const q = this.orientation
    quat.normalize(q, q)
    vec3.transformQuat(this.forward, [0, 0, -1], q)
    vec3.transformQuat(this.right, [1, 0, 0], q)
    vec3.transformQuat(this.up, [0, 1, 0], q)
    const horizontal = Math.hypot(this.forward[0], this.forward[2])
    this.pitch = Math.atan2(this.forward[1], horizontal)
    if (horizontal > 1e-5) {
      this.heading = Math.atan2(this.forward[0], -this.forward[2])
      this.bank = Math.atan2(-this.right[1], this.up[1])
    }
  }

  get climb() {
    return this.speed * this.track[1]
  }
  get stall() {
    return this.status === 'flying' && this.stalled
  }
  get stallWarning() {
    if (this.status !== 'flying') return 0
    return this.stalled ? 1 : this.warning
  }
  get landingSpeed() {
    return (this.profile.approach * 1.25) / Math.sqrt(densityRatio(this.y))
  }
  // Reserve lift for the initial pull away from the runway.
  get takeoffSpeed() {
    return this.profile.rotation / Math.sqrt(densityRatio(this.y))
  }
  toggleGear() {
    if (this.kind !== 'cub' && this.status === 'flying') this.gearDown = !this.gearDown
  }
  constructor(
    world: World,
    start: Start = 'runway',
    kind: Kind = 'cub',
    site = departure(world, start, kind),
  ) {
    this.frame = world.atlas?.frame
    this.kind = kind
    const p = (this.profile = profiles[kind])
    this.speed = p.cruise
    this.guided = start === 'valley'
    this.gearDown = kind === 'cub' || start === 'runway' || start === 'approach'
    this.gearExtension = Number(this.gearDown)
    Object.assign(this, site)
    this.x = wrap(site.x)
    this.z = wrap(site.z)
    this.originX = site.x - this.x
    this.originZ = site.z - this.z
    if (start === 'runway') {
      this.status = 'landed'
      this.loads.support[1] = gravity
      this.surfaces = deflections(kind, 0)
      this.speed = this.power = this.throttle = 0
      this.alpha = kind === 'cub' ? tailDown : 0
      this.alignTrack()
      this.y += p.gear + sag
      this.y = contact(world, this).height - sag * this.up[1]
      return
    } else if (start === 'approach') {
      this.speed = p.approach / Math.sqrt(densityRatio(site.y))
      this.path = -Math.min(0.047, 2.6 / this.speed)
      this.y = site.y + p.gear - (finalDistance + 108) * Math.tan(this.path)
    } else if (world.atlas) {
      // The guide follows actual drainage downstream. Keep its targets on
      // the sphere so they survive a chart change during long flights.
      const { frame } = world.atlas
      if (this.guided) {
        this.route = valleyCourse(world.atlas).map(({ x, z }) => direction(frame, x, z))
      } else this.speed = Math.max(p.stall * 1.6, p.cruise * 0.68)
      const clearance = kind === 'cub' ? 180 : kind === 'raptor' ? 450 : 760
      for (let d = 0; d <= Math.max(2400, 22 * this.speed); d += 36) {
        const floor = surface(world, this.x + d * Math.sin(this.heading), this.z - d * Math.cos(this.heading))
        this.y = Math.max(this.y, floor + clearance)
      }
      this.speed = Math.max(this.speed, p.stall * 1.65 / Math.sqrt(densityRatio(this.y)))
    } else if (!this.guided) {
      for (let d = 0; d <= 2400; d += 36)
        this.y = Math.max(
          this.y,
          surface(world, this.x + d * Math.sin(this.heading), this.z - d * Math.cos(this.heading)) + 90,
        )
      this.speed = Math.max(p.stall * 1.6, p.cruise * 0.68)
    } else {
      this.y = kind === 'blackbird' ? 2520 : kind === 'raptor' ? 1510 : site.y
      // Match the guide's initial course so the first control input starts
      // with level wings rather than inheriting the turn into the valley.
      const ahead = this.lookAhead()
      this.heading = Math.atan2(river(this.z - ahead, world.seed) - this.x, ahead)
    }
    const density = densityRatio(this.y)
    const balance = trim(
      p,
      loading(p, this.speed, density),
      this.path,
      kind === 'cub' ? 0 : this.gearExtension,
      this.speed,
    )
    this.alpha = balance.alpha
    this.surfaces = deflections(kind, Math.sin(this.alpha))
    this.alignTrack()
    this.throttle = this.power = clamp(balance.thrust / propulsion(p, this.speed, density))
    this.agl = this.y - surface(world, this.x, this.z) - p.gear
  }

  private crash(hit: ReturnType<typeof contact>, reason: string, detail = '') {
    const { x, y, z } = hit
    this.impact = { x, y, z, effect: hit.water ? 'splash' : 'explosion' }
    this.impactDetail = detail
    this.status = 'crashed'
    this.reason = reason
    this.throttle = this.power = 0
  }

  private lookAhead() {
    return this.kind === 'cub' ? clamp(this.speed * 4.7, 220, 530) : clamp(this.speed * 5, 220, 4200)
  }

  private guidance(world: World) {
    const jet = this.kind !== 'cub'
    const ahead = this.lookAhead()
    const z = this.z + this.originZ - ahead
    const x = this.x + this.originX
    const track = Math.atan2(this.track[0], -this.track[2])
    let turn = 0, reach = ahead
    if (this.frame) {
      const here = this.z + this.originZ
      if (this.destination) this.route.length = 0
      while (this.route.length) {
        const next = course(this.frame, x, here, this.route[0])
        if (next.distance > ahead && Math.abs(angle(next.bearing - track)) < 1.8) break
        this.route.shift()
      }
      const target = this.destination ?? this.route[0]
      if (target) {
        const { bearing, distance } = course(this.frame, x, here, target)
        if (distance > ahead) turn = angle(bearing - track)
        else this.destination = undefined
      }
    } else {
      const dx = river(z, world.seed, Math.round(x / 20480)) - x
      turn = angle(Math.atan2(dx, ahead) - track)
      reach = Math.hypot(dx, ahead)
    }
    const bank = clamp(Math.atan((0.52 * this.speed * turn) / gravity), -0.84, 0.84)
    let target = jet ? (this.kind === 'raptor' ? 1510 : 2520) : 615 + 145 * Math.sin(z * 0.00051)
    if (this.frame) target = jet ? 600 : 240
    const horizon = this.frame ? Math.min(8500, this.speed * 25) : ahead
    for (let d = 0; d <= horizon; d += jet ? 150 : 45) {
      target = Math.max(
        target,
        surface(world, this.x + d * Math.sin(this.heading), this.z - d * Math.cos(this.heading)) +
          (this.frame ? (jet ? 460 : 210) - 0.075 * Math.max(0, d - ahead) : 165),
      )
    }
    const path = clamp(Math.atan2(target - this.y, reach), -0.25, 0.15)
    // Ask the same surfaces for enough lift to hold altitude in a turn.
    const extra = 1 / Math.max(0.5, Math.cos(this.bank)) - 1
    return {
      bank: clamp(angle(bank - this.bank) * 1.8 - this.rollRate * 0.32, -1, 1),
      pitch: clamp((path - this.path) * 2.4 + extra * 0.32 - this.pitchRate * 0.12, -1, 1),
    }
  }

  private relocate(x: number, z: number, yaw: number) {
    this.x = wrap(x)
    this.z = wrap(z)
    this.originX = x - this.x
    this.originZ = z - this.z
    if (!yaw) return
    quat.setAxisAngle(this.delta, [0, 1, 0], -yaw)
    quat.multiply(this.orientation, this.delta, this.orientation)
    vec3.transformQuat(this.track, this.track, this.delta)
  }

  changeFrame(frame: number[]) {
    if (!this.frame) return
    const { x, z, yaw } = advanceOnSphere(this.frame, this.x + this.originX, this.z + this.originZ, 0, 0, frame)
    this.relocate(x, z, yaw)
    this.frame = frame
    this.readAxes()
  }

  private move(dt: number) {
    const step = this.speed * dt
    const east = this.x + this.originX, south = this.z + this.originZ
    if (this.frame) {
      // Flight dynamics are local-level. Project horizontal speed at
      // altitude onto the smaller sphere used for ground distances.
      const arc = step * radiusM / (radiusM + this.y)
      const next = advanceOnSphere(this.frame, east, south, arc * this.track[0], arc * this.track[2])
      this.relocate(next.x, next.z, next.yaw)
    } else this.relocate(east + step * this.track[0], south + step * this.track[2], 0)
    this.y += this.climb * dt

    const x = this.pitchRate,
      y = -this.yawRate,
      z = -this.rollRate
    const rate = Math.hypot(x, y, z)
    const half = rate * dt * 0.5
    const scale = rate > 0 ? Math.sin(half) / rate : 0
    quat.set(this.delta, x * scale, y * scale, z * scale, Math.cos(half))
    quat.multiply(this.orientation, this.orientation, this.delta)
    this.readAxes()
    this.alpha = Math.atan2(-vec3.dot(this.track, this.up), vec3.dot(this.track, this.forward))
  }

  private readVelocity() {
    this.speed = vec3.length(this.track)
    if (this.speed < 1e-6) {
      this.speed = 0
      vec3.set(this.track, Math.sin(this.heading), 0, -Math.cos(this.heading))
    } else vec3.normalize(this.track, this.track)
    this.path = Math.atan2(this.track[1], Math.hypot(this.track[0], this.track[2]))
  }

  advance(world: World, dt: number, controls = input) {
    if (dt <= 0) return
    const speed = this.speed
    // Resolve strut motion at 120 Hz or faster and probe at least every two metres.
    const steps = this.agl < 67 ? Math.max(1, Math.ceil(Math.max(120, this.speed / 2) * dt)) : 1
    for (let i = 0; i < steps && this.status !== 'crashed'; i++) this.step(world, dt / steps, controls)
    // Smooth the displayed acceleration using simulation time.
    this.speedRate = approach(this.speedRate, (this.speed - speed) / dt, 5, dt)
  }

  private step(world: World, dt: number, controls: typeof input) {
    this.gearExtension = clamp(this.gearExtension + (this.gearDown ? dt : -dt) / 1.6)
    if (controls.bank || controls.pitch || controls.yaw || controls.brake) this.guided = false
    const stick = this.guided ? this.guidance(world) : controls
    const p = this.profile
    // Evaluate tire and aerodynamic forces together at the middle of the step.
    this.move(dt / 2)
    const floor = surface(world, this.x, this.z)
    this.agl = Math.max(0, this.y - floor - p.gear)
    const density = densityRatio(this.y)
    const q = loading(p, this.speed, density)
    const gear = this.kind === 'cub' ? 0 : this.gearExtension
    this.throttle = clamp(this.throttle + controls.throttle * 0.46 * dt)
    this.power = approach(this.power, this.throttle, 2.8, dt)
    const thrust = propulsion(p, this.speed, density) * this.power
    // Scale by indicated airspeed squared. The guide supplies its own rate feedback.
    const pressure = this.guided ? 0 : q / loading(p, p.stall, 1)
    const assist = smooth(1, 1.2 ** 2, pressure)
    // Blend to cruise handling as the wheels retract, independently of touchdown.
    const cruise = (1 - gear) * smooth(1.4 ** 2, 2 ** 2, pressure)
    const rollTravel = dt * mix(p.travel, p.rollTravel, cruise)
    const pitchTravel = dt * mix(p.travel * 1.45, p.tailTravel, cruise)
    const yawTravel = dt * mix(p.travel, p.tailTravel, cruise)
    this.aileron = deflect(this.aileron, controls.bank, rollTravel)
    this.elevator = deflect(this.elevator, controls.pitch, pitchTravel)
    this.rudder = deflect(this.rudder, controls.yaw, yawTravel)
    const bank = this.guided ? stick.bank : mix(command(this.aileron), this.aileron, cruise)
    const pitch = this.guided ? stick.pitch : command(this.elevator)
    const yaw = command(this.rudder)
    const incidence = this.alpha + p.incidence
    const ratio = Math.abs(incidence) / (p.critical + (incidence > 0 ? p.incidence : 0))
    this.stalled = ratio > (this.stalled ? 0.89 : 1)
    this.warning = clamp((ratio - 0.77) / 0.23)
    const detached = smooth(0.94, 1.24, ratio)
    this.separation = approach(this.separation, detached, detached > this.separation ? 7 : 3, dt)
    const slip = vec3.dot(this.track, this.right)
    const aero = forces(this, q, slip, this.separation, gear, {
      assist,
      cruise,
      pitch,
      roll: bank,
      yaw,
      brake: controls.brake,
    })
    this.surfaces = aero.surfaces
    const loads = this.loads
    vec3.cross(loads.lift, this.right, this.track)
    vec3.normalize(loads.lift, loads.lift)
    vec3.scale(loads.drag, this.track, -aero.drag)
    vec3.scale(loads.thrust, this.forward, thrust)
    vec3.cross(loads.side, this.track, loads.lift)
    vec3.scale(loads.side, loads.side, aero.side)
    vec3.scale(loads.lift, loads.lift, aero.lift)
    vec3.zero(loads.support)
    vec3.zero(loads.friction)
    this.approachHint = ''
    let touching = false
    if (this.agl <= 160) {
      const site = world.airports.at(this.x + this.originX, this.z + this.originZ)
      if (this.agl > 3 && this.climb <= 0.5 && site)
        this.approachHint = finalApproach(this, site) ?? ''
      if (this.agl <= 67) {
        const hit = contact(world, this, site)
        if (hit.obstacle) return this.crash(hit, hit.obstacle)
        if (this.y <= hit.height) {
          if (hit.water) return this.crash(hit, 'Water impact')
          // Keep the horizontal stick usable for taxiing on touchscreens.
          const steering = clamp(yaw + bank, -1, 1)
          const moment = groundReaction(world, this, hit, steering, controls.brake, dt)
          if (moment.reason !== undefined) return this.crash(hit, moment.reason, moment.detail)
          touching = hit.tires.length > 0
          aero.pitch += moment.pitch
          aero.roll += moment.roll
          aero.yaw += moment.yaw
        } else if (this.climb <= 0.5) {
          this.approachHint ||= landingHint(this, hit)
          if (this.gearExtension < 1 && this.climb < 0 && this.speed < 1.4 * this.landingSpeed)
            this.approachHint = this.gearDown ? 'Gear extending' : 'Lower gear · G'
        }
      }
    }
    this.status = touching ? 'landed' : 'flying'
    if (this.status === 'landed') this.guided = false
    this.pitchRate += dt * aero.pitch
    this.rollRate += dt * aero.roll
    this.yawRate += dt * aero.yaw
    // A normal accelerometer at the centre of mass senses specific force,
    // excluding gravity. Use the same mid-step body axis as the applied forces.
    this.normalG =
      (vec3.dot(this.up, loads.lift) +
        vec3.dot(this.up, loads.drag) +
        vec3.dot(this.up, loads.side) +
        vec3.dot(this.up, loads.thrust) +
        vec3.dot(this.up, loads.support) +
        vec3.dot(this.up, loads.friction)) /
      gravity
    vec3.scale(this.track, this.track, this.speed)
    vec3.scaleAndAdd(this.track, this.track, loads.drag, dt)
    vec3.scaleAndAdd(this.track, this.track, loads.lift, dt)
    vec3.scaleAndAdd(this.track, this.track, loads.side, dt)
    vec3.scaleAndAdd(this.track, this.track, loads.thrust, dt)
    vec3.scaleAndAdd(this.track, this.track, loads.weight, dt)
    vec3.scaleAndAdd(this.track, this.track, loads.support, dt)
    vec3.scaleAndAdd(this.track, this.track, loads.friction, dt)
    this.readVelocity()
    this.move(dt / 2)
  }
}
