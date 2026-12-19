import { convergence, direction, frameAt, project, radiusM, type Atlas } from './chart.ts'
import type { Planet } from './geology.ts'
import { clamp, mix, smooth } from './noise.ts'
import { airfields, type Field } from './planetSites.ts'
import { planetSample } from './planetTerrain.ts'

type End = { field: Field; offset: number }
type Point = { x: number; z: number }
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)

function runway({ field, offset }: End) {
  return direction(frameAt(field.unit, field.trueHeading), offset, 0)
}

// Build in a fixed chart, with straight legs on both centerlines and a
// tangent cubic between them. The same track serves the return flight.
function connect(planet: Planet, from: End, to: End) {
  const frame = frameAt(runway(from))
  const a = { x: 0, z: 0 }, b = project(frame, runway(to))
  const length = distance(a, b)
  const jet = Math.min(from.field.halfLength, to.field.halfLength) >= 900
  const speed = jet ? 67 : 28
  const cruise = jet ? 152 : 59
  const course = Math.atan2(b.x, -b.z)
  const start = from.field.trueHeading
  const end = to.field.trueHeading - convergence(frame, b.x, b.z)
  const alignment = (heading: number) => Math.cos(heading - course)
  if (Math.min(Math.abs(alignment(start)), Math.abs(alignment(end))) < (jet ? 0.62 : 0.45)) return
  function along(p: Point, heading: number, d: number) {
    d *= Math.sign(alignment(heading))
    return { x: p.x + d * Math.sin(heading), z: p.z - d * Math.cos(heading) }
  }
  const straight = jet ? 3500 : 2400
  const p = along(a, start, straight), q = along(b, end, -straight)
  const handle = straight + length * 0.28
  const u = along(a, start, handle), v = along(b, end, -handle)
  const controls = [a, p]
  const steps = Math.ceil(length / 500)
  for (let i = 1; i < steps; i++) {
    const t = i / steps, s = 1 - t
    const axis = (k: keyof Point) => s ** 3 * p[k] + 3 * s * t * (s * u[k] + t * v[k]) + t ** 3 * q[k]
    controls.push({ x: axis('x'), z: axis('z') })
  }
  controls.push(q, b)
  let total = 0
  const track = controls.map((point, i) => {
    const prev = controls[i - 1] ?? point, next = controls[i + 1] ?? point
    total += distance(prev, point)
    const heading = Math.atan2(next.x - prev.x, prev.z - next.z)
    return { ...point, d: total, heading, time: 0, bank: 0 }
  })
  const ceiling = Math.max(from.field.y, to.field.y) + (jet ? 3450 : 1450)
  // Cross the threshold about 20 m up. Allow the wheels to settle
  // before braking at midfield. Check the lower of both flight profiles.
  function height(d: number, reverse?: boolean) {
    const outbound = reverse === false ? d : d - from.field.halfLength + 300
    const inbound = reverse === true ? total - d : total - d - to.field.halfLength + 300
    return Math.min(ceiling, from.field.y + Math.max(0, outbound) * 0.065,
      to.field.y + Math.max(0, inbound) * 0.065)
  }
  const atlas = { planet, frame }
  let duration = 0, lastSpeed = speed
  for (let i = 1; i < track.length; i++) {
    const prev = track[i - 1], here = track[i], next = track[i + 1]
    const near = Math.min(here.d, total - here.d)
    const velocity = mix(speed, cruise, smooth(straight, 4 * straight, near))
    duration += 2 * (here.d - prev.d) / (velocity + lastSpeed)
    here.time = duration
    lastSpeed = velocity
    if (!next) break
    const turn = next.heading - prev.heading
    const rate = Math.atan2(Math.sin(turn), Math.cos(turn)) / (next.d - prev.d)
    here.bank = Math.atan(rate * velocity ** 2 / 9.81)
    if (Math.abs(here.bank) > 0.65) return
    const { h, water } = planetSample(atlas, here.x, here.z, false)
    if (Math.max(h, water) + Math.min(250, near * 0.036) > height(here.d)) return
  }
  const roll = (e: End) => 2 * (jet ? e.field.halfLength - 65 : 240) / speed
  const first = roll(from), last = roll(to)
  const leg = first + duration + last
  const wait = jet ? 48 : 85
  // At hubs the parallel departure and inbound final are visible on arrival.
  const phase = from.offset ? first * 0.47 : from.field.parallel
    ? leg + wait + last + duration - 26 : (from.field.code % 1000) / 500 * (leg + wait)
  return { frame, from, to, jet, track, total, height, speed, first, last, leg, wait, phase }
}

export type Service = NonNullable<ReturnType<typeof connect>>
const networks = new WeakMap<Planet, Service[]>()

// One shuttle per runway. Pair the busiest fields first, preferring other
// large destinations for jets and short connections for light aircraft.
export function services(planet: Planet) {
  const cached = networks.get(planet)
  if (cached) return cached
  const lines: Service[] = []
  const ends = airfields(planet).filter(f => !f.military).flatMap(field => field.parallel
    ? [{ field, offset: field.parallel }, { field, offset: 0 }] : [{ field, offset: 0 }])
  const available = new Set(ends)
  for (const from of ends) {
    if (!available.delete(from)) continue
    const options = []
    const large = from.field.halfLength >= 900
    const [x, y, z] = from.field.unit
    for (const to of available) {
      const unit = to.field.unit
      const d2 = ((unit[0] - x) ** 2 + (unit[1] - y) ** 2 + (unit[2] - z) ** 2) * radiusM ** 2
      if (d2 < (large ? 24000 : 12000) ** 2 || d2 > (large ? 115000 : 48000) ** 2) continue
      options.push({ to, cost: d2 / to.field.halfLength ** 2 })
    }
    options.sort((a, b) => a.cost - b.cost)
    for (const { to } of options) {
      const line = connect(planet, from, to)
      if (!line) continue
      lines.push(line)
      available.delete(to)
      break
    }
  }
  networks.set(planet, lines)
  return lines
}

// Integrate constant acceleration on the rolls. Reverse after a turnaround
// off screen, using simulation seconds so pausing and chart changes agree.
export function aircraftAt(line: Service, time: number, frame: Atlas['frame']) {
  const { track, speed, first, last, leg, wait, total } = line
  const clock = (time + line.phase) % (2 * (leg + wait))
  const reverse = clock >= leg + wait
  const t = reverse ? 2 * leg + wait - clock : clock
  if (t < 0 || t > leg) return
  let lo = 0, hi = track.length - 1
  while (hi > lo + 1) {
    const i = (hi + lo) >> 1
    if (track[i].time < t - first) lo = i
    else hi = i
  }
  const a = track[lo], b = track[hi]
  const d = t < first ? speed * (t * t / first - first) / 2
    : t > leg - last ? total + speed * (last - (leg - t) ** 2 / last) / 2
    : mix(a.d, b.d, (t - first - a.time) / (b.time - a.time))
  const f = (d - a.d) / (b.d - a.d)
  const x = mix(a.x, b.x, f), z = mix(a.z, b.z, f)
  const unit = direction(line.frame, x, z)
  const point = project(frame, unit)
  const turn = b.heading - a.heading
  const heading = a.heading + clamp(f) * Math.atan2(Math.sin(turn), Math.cos(turn)) +
    convergence(line.frame, x, z) - convergence(frame, point.x, point.z) + (reverse ? Math.PI : 0)
  const y = line.height(d, reverse)
  const bank = mix(a.bank, b.bank, clamp(f)) * (reverse ? 1 : -1)
  const takeoff = reverse ? total - d : d
  const touchdown = total - takeoff - (reverse ? line.from : line.to).field.halfLength + 300
  const slope = (line.height(d + 75, reverse) - line.height(d - 75, reverse)) / 150
  const flare = smooth(-120, 0, touchdown) * (1 - smooth(0, 2600, touchdown))
  const rotate = smooth(-120, 0, takeoff) * (1 - smooth(0, 1300, takeoff))
  const pitch = slope * (reverse ? -1 : 1) + 0.08 * (rotate + flare)
  const gear = 1 - smooth(900, 1600, Math.min(takeoff, touchdown))
  return { ...point, y, heading, pitch, bank, gear }
}
