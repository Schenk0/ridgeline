import { profiles, gravity, densityRatio, loading, propulsion, dragCoefficient, trim, deflections, wing, type Kind } from './aerodynamics.ts'
import { smooth } from './noise.ts'
export { profiles, type Kind } from './aerodynamics.ts'
import { quat, vec3 } from 'gl-matrix'
import { wheels, contact, finalApproach, landingHint, touchdown } from './landing.ts'
import { approachStart, finalDistance, localPoint } from './airports.ts'
import { hitsBuilding } from './airportBuildings.ts'
import { hitsTree } from './forest.ts'
import { cell, survey, clamp, surface, river, tau, wrap, type World } from './terrain.ts'

export const input = { bank: 0, pitch: 0, yaw: 0, throttle: 0, brake: false }
const tailDown = Math.asin((profiles.cub.gear - 0.435) / (wheels.cub.main - wheels.cub.third))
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
  private warning = 0
  surfaces: ReturnType<typeof deflections>
  pitch = 0
  private readonly track = vec3.create()
  private readonly normal = vec3.create()
  private readonly side = vec3.create()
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
  // -Z points out the nose. These axes stay continuous even when
  // heading and bank are ambiguous at the top of a vertical climb.
  readonly orientation = quat.create()
  readonly forward = vec3.create()
  readonly right = vec3.create()
  readonly up = vec3.create()
  private readonly delta = quat.create()

  private align() {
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
    return this.profile.approach * 1.25 / Math.sqrt(densityRatio(this.y))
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
    site = departure(world, start),
  ) {
    this.kind = kind
    const p = (this.profile = profiles[kind])
    this.surfaces = deflections(kind, 0, 0)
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
      this.alpha = kind === 'cub' ? tailDown : 0
      this.alignTrack()
      this.y = contact(world, this, site.y).height
      return
    } else if (start === 'approach') {
      this.speed = p.approach / Math.sqrt(densityRatio(site.y))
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
    const density = densityRatio(this.y)
    const balance = trim(p, loading(p, this.speed, density), this.path, kind === 'cub' ? 0 : this.gearExtension, this.speed)
    this.alpha = balance.alpha
    this.alignTrack()
    this.throttle = this.power = clamp(balance.thrust / propulsion(p, this.speed, density))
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
    const turn = angle(Math.atan2(dx, ahead) - Math.atan2(this.track[0], -this.track[2]))
    const bank = clamp(Math.atan(0.52 * this.speed * turn / gravity), -0.84, 0.84)
    let target = jet ? (this.kind === 'raptor' ? 1510 : 2520) : 615 + 145 * Math.sin(z * 0.00051)
    for (let d = 0; d <= ahead; d += jet ? 150 : 45) {
      target = Math.max(
        target,
        surface(world, this.x + d * Math.sin(this.heading), this.z - d * Math.cos(this.heading)) + 165,
      )
    }
    const path = clamp(Math.atan2(target - this.y, Math.hypot(dx, ahead)), -0.25, 0.15)
    // Ask the same surfaces for enough lift to hold altitude in a turn.
    const extra = 1 / Math.max(0.5, Math.cos(this.bank)) - 1
    return {
      bank: clamp(angle(bank - this.bank) * 1.8 - this.rollRate * 0.32, -1, 1),
      pitch: clamp((path - this.path) * 2.4 + extra * 0.32 - this.pitchRate * 0.12, -1, 1),
    }
  }

  private rotate(dt: number) {
    const x = this.pitchRate, y = -this.yawRate, z = -this.rollRate
    const rate = Math.hypot(x, y, z)
    const half = rate * dt * 0.5
    const scale = rate > 0 ? Math.sin(half) / rate : 0
    quat.set(this.delta, x * scale, y * scale, z * scale, Math.cos(half))
    quat.multiply(this.orientation, this.orientation, this.delta)
    this.readAxes()
  }

  private alignTrack() {
    const a = this.path, h = this.heading
    vec3.set(this.track, Math.sin(h) * Math.cos(a), Math.sin(a), -Math.cos(h) * Math.cos(a))
    this.pitch = this.path + this.alpha
    this.align()
  }

  advance(world: World, dt: number, controls = input) {
    if (this.status === 'crashed') return
    this.gearExtension = clamp(this.gearExtension + (this.gearDown ? dt : -dt) / 1.6)
    if (controls.bank || controls.pitch || controls.yaw || controls.brake) this.guided = false
    const stick = this.guided ? this.guidance(world) : controls
    const p = this.profile
    const onGround = this.status === 'landed'
    const density = densityRatio(this.y)
    const q = loading(p, this.speed, density)
    const gear = this.kind === 'cub' ? 0 : this.gearExtension
    const available = propulsion(p, this.speed, density)
    const balance = trim(p, q, this.path, gear, this.speed)
    this.throttle = clamp(this.throttle + controls.throttle * 0.46 * dt)
    this.power = approach(this.power, this.throttle, 2.8, dt)
    const thrust = available * this.power
    const travel = p.travel * dt
    this.aileron = deflect(this.aileron, stick.bank, travel)
    this.elevator = deflect(this.elevator, stick.pitch, travel)
    this.rudder = deflect(this.rudder, controls.yaw, travel)
    const bank = this.guided ? stick.bank : command(this.aileron)
    const pitch = this.guided ? stick.pitch : command(this.elevator)
    const yaw = command(this.rudder)
    this.surfaces = deflections(this.kind, q, onGround ? 0 : balance.alpha, pitch, bank, yaw)
    const { left, right, elevator, rudder } = this.surfaces
    const tail = this.kind === 'blackbird' ? (left + right) / 2 : elevator
    const incidence = this.alpha + p.incidence
    const ratio = Math.abs(incidence) / (p.critical + (incidence > 0 ? p.incidence : 0))
    this.stalled = !onGround && ratio > (this.stalled ? 0.89 : 1)
    this.warning = clamp((ratio - 0.77) / 0.23)
    const detached = smooth(0.94, 1.24, ratio)
    this.separation = approach(this.separation, detached, detached > this.separation ? 7 : 3, dt)
    const slip = vec3.dot(this.track, this.right)
    const coefficient = wing(p, this.alpha, this.separation)
    const lift = q * coefficient * (1 - slip * slip)
    const drag = q * (dragCoefficient(p, coefficient, gear, Number(controls.brake && !onGround), this.speed)
      + this.separation * (0.25 + 1.3 * Math.sin(this.alpha) ** 2) + 0.65 * slip * slip
      + 0.04 * (left * left + right * right + rudder * rudder))
    // Static stability opposes incidence and sideslip. Rotating a surface
    // through the air adds local flow proportional to rate times lever arm.
    const inverseSpeed = 1 / Math.max(1, this.speed)
    const flow = 1 - 0.68 * this.separation
    const pitchAccel = q * p.pitchMoment * (tail * flow - Math.sin(this.alpha)
      - p.pitchDamping * this.pitchRate * inverseSpeed)
    if (onGround) {
      const normal = gravity * Math.cos(this.path) - lift - thrust * Math.sin(this.alpha)
      const friction = Math.max(0, normal) * (controls.brake ? 0.72 : 0.025)
      this.speed = Math.max(0, this.speed + dt * (thrust * Math.cos(this.alpha) - drag - friction - gravity * Math.sin(this.path)))
      this.yawRate = approach(this.yawRate, (yaw + bank) * clamp(this.speed / 12) * 0.38, 4, dt)
      this.heading += this.yawRate * dt
      // As weight comes off the gear the aircraft can pivot on the mains.
      // The third wheel prevents the nose (or the Cub's tail) passing through the strip.
      const { main } = wheels[this.kind]
      const inertia = (p.span * 0.28) ** 2
      this.pitchRate += dt * (pitchAccel + main * Math.max(0, normal) / inertia - 3 * this.pitchRate)
      const attitude = this.alpha + this.pitchRate * dt
      this.alpha = this.kind === 'cub' ? clamp(attitude, -0.07, tailDown) : clamp(attitude, 0, 0.22)
      if (attitude !== this.alpha) this.pitchRate = 0
      if (normal < 0) {
        // The centre of mass is already rising as the nosewheel lifts.
        const rise = Math.max(0, -main * this.pitchRate) - normal * dt
        const departure = Math.atan2(rise, this.speed)
        this.path += departure
        this.alpha -= departure
        this.status = 'flying'
      }
      this.alignTrack()
    } else {
      this.pitchRate += dt * pitchAccel
      this.rollRate += dt * q * p.rollMoment * ((right - left) * 0.5 * flow
        - p.rollDamping * p.span * this.rollRate * inverseSpeed)
      this.yawRate += dt * q * p.yawMoment * (slip + 0.29 * rudder * flow
        - 1.7 * p.span * this.yawRate * inverseSpeed)
      // Integrate momentum in world axes. Lift and fin force are perpendicular
      // to travel, even when the nose and the velocity disagree.
      vec3.cross(this.normal, this.right, this.track)
      vec3.normalize(this.normal, this.normal)
      vec3.cross(this.side, this.track, this.normal)
      vec3.scale(this.track, this.track, this.speed - drag * dt)
      vec3.scaleAndAdd(this.track, this.track, this.normal, lift * dt)
      vec3.scaleAndAdd(this.track, this.track, this.side, -q * (0.65 * slip + 0.12 * rudder) * dt)
      vec3.scaleAndAdd(this.track, this.track, this.forward, thrust * dt)
      this.track[1] -= gravity * dt
      this.speed = vec3.length(this.track)
      vec3.normalize(this.track, this.track)
      this.path = Math.atan2(this.track[1], Math.hypot(this.track[0], this.track[2]))
      this.rotate(dt)
      this.alpha = Math.atan2(-vec3.dot(this.track, this.up), vec3.dot(this.track, this.forward))
    }
    const step = this.speed * dt
    const x = this.x + step * this.track[0],
      z = this.z + step * this.track[2]
    this.x = wrap(x)
    this.z = wrap(z)
    this.originX += x - this.x
    this.originZ += z - this.z
    this.y += this.climb * dt
    const floor = surface(world, this.x, this.z)
    this.agl = Math.max(0, this.y - floor - p.gear)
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
      // A rotating wheel can still touch as lift unloads the gear.
      // Keep the airframe above the contact plane while climbing away.
      if (this.pitchRate > 0 && this.path > support.pitch) {
        this.y = support.height
        return
      }
      this.status = 'landed'
      this.separation = 0
      this.stalled = false
      this.warning = 0
      this.guided = false
      this.throttle = 0
      this.pitchRate = this.rollRate = 0
      this.alpha = this.pitch - support.pitch
    }
    // Settle onto the local slope through rollout, preserving the nose
    // attitude on the first frame of contact.
    this.path = support.pitch
    this.bank = approach(this.bank, support.bank, 6, dt)
    this.alignTrack()
    this.y = support.height
    this.agl = 0
  }
}
