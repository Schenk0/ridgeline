import type { Flight } from './flight.ts'
import { clamp, mix, smooth } from './noise.ts'

export const gravity = 9.81
// SI units, radians. Stall is the clean, sea-level 1 g reference used to
// size the lift curve. Rotation and approach are cues, never force switches.
// Pitch and roll speeds are full-stick rates in rad/s. Response and travel
// are inverse seconds. Yaw power and sideslip feedback give angular acceleration.
// See docs/flight.md for the reference aircraft and estimated coefficients.
export const profiles = {
  cub: {
    name: 'Bush plane',
    mass: 794,
    area: 16.6,
    span: 10.7,
    cruise: 50,
    top: 62,
    stall: 21.1,
    rotation: 23,
    approach: 28,
    thrust: 3000,
    propPower: 88000,
    ramGain: 0,
    incidence: 0.055,
    critical: 0.26,
    parasite: 0.037,
    induced: 0.063,
    brake: 0.15,
    approachPitchSpeed: 0.3,
    pitchSpeed: 0.47,
    pitchResponse: 15,
    pitchRelease: 7,
    cruiseLift: 1,
    pathResponse: 4.74,
    tailTravel: 11,
    rollSpeed: 2.12,
    rollTravel: 1.12,
    rollResponse: 12,
    yawPower: 2.7,
    yawResponse: 7,
    yawStability: 26,
    sideResponse: 2,
    pitchPressure: 72,
    pitchMoment: 3.5,
    pitchDamping: 10,
    rollDamping: 0.9,
    rollMoment: 0.85,
    yawMoment: 1.4,
    travel: 2.4,
    chase: 21.5,
    gear: 1.33,
  },
  blackbird: {
    name: 'SR-71 Blackbird',
    mass: 43000,
    area: 167,
    span: 16.94,
    cruise: 280,
    top: 950,
    stall: 68,
    rotation: 96,
    approach: 82,
    thrust: 289000,
    propPower: 0,
    ramGain: 3,
    incidence: 0.012,
    critical: 0.32,
    parasite: 0.017,
    induced: 0.21,
    brake: 0.09,
    approachPitchSpeed: 0.138,
    pitchSpeed: 0.49,
    pitchResponse: 3.8,
    pitchRelease: 3.2,
    cruiseLift: 1,
    pathResponse: 4.56,
    tailTravel: 9,
    rollSpeed: 1.34,
    rollTravel: 1.9,
    rollResponse: 6.8,
    yawPower: 0.86,
    yawResponse: 2.82,
    yawStability: 9,
    sideResponse: 1,
    pitchPressure: 24,
    pitchMoment: 0.58,
    pitchDamping: 40,
    rollDamping: 4.5,
    rollMoment: 0.13,
    yawMoment: 0.24,
    travel: 1.9,
    chase: 41,
    gear: 2.1,
  },
  spirit: {
    name: 'B-2 Spirit',
    mass: 112000,
    area: 470,
    span: 52.4,
    cruise: 205,
    top: 295,
    stall: 54,
    rotation: 69,
    approach: 73,
    thrust: 438000,
    propPower: 0,
    ramGain: 0,
    incidence: 0.022,
    critical: 0.32,
    parasite: 0.018,
    induced: 0.065,
    brake: 0.11,
    approachPitchSpeed: 0.16,
    pitchSpeed: 0.38,
    pitchResponse: 4.2,
    pitchRelease: 3.6,
    cruiseLift: 1,
    pathResponse: 3.8,
    tailTravel: 8,
    rollSpeed: 0.94,
    rollTravel: 1.65,
    rollResponse: 5.2,
    yawPower: 0.8,
    yawResponse: 3.2,
    yawStability: 10,
    sideResponse: 1,
    pitchPressure: 30,
    pitchMoment: 0.6,
    pitchDamping: 38,
    rollDamping: 1.2,
    rollMoment: 0.15,
    yawMoment: 0.26,
    travel: 1.9,
    chase: 57,
    gear: 2.85,
  },
  raptor: {
    name: 'F-22 Raptor',
    mass: 26300,
    area: 78,
    span: 13.56,
    cruise: 195,
    top: 650,
    stall: 56,
    rotation: 73,
    approach: 82,
    thrust: 311400,
    propPower: 0,
    ramGain: 0,
    incidence: 0.025,
    critical: 0.46,
    parasite: 0.022,
    induced: 0.13,
    brake: 0.18,
    approachPitchSpeed: 0.336,
    pitchSpeed: 0.76,
    pitchResponse: 15,
    pitchRelease: 6.1,
    cruiseLift: 1.4,
    pathResponse: 8.5,
    tailTravel: 11,
    rollSpeed: 2.55,
    rollTravel: 2.55,
    rollResponse: 5.9,
    yawPower: 2.36,
    yawResponse: 4.6,
    yawStability: 31,
    sideResponse: 2.3,
    pitchPressure: 65,
    pitchMoment: 1.25,
    pitchDamping: 36,
    rollDamping: 2.3,
    rollMoment: 0.46,
    yawMoment: 0.65,
    travel: 2.8,
    chase: 31,
    gear: 1.65,
  },
}
export type Kind = keyof typeof profiles
type Profile = (typeof profiles)[Kind]

export function densityRatio(height: number) {
  return Math.exp(-Math.max(0, height) / 9200)
}

// Dynamic pressure times reference area per unit mass. Multiplying by
// a force coefficient gives acceleration in m/s².
export function loading(p: Profile, speed: number, density: number) {
  return (0.6125 * density * speed * speed * p.area) / p.mass
}

export function propulsion(p: Profile, speed: number, density: number) {
  // Give the Blackbird inlet thrust just after liftoff, even in the valley.
  // Above about 17 km, thinning air limits the gain instead of increasing it.
  const inlet = Math.min(1 - 0.4 * density, 6 * density)
  const ram = p.ramGain * inlet * smooth(115, 240, speed)
  const thrust = p.propPower
    ? p.propPower / Math.hypot(speed, p.propPower / p.thrust)
    : p.thrust * (1 + ram)
  return (thrust * Math.sqrt(density)) / p.mass
}

function liftSlope(p: Profile) {
  return gravity / (loading(p, p.stall, 1) * (p.critical + p.incidence))
}

function dragCoefficient(p: Profile, lift: number, gear: number, brake: boolean, speed: number) {
  const wave = p.propPower ? 0 : 0.012 * smooth(260, 350, speed)
  return p.parasite + wave + p.induced * lift * lift + gear * 0.018 + (brake ? p.brake : 0)
}

// Balance thrust, drag and weight along and across the flight path.
// Trim runs out before the wing stalls. Slowing further requires back pressure.
export function trim(p: Profile, q: number, path: number, gear: number, speed: number) {
  const slope = liftSlope(p)
  let alpha = 0,
    thrust = 0
  for (let i = 0; i < 4; i++) {
    const lift = clamp(
      (gravity * Math.cos(path) - thrust * Math.sin(alpha)) / Math.max(q, 0.01),
      0,
      slope * (0.74 * p.critical + p.incidence),
    )
    alpha = lift / slope - p.incidence
    thrust =
      (q * dragCoefficient(p, lift, gear, false, speed) + gravity * Math.sin(path)) / Math.cos(alpha)
  }
  return { alpha, thrust }
}

// Elevons share the same travel between pitch and roll.
const elevons = (kind: Kind) => kind === 'blackbird' || kind === 'spirit'

// Positive deflection raises a trailing edge or moves a rudder to the right.
export function deflections(kind: Kind, elevator: number, aileron = 0, rudder = 0, brake = false) {
  const combined = elevons(kind)
  return {
    left: clamp((combined ? elevator : 0) - aileron, -0.5, 0.5),
    right: clamp((combined ? elevator : 0) + aileron, -0.5, 0.5),
    elevator,
    rudder,
    // On the Spirit, yaw opens one side or eases the opposite brake.
    leftBrake: brake ? 0.54 - Math.max(0, rudder) : Math.max(0, -rudder),
    rightBrake: brake ? 0.54 - Math.max(0, -rudder) : Math.max(0, rudder),
  }
}

function wing(f: Flight, q: number, separation: number, cruise: number) {
  const { profile: p, alpha, speed } = f
  const slope = liftSlope(p)
  let incidence = alpha + p.incidence
  if (cruise > 0) {
    // Path rate is normal acceleration divided by speed. Match its measured
    // response to pitch by steepening the lift curve about 1 g, up to peak lift.
    const liftGradient = slope * q
    const gain = Math.max(0, (p.pathResponse * speed) / liftGradient - 1)
    incidence += cruise * gain * (incidence - gravity / liftGradient)
  }
  const peak = mix(1, p.cruiseLift, cruise)
  const attached = slope * clamp(incidence, -peak * p.critical, peak * (p.critical + p.incidence))
  // Separated flow approaches a flat plate, including in a tailslide.
  return mix(attached, 0.78 * Math.sin(2 * alpha), separation)
}

// Moment derivatives include the appropriate lever arm and rotational inertia.
export function forces(
  f: Flight,
  q: number,
  slip: number,
  separation: number,
  controlSeparation: number,
  gear: number,
  stick: {
    pitch: number
    roll: number
    yaw: number
    brake: boolean
    assist: number
    cruise: number
  },
) {
  const { kind, speed, alpha, profile: p } = f
  const { assist, cruise } = stick
  const inverseSpeed = 1 / Math.max(1, speed)
  // Near stall, match damping at equal dynamic pressure even when true
  // speed is high in thin air. Fade the correction at cruise and as the
  // wing unloads so the nose can drop at the top of a steep climb.
  const equivalentSpeed = Math.sqrt(q / loading(p, 1, 1))
  const correction = (1 - cruise) * smooth(0, p.stall, equivalentSpeed)
  const damping = mix(inverseSpeed, 1 / Math.max(1, equivalentSpeed), correction)
  const pitchLoad = Math.sin(alpha) + p.pitchDamping * f.pitchRate * damping
  const rollLoad = p.rollDamping * p.span * f.rollRate * damping
  const yawLoad = 1.7 * p.span * f.yawRate * damping - slip

  // Unload the low-speed trim as the gear takes the weight.
  const supported = clamp(f.loads.support[1] / gravity)
  const neutral = assist === 1 ? 0 : trim(p, q, f.path, gear, speed).alpha * (1 - supported)
  const travel = (1.22 * p.critical) / (1 + q / p.pitchPressure)
  let elevator = Math.sin(neutral) * (1 - 0.8 * Math.abs(stick.pitch)) + stick.pitch * travel
  let aileron = stick.roll * 0.35
  let rudder = stick.yaw * 0.48
  if (assist > 0) {
    // At stick centre balance the current airflow and arrest rotation.
    // Seeking the cruise trim angle here would pull the nose back on release.
    // Keep low-speed rotation gentle until the tail clears the runway.
    const rotation = kind !== 'cub' && stick.pitch > 0 ? mix(0.55, 1, smooth(0, p.gear * 3, f.agl)) : 1
    const pitchSpeed = mix(p.approachPitchSpeed * rotation, p.pitchSpeed, cruise)
    // Ease into a stall without reducing authority when pushing out of one.
    const easing = smooth(0.7, 1, (alpha * Math.sign(stick.pitch)) / p.critical)
    const pitch = pitchSpeed * stick.pitch * (1 - 0.55 * easing)
    const roll = p.rollSpeed * stick.roll
    const pitchResponse = mix(p.pitchRelease, p.pitchResponse, Math.abs(stick.pitch))
    const pitchAccel = mix(24, pitchResponse, cruise) * (pitch - f.pitchRate)
    const rollAccel = mix(18, p.rollResponse, cruise) * (roll - f.rollRate)
    // Damp yaw relative to the coordinated turn. At cruise the fin also
    // turns the nose into the airflow as the remaining sideslip clears.
    const yawError = f.yawRate + gravity * f.right[1] * inverseSpeed
    const yawAccel = mix(
      14 * (0.12 * stick.yaw - yawError),
      p.yawPower * stick.yaw - p.yawResponse * yawError + p.yawStability * slip,
      cruise,
    )
    const pitchDemand = pitchLoad + pitchAccel / (q * p.pitchMoment)
    const rollDemand = rollLoad + rollAccel / (q * p.rollMoment)
    const yawDemand = yawLoad + yawAccel / (q * p.yawMoment)
    elevator = mix(elevator, clamp(pitchDemand, -0.55, 0.55), assist)
    aileron = mix(aileron, clamp(rollDemand, -0.4, 0.4), assist)
    rudder = mix(rudder, clamp(yawDemand / 0.29, -0.48, 0.48), assist)
  }

  const surfaces = deflections(kind, elevator, aileron, rudder, stick.brake)
  const { left, right } = surfaces
  const tail = elevons(kind) ? (left + right) / 2 : elevator
  const coefficient = wing(f, q, separation, cruise)
  const flow = 1 - 0.68 * controlSeparation
  const drag =
    dragCoefficient(p, coefficient, gear, stick.brake, speed) +
    separation * (0.25 + 1.3 * Math.sin(alpha) ** 2) +
    0.65 * slip * slip +
    0.04 * (left * left + right * right + rudder * rudder)
  // Arrest small sideslips promptly without multiplying broadside loads.
  const sideGain = mix(4 * q, speed * p.sideResponse, cruise)
  const side = mix(q * 0.65 * slip, (sideGain * slip) / (1 + 5 * slip * slip), assist)
  return {
    surfaces,
    lift: q * coefficient * (1 - slip * slip),
    drag: q * drag,
    side: -side - q * 0.12 * rudder,
    pitch: q * p.pitchMoment * (tail * flow - pitchLoad),
    roll: q * p.rollMoment * ((right - left) * 0.5 * flow - rollLoad),
    yaw: q * p.yawMoment * (0.29 * rudder * flow - yawLoad),
  }
}
