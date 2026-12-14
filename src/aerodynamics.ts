import { clamp, mix, smooth } from './noise.ts'

export const gravity = 9.81
// SI units, radians. Stall is the clean, sea-level 1 g reference used to
// size the lift curve. Rotation and approach are cues, never force switches.
// See docs/flight.md for the reference aircraft and estimated coefficients.
export const profiles = {
  cub: {
    name: 'Bush plane', mass: 794, area: 16.6, span: 10.7,
    cruise: 50, top: 62, stall: 21.1, rotation: 23, approach: 28,
    thrust: 3000, propPower: 88000,
    incidence: 0.055, critical: 0.26, parasite: 0.037, induced: 0.063, brake: 0.15,
    pitchPressure: 72, pitchMoment: 3.5, pitchDamping: 10, rollDamping: 1.15, rollMoment: 0.85, yawMoment: 1.4,
    travel: 2.4, chase: 21.5, gear: 1.33,
  },
  blackbird: {
    name: 'SR-71 Blackbird', mass: 49000, area: 167, span: 16.94,
    cruise: 280, top: 950, stall: 68, rotation: 99, approach: 82,
    thrust: 289000, propPower: 0,
    incidence: 0.012, critical: 0.32, parasite: 0.017, induced: 0.21, brake: 0.09,
    pitchPressure: 24, pitchMoment: 0.58, pitchDamping: 40, rollDamping: 6.9, rollMoment: 0.13, yawMoment: 0.24,
    travel: 1.9, chase: 41, gear: 2.1,
  },
  raptor: {
    name: 'F-22 Raptor', mass: 26300, area: 78, span: 13.56,
    cruise: 195, top: 650, stall: 56, rotation: 73, approach: 82,
    thrust: 311400, propPower: 0,
    incidence: 0.025, critical: 0.46, parasite: 0.022, induced: 0.13, brake: 0.18,
    pitchPressure: 78, pitchMoment: 1.25, pitchDamping: 27, rollDamping: 2.3, rollMoment: 0.46, yawMoment: 0.65,
    travel: 2.8, chase: 31, gear: 1.65,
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
  return 0.6125 * density * speed * speed * p.area / p.mass
}

export function propulsion(p: Profile, speed: number, density: number) {
  const thrust = p.propPower
    ? p.propPower / Math.hypot(speed, p.propPower / p.thrust)
    : p.thrust
  return thrust * Math.sqrt(density) / p.mass
}

function liftSlope(p: Profile) {
  return gravity / (loading(p, p.stall, 1) * (p.critical + p.incidence))
}

export function dragCoefficient(p: Profile, lift: number, gear: number, brake: number, speed: number) {
  const wave = p.propPower ? 0 : 0.012 * smooth(260, 350, speed)
  return p.parasite + wave + p.induced * lift * lift + gear * 0.018 + brake * p.brake
}

// Balance thrust, drag and weight along and across the flight path.
// Trim runs out before the wing stalls. Slowing further requires back pressure.
export function trim(p: Profile, q: number, path: number, gear: number, speed: number) {
  const slope = liftSlope(p)
  let alpha = 0, thrust = 0
  for (let i = 0; i < 4; i++) {
    const lift = Math.min(slope * (0.74 * p.critical + p.incidence),
      (gravity * Math.cos(path) - thrust * Math.sin(alpha)) / Math.max(q, 0.01))
    alpha = lift / slope - p.incidence
    thrust = (q * dragCoefficient(p, lift, gear, 0, speed) + gravity * Math.sin(path)) / Math.cos(alpha)
  }
  return { alpha, thrust }
}

// Positive deflection raises a trailing edge or moves a rudder to the right.
// The Blackbird shares its trailing edges between pitch and roll.
export function deflections(kind: Kind, q: number, trimAngle: number, pitch = 0, roll = 0, yaw = 0) {
  const p = profiles[kind]
  // Trim supplies the steady deflection. Reduce stick travel under high
  // aerodynamic loads and blend out trim as the stick nears its stops.
  const travel = 1.22 * p.critical / (1 + q / p.pitchPressure)
  const combined = kind === 'blackbird'
  const elevator = Math.sin(trimAngle) * (1 - 0.8 * Math.abs(pitch)) + pitch * travel
  const aileron = roll * 0.35
  return {
    left: clamp((combined ? elevator : 0) - aileron, -0.5, 0.5),
    right: clamp((combined ? elevator : 0) + aileron, -0.5, 0.5),
    elevator, rudder: yaw * 0.48,
  }
}

export function wing(p: Profile, alpha: number, separation: number) {
  // At large incidence the wing behaves increasingly like a flat plate.
  // Keep the forces finite and continuous even in a tailslide.
  const attached = liftSlope(p) * clamp(alpha + p.incidence, -p.critical, p.critical + p.incidence)
  return mix(attached, 0.78 * Math.sin(2 * alpha), separation)
}
