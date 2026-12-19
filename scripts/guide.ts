// This controller is only bundled for pnpm fps. Follow the benchmark's
// original river course in planet coordinates, even after a chart change.
import { gravity } from '../src/aerodynamics.ts'
import { civilisation } from '../src/civilisation.ts'
import type { Planet } from '../src/geology.ts'
import { course, direction, frameAt, transport } from '../src/chart.ts'
import type { Flight } from '../src/flight.ts'
import { valleyCourse } from '../src/planetSites.ts'
import { clamp, surface, type World } from '../src/terrain.ts'

// Start 30 km from the chart origin so a jet crosses the normal 32 km
// streaming threshold on final approach to the largest city.
export function cityApproach(planet: Planet) {
  const { x, y, z } = planet.grid
  const { cell } = civilisation(planet).towns.reduce((a, b) => a.population >= b.population ? a : b)
  const city = frameAt([x[cell], y[cell], z[cell]])
  return transport(city, direction(city, 0, 35200))
}

const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
let aircraft: Flight | undefined
let route: number[][]

export function guide(f: Flight, world: World) {
  if (f.status !== 'flying') return
  const { frame } = world.atlas!
  if (f !== aircraft) {
    aircraft = f
    route = document.body.dataset.route === 'city' ? [] : valleyCourse(world.atlas!).map(({ x, z }) => direction(frame, x, z))
  }
  const jet = f.kind !== 'cub'
  const ahead = jet ? clamp(f.speed * 5, 220, 4200) : clamp(f.speed * 4.7, 220, 530)
  const track = Math.atan2(f.track[0], -f.track[2])
  let turn = 0
  while (route.length) {
    const next = course(frame, f.x + f.originX, f.z + f.originZ, route[0])
    turn = angle(next.bearing - track)
    if (next.distance > ahead && Math.abs(turn) < 1.8) break
    route.shift()
    turn = 0
  }
  const bank = clamp(Math.atan((0.52 * f.speed * turn) / gravity), -0.84, 0.84)
  let target = jet ? 600 : 240
  for (let d = 0; d <= Math.min(8500, f.speed * 25); d += jet ? 150 : 45) {
    const floor = surface(world, f.x + d * Math.sin(f.heading), f.z - d * Math.cos(f.heading))
    target = Math.max(target, floor + ((jet ? 460 : 210) - 0.075 * Math.max(0, d - ahead)))
  }
  const path = clamp(Math.atan2(target - f.y, ahead), -0.25, 0.15)
  const extra = 1 / Math.max(0.5, Math.cos(f.bank)) - 1
  return {
    bank: clamp(angle(bank - f.bank) * 1.8 - f.rollRate * 0.32, -1, 1),
    pitch: clamp((path - f.path) * 2.4 + extra * 0.32 - f.pitchRate * 0.12, -1, 1),
  }
}
