import type { Flight } from './flight.ts'
import { clamp, mix, smooth } from './noise.ts'

export const gravity = 9.81
// SI units, radians. Stall is the clean, sea-level 1 g reference used to
// size the lift curve. Rotation and approach are cues, never force switches.
// Pitch and roll speeds are full-stick rate requests at cruise.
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
    pitchSpeed: 0.5,
    rollSpeed: 1.52,
    pitchPressure: 72,
    pitchMoment: 3.5,
    pitchDamping: 10,
    rollDamping: 1.15,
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
    ramGain: 1.53,
    incidence: 0.012,
    critical: 0.32,
    parasite: 0.017,
    induced: 0.21,
    brake: 0.09,
    pitchSpeed: 0.23,
    rollSpeed: 0.86,
    pitchPressure: 24,
    pitchMoment: 0.58,
    pitchDamping: 40,
    rollDamping: 6.9,
    rollMoment: 0.13,
    yawMoment: 0.24,
    travel: 1.9,
    chase: 41,
    gear: 2.1,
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
    pitchSpeed: 0.56,
    rollSpeed: 2.1,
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
  // Propeller thrust becomes power-limited. The Blackbird gains inlet
  // thrust at supersonic speeds, particularly in the thin upper atmosphere.
  const ram = p.ramGain * (1 - density) * smooth(300, 880, speed)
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

// Positive deflection raises a trailing edge or moves a rudder to the right.
// The Blackbird shares its trailing edges between pitch and roll.
export function deflections(kind: Kind, elevator: number, aileron = 0, rudder = 0) {
  const combined = kind === 'blackbird'
  return {
    left: clamp((combined ? elevator : 0) - aileron, -0.5, 0.5),
    right: clamp((combined ? elevator : 0) + aileron, -0.5, 0.5),
    elevator,
    rudder,
  }
}

function wing(p: Profile, alpha: number, separation: number) {
  // At large incidence the wing behaves increasingly like a flat plate.
  // Keep the forces finite and continuous even in a tailslide.
  const attached = liftSlope(p) * clamp(alpha + p.incidence, -p.critical, p.critical + p.incidence)
  return mix(attached, 0.78 * Math.sin(2 * alpha), separation)
}

// Moment derivatives include the appropriate lever arm and rotational inertia.
// The guide already has rate feedback and commands the surfaces directly.
export function forces(
  f: Flight,
  q: number,
  slip: number,
  separation: number,
  gear: number,
  stick: { pitch: number; roll: number; yaw: number; brake: boolean },
) {
  const { kind, speed, alpha, profile: p } = f
  const onGround = f.status === 'landed'
  const inverseSpeed = 1 / Math.max(1, speed)
  const pitchLoad = Math.sin(alpha) + p.pitchDamping * f.pitchRate * inverseSpeed
  const rollLoad = p.rollDamping * p.span * f.rollRate * inverseSpeed
  const yawLoad = 1.7 * p.span * f.yawRate * inverseSpeed - slip

  // Pressure scales with speed squared. Blend from direct control at the
  // clean stall speed to full rate control at 1.2 times that speed.
  const pressure = q / loading(p, p.stall, 1)
  const assist = onGround || f.guided ? 0 : smooth(1, 1.2 ** 2, pressure)
  const neutral = onGround || assist === 1 ? 0 : trim(p, q, f.path, gear, speed).alpha
  const travel = (1.22 * p.critical) / (1 + q / p.pitchPressure)
  let elevator = Math.sin(neutral) * (1 - 0.8 * Math.abs(stick.pitch)) + stick.pitch * travel
  let aileron = stick.roll * 0.35
  let rudder = stick.yaw * 0.48
  if (assist > 0) {
    // At stick centre balance the current airflow and arrest rotation.
    // Seeking the cruise trim angle here would pull the nose back on release.
    const pitchPower = mix(0.6, 1, smooth(1.2 ** 2, 2 ** 2, pressure))
    // Ease into a stall without reducing authority when pushing out of one.
    const easing = smooth(0.7, 1, (alpha * Math.sign(stick.pitch)) / p.critical)
    const pitch = p.pitchSpeed * pitchPower * stick.pitch * (1 - 0.55 * easing)
    const roll = p.rollSpeed * stick.roll
    // Follow the turn due to gravity in a bank, even with no rudder input.
    const yaw = 0.12 * stick.yaw - gravity * f.right[1] * inverseSpeed
    const pitchDemand = pitchLoad + (24 * (pitch - f.pitchRate)) / (q * p.pitchMoment)
    const rollDemand = rollLoad + (18 * (roll - f.rollRate)) / (q * p.rollMoment)
    const yawDemand = yawLoad + (14 * (yaw - f.yawRate)) / (q * p.yawMoment)
    elevator = mix(elevator, clamp(pitchDemand, -0.55, 0.55), assist)
    aileron = mix(aileron, clamp(rollDemand, -0.4, 0.4), assist)
    rudder = mix(rudder, clamp(yawDemand / 0.29, -0.48, 0.48), assist)
  }

  const surfaces = deflections(kind, elevator, aileron, rudder)
  const { left, right } = surfaces
  const tail = kind === 'blackbird' ? (left + right) / 2 : elevator
  const coefficient = wing(p, alpha, separation)
  const flow = 1 - 0.68 * separation
  const drag =
    dragCoefficient(p, coefficient, gear, stick.brake && !onGround, speed) +
    separation * (0.25 + 1.3 * Math.sin(alpha) ** 2) +
    0.65 * slip * slip +
    0.04 * (left * left + right * right + rudder * rudder)
  // Arrest small sideslips promptly without multiplying broadside loads.
  const side = mix(0.65 * slip, (4 * slip) / (1 + 5 * slip * slip), assist)
  return {
    surfaces,
    lift: q * coefficient * (1 - slip * slip),
    drag: q * drag,
    side: -q * (side + 0.12 * rudder),
    pitch: q * p.pitchMoment * (tail * flow - pitchLoad),
    roll: q * p.rollMoment * ((right - left) * 0.5 * flow - rollLoad),
    yaw: q * p.yawMoment * (0.29 * rudder * flow - yawLoad),
  }
}
