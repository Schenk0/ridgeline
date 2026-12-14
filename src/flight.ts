import { quat, vec3 } from 'gl-matrix'
import { contact, finalApproach, landingHint, touchdown } from './landing.ts'
import { approachStart, finalDistance, localPoint } from './airports.ts'
import { hitsBuilding } from './airportBuildings.ts'
import { hitsTree } from './forest.ts'
import { cell, survey, clamp, surface, river, tau, wrap, type World } from './terrain.ts'

export const input = { bank: 0, pitch: 0, yaw: 0, throttle: 0, brake: false }
const gravity = 9.81
const approach = (a: number, b: number, rate: number, dt: number) =>
  a + (b - a) * (1 - Math.exp(-rate * dt))
const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
// A key asks for full travel, but the surface has to move there first.
// Spring return is faster than pressing through to the opposite stop.
function deflect(value: number, target: number, travel: number) {
  if (value * target < 0) {
    const center = Math.min(Math.abs(value) / 2, travel)
    value -= Math.sign(value) * center * 2
    travel -= center
  }
  const step = Math.abs(target) < Math.abs(value) ? travel * 2 : travel
  return value + clamp(target - value, -step, step)
}

const command = (v: number) => v * (0.65 + 0.35 * v * v)

export const profiles = {
  cub: {
    name: 'Bush plane',
    cruise: 72,
    top: 98,
    thrust: 6.5,
    stall: 25,
    roll: 1.24,
    pitch: 0.44,
    turn: 0.32,
    yaw: 0.145,
    response: 5.7,
    chase: 21.5,
    gear: 1.33,
  },
  blackbird: {
    name: 'SR-71 Blackbird',
    cruise: 420,
    top: 850,
    thrust: 65,
    stall: 72,
    roll: 0.85,
    pitch: 0.215,
    turn: 0.105,
    yaw: 0.046,
    response: 4.7,
    chase: 41,
    gear: 2.1,
  },
  raptor: {
    name: 'F-22 Raptor',
    cruise: 210,
    top: 460,
    thrust: 72,
    stall: 54,
    roll: 2.02,
    pitch: 0.64,
    turn: 0.69,
    yaw: 0.164,
    response: 6.7,
    chase: 31,
    gear: 1.65,
  },
}
export type Kind = keyof typeof profiles
export type Start = 'runway' | 'valley' | 'approach' | 'forest' | 'desert' | 'grassland'

// Survey unbounded, un-eroded terrain before choosing which pages to load.
export function departure(world: World, start: Start) {
  if (start === 'runway') {
    const a = world.airports.nearest(0, 0)
    const d = a.halfLength - 115
    return { x: a.x - d * a.sin, z: a.z + d * a.cos, y: a.y, heading: a.heading }
  }
  if (start === 'approach') return approachStart(world.airports.nearest(0, 0))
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
  private liftMargin = Infinity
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
  approachHint = ''
  // -Z is the direction of travel. These axes stay continuous even when
  // heading and bank are ambiguous at the top of a vertical climb.
  readonly orientation = quat.create()
  readonly forward = vec3.create()
  readonly right = vec3.create()
  readonly up = vec3.create()
  private readonly delta = quat.create()

  private align() {
    quat.setAxisAngle(this.orientation, [0, 1, 0], -this.heading)
    quat.rotateX(this.orientation, this.orientation, this.path)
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
    this.path = Math.atan2(this.forward[1], horizontal)
    if (horizontal > 1e-5) {
      this.heading = Math.atan2(this.forward[0], -this.forward[2])
      this.bank = Math.atan2(-this.right[1], this.up[1])
    }
  }

  get pitch() {
    return this.path + this.alpha
  }
  get climb() {
    return this.speed * this.forward[1]
  }
  get stall() {
    return this.status === 'flying' && this.stalled
  }
  get stallWarning() {
    if (this.status !== 'flying') return 0
    return this.stalled ? 1 : clamp((1.26 - this.liftMargin) / 0.26)
  }
  get landingSpeed() {
    return this.profile.stall * 1.56
  }
  // Reserve lift for the initial pull away from the runway.
  get takeoffSpeed() {
    return this.profile.stall * 1.14
  }
  toggleGear() {
    if (this.kind !== 'cub' && this.status === 'flying') this.gearDown = !this.gearDown
  }
  private drag() {
    const p = this.profile
    const ratio = this.speed / p.top
    return (
      0.66 + (p.thrust - 0.66) * ratio * ratio + 0.32 * (p.stall / Math.max(this.speed, p.stall)) ** 2
    )
  }

  constructor(
    world: World,
    start: Start = 'runway',
    kind: Kind = 'cub',
    site = departure(world, start),
  ) {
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
      this.speed = this.power = this.throttle = 0
      this.alpha = kind === 'cub' ? 0.15 : 0
      this.align()
      this.y = contact(world, this, site.y).height
      return
    } else if (start === 'approach') {
      this.speed = p.stall * 1.24
      this.path = -Math.min(0.047, 2.6 / this.speed)
      this.y = site.y + p.gear - (finalDistance + 108) * Math.tan(this.path)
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
    this.align()
    this.throttle = this.power = clamp((this.drag() + gravity * Math.sin(this.path)) / p.thrust)
    this.agl = this.y - surface(world, this.x, this.z) - p.gear
  }

  private crash(reason: string, detail = '') {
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
    const dx = river(z, world.seed, Math.round(x / 20480)) - x
    const turn = angle(Math.atan2(dx, ahead) - this.heading)
    const bank = clamp(turn * 2.85, -0.84, 0.84)
    let target = jet ? (this.kind === 'raptor' ? 1510 : 2520) : 615 + 145 * Math.sin(z * 0.00051)
    for (let d = 0; d <= ahead; d += jet ? 150 : 45) {
      target = Math.max(
        target,
        surface(world, this.x + d * Math.sin(this.heading), this.z - d * Math.cos(this.heading)) + 165,
      )
    }
    const path = clamp(Math.atan2(target - this.y, Math.hypot(dx, ahead)), -0.36, 0.33)
    return {
      bank: clamp(angle(bank - this.bank) * 2.6 - this.rollRate * 0.19, -1, 1),
      pitch: clamp(((path - this.path) * 1.65) / this.profile.pitch - this.pitchRate * 0.38, -1, 1),
    }
  }

  private rotate(dt: number, agility: number, sink: number) {
    // Add only a little coordinated steering at a steady bank. Pulling
    // through a turn, loop or barrel roll is driven by the local elevator.
    const p = this.profile
    const steady =
      1 - clamp(2 * Math.abs(this.rollRate / p.roll) + 2 * Math.abs(this.pitchRate / p.pitch))
    const turn = -this.right[1] * Math.min(p.turn, gravity / this.speed) * agility * steady
    const q = this.orientation
    quat.setAxisAngle(this.delta, [0, 1, 0], -turn * dt)
    quat.multiply(q, this.delta, q)
    // Lost lift bends the path toward the ground during a stall,
    // including when inverted. Apply the combined body rate in one step.
    const x = this.pitchRate - sink * this.up[1]
    const y = -this.yawRate + sink * this.right[1]
    const z = -this.rollRate
    const rate = Math.hypot(x, y, z)
    const half = rate * dt * 0.5
    const scale = rate > 0 ? Math.sin(half) / rate : 0
    quat.set(this.delta, x * scale, y * scale, z * scale, Math.cos(half))
    quat.multiply(q, q, this.delta)
    this.readAxes()
  }

  advance(world: World, dt: number, controls = input) {
    if (this.status === 'crashed') return
    this.gearExtension = clamp(this.gearExtension + (this.gearDown ? dt : -dt) / 1.6)
    if (controls.bank || controls.pitch || controls.yaw || controls.brake) this.guided = false
    const stick = this.guided ? this.guidance(world) : controls
    const p = this.profile
    this.throttle = clamp(this.throttle + controls.throttle * 0.46 * dt)
    this.power = approach(this.power, this.throttle, 2.8, dt)
    const thrust = p.thrust * this.power
    const onGround = this.status === 'landed'
    const airspeed = this.speed / p.stall
    const travel = 0.41 * p.response * dt
    this.aileron = deflect(this.aileron, stick.bank, travel)
    this.elevator = deflect(this.elevator, stick.pitch, travel)
    this.rudder = deflect(this.rudder, controls.yaw, travel)
    // Guidance already supplies continuous commands with its own damping.
    const bank = this.guided ? stick.bank : command(this.aileron)
    const pitch = this.guided ? stick.pitch : command(this.elevator)
    const yaw = command(this.rudder)
    if (onGround) {
      // Keep aerodynamic drag continuous at touchdown. Only rolling
      // resistance and deliberate braking add to it on the runway.
      const resistance = this.drag() + 0.3 + (controls.brake ? p.stall * 0.26 : 0)
      this.speed = Math.max(0, this.speed + (thrust - resistance) * dt)
      this.yawRate = approach(this.yawRate, (yaw + bank) * clamp(this.speed / 12) * 0.38, 4, dt)
      this.alpha = approach(this.alpha, (this.kind === 'cub' ? 0.15 : 0) + pitch * 0.065, 3, dt)
      // Holding a flare through touchdown should not immediately launch again.
      if (this.speed >= this.takeoffSpeed && this.throttle > 0.2 && pitch > 0.1 && !controls.brake) {
        this.status = 'flying'
        // Transfer incidence to the climb without jumping the airframe or camera.
        this.path += 0.04
        this.alpha -= 0.04
        this.y += 0.12
      }
      this.heading += this.yawRate * dt
      this.align()
    } else {
      // The guide steers the horizon-relative flight path. In manual flight
      // the stick commands angular velocity about the aircraft's own axes.
      const jet = this.kind !== 'cub'
      const highSpeed = clamp((this.speed - p.cruise) / (p.top - p.cruise))
      const pressure = airspeed * airspeed
      // Approximate lift demand relative to level flight. Pulling harder
      // consumes the available lift margin even above the nominal stall speed.
      // Scale the extra load down so arcade loops remain possible.
      const normalAcceleration = this.speed * this.pitchRate
      const demand = Math.max(0.65, 1 + (0.32 * normalAcceleration) / gravity)
      this.liftMargin = pressure / demand
      this.stalled = this.liftMargin < (this.stalled ? 1.12 : 1)
      const loss = clamp(1 - this.liftMargin)
      this.separation = approach(this.separation, loss, loss > this.separation ? 1.25 : 2.4, dt)
      const authority = clamp(pressure / 2.25, 0.06, 1)
      const agility = authority * (1 - highSpeed * (jet ? 0.48 : 0.22))
      const assist =
        !this.guided && !jet ? this.right[1] * Math.max(0, this.up[1]) * (1 - Math.abs(bank)) * 0.72 : 0
      const roll =
        (bank * p.roll * (1 - 0.21 * highSpeed) + assist) * authority * (1 - 0.78 * this.separation)
      const elevator =
        pitch *
        p.pitch *
        agility *
        (pitch > 0 ? (1 - this.separation) ** 2 : jet && !this.guided ? 0.72 : 1)
      // A rotating aircraft coasts as the surfaces centre. Keep angular
      // damping continuous through a release or a change of direction.
      this.rollRate = approach(this.rollRate, roll, p.response * 1.22, dt)
      this.yawRate = approach(this.yawRate, yaw * p.yaw * agility, p.response * 0.78, dt)
      this.pitchRate = approach(this.pitchRate, elevator, p.response, dt)

      const load = (this.pitchRate / p.pitch) ** 2
      const induced = p.thrust * ((jet ? 0.035 : 0.055) * load + 0.012 * (this.rollRate / p.roll) ** 2)
      // An air brake loses effectiveness with dynamic pressure.
      const brake = controls.brake ? p.thrust * 0.78 * clamp((this.speed / (0.68 * p.cruise)) ** 2) : 0
      this.speed = Math.max(
        4,
        this.speed + (thrust - this.drag() - induced - brake - gravity * this.forward[1]) * dt,
      )
      // Let the path settle before the nose follows. Bound the angular
      // response in deep stalls where dividing by speed becomes singular.
      const sink = (gravity * this.separation) / Math.max(this.speed, p.stall * 0.82, 29)
      if (this.guided) {
        this.bank = angle(this.bank + this.rollRate * dt)
        this.heading += (p.turn * Math.sin(this.bank) * authority + this.yawRate) * dt
        this.path += (this.pitchRate - sink * Math.cos(this.path)) * dt
        this.align()
      } else {
        this.rotate(dt, agility, sink)
      }
      this.alpha = approach(
        this.alpha,
        (0.052 * this.pitchRate) / p.pitch +
          0.11 * clamp((1.55 - airspeed) / 0.6) +
          0.085 * this.separation,
        3.2,
        dt,
      )
    }
    const step = this.speed * dt
    const x = this.x + step * this.forward[0],
      z = this.z + step * this.forward[2]
    this.x = wrap(x)
    this.z = wrap(z)
    this.originX += x - this.x
    this.originZ += z - this.z
    this.y += this.climb * dt
    const floor = surface(world, this.x, this.z)
    this.agl = this.y - floor - p.gear
    if (hitsTree(world, this.x, this.z, this.agl)) return this.crash('Tree strike')
    this.approachHint = ''
    if (this.status === 'flying' && this.agl > 160) return
    const px = this.x + this.originX,
      pz = this.z + this.originZ
    const site = world.airports.at(px, pz)
    if (site && this.agl < 30) {
      const { across, aft } = localPoint(site, px, pz)
      if (hitsBuilding(site, across, aft, this.agl)) return this.crash('Building strike')
    }
    if (this.status === 'flying' && this.agl > 3 && this.climb <= 0.5 && site)
      this.approachHint = finalApproach(this, site) ?? ''
    if (this.status === 'flying' && this.agl > 67) return
    const support = contact(world, this, floor)
    if (this.status === 'flying' && this.y > support.height) {
      if (this.climb > 0.5) return
      this.approachHint ||= landingHint(this, support)
      if (this.gearExtension < 1 && this.climb < 0 && this.speed < 1.4 * this.landingSpeed)
        this.approachHint = this.gearDown ? 'Gear extending' : 'Lower gear · G'
      return
    }
    if (support.water) return this.crash('Water impact')
    if (support.steep) return this.crash('Terrain too steep')
    if (this.status === 'flying') {
      const failure = touchdown(this, support)
      if (failure) return this.crash(failure.reason, failure.detail)
      this.status = 'landed'
      this.separation = 0
      this.stalled = false
      this.liftMargin = Infinity
      this.guided = false
      this.throttle = 0
      this.pitchRate = this.rollRate = 0
      this.alpha = this.pitch - support.pitch
    }
    // Settle onto the local slope through rollout, preserving the nose
    // attitude on the first frame of contact.
    this.path = support.pitch
    this.bank = approach(this.bank, support.bank, 6, dt)
    this.align()
    this.y = support.height
    this.agl = 0
  }
}
