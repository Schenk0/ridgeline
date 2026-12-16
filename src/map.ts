import { runwayPair, type Airport } from './airports.ts'
import { convergence, course, direction } from './chart.ts'
import { clamp, tau } from './noise.ts'
import { rockTypes, type Planet } from './geology.ts'
import { latitudeCooling } from './climate.ts'
import { names } from './landmarks.ts'
import type { Flight } from './flight.ts'

export function wheelZoom(e: WheelEvent, height: number) {
  const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1)
  return Math.exp(clamp(delta * (e.ctrlKey ? 0.009 : 0.0018), -0.8, 0.8))
}

const degrees = (radians: number) =>
  String(((Math.round((radians * 360) / tau) % 360) + 360) % 360).padStart(3, '0') + '°'
export type Waypoint = { x: number; z: number; airport?: Pick<Airport, 'name' | 'heading' | 'trueHeading' | 'parallel'>; secondary?: boolean; unit?: number[] }

export function navigation(
  f: Pick<Flight, 'x' | 'z' | 'originX' | 'originZ' | 'heading'>,
  target: Waypoint,
  frame?: number[],
) {
  const x = f.x + f.originX, z = f.z + f.originZ
  const east = target.x - x, south = target.z - z
  const { distance, bearing } = frame
    ? course(frame, x, z, target.unit ?? direction(frame, target.x, target.z))
    : { distance: Math.hypot(east, south), bearing: Math.atan2(east, -south) }
  const north = frame ? convergence(frame, x, z) : 0
  const delta = bearing - f.heading
  const range = distance < 1000 ? Math.round(distance) + ' m' : (distance / 1000).toFixed(2) + ' km'
  const a = target.airport
  const arrived = distance < 0.5
  return {
    turn: arrived ? undefined : (Math.atan2(Math.sin(delta), Math.cos(delta)) * 360) / tau,
    label: (a?.name ?? 'Waypoint') + ' · ' + (arrived ? '' : degrees(bearing + north) + ' · ') + range,
    runways:
      a && distance <= 10000
        ? 'RWY ' + runwayPair(a, target.secondary) + ' · ' + degrees(a.trueHeading ?? a.heading) + ' / ' + degrees((a.trueHeading ?? a.heading) + Math.PI)
        : '',
  }
}

// Read the generation grid, not the fine noise added to the visible surface.
export function regionInfo(p: Planet, i: number) {
  const metres = (n: number) => Math.round(n).toLocaleString('en-US') + ' m'
  const change = (n: number) => (n >= .5 ? '+' : '') + metres(n)
  const plate = 'Plate ' + (p.plate[i] + 1)
  const crust = p.crust[i] > .5 ? 'Continental' : 'Oceanic'
  const rock = rockTypes[p.bedrock[i]]
  const movement = p.uplift[i] - p.volcanism[i]
  const boundary = names[p.kind[i]]
  const history = [
    p.ancient[i] >= .5 && 'Older collision ' + change(p.ancient[i]),
    Math.abs(movement) >= .5 && boundary + ' ' + change(movement),
    Math.abs(p.volcanism[i]) >= .5 && 'Volcanic deposits ' + change(p.volcanism[i]),
  ].filter(Boolean).join(' · ') || 'Little tectonic change'
  const erosion = [
    p.glacial[i] >= .5 && 'Ice ' + change(-p.glacial[i]),
    p.weathering[i] >= .5 && 'Weathering ' + change(-p.weathering[i]),
    p.erosion[i] >= .5 && 'River incision ' + change(-p.erosion[i]),
    p.deposition[i] >= .5 && 'Deposits ' + change(p.deposition[i]),
  ].filter(Boolean).join(' · ') || 'Less than 1 m of change from each erosion process'
  const water = p.ocean[i] ? 'Ocean' : p.lakeDepth[i] > 0 ? 'Lake depth ' + metres(p.lakeDepth[i]) : ''
  const drainage = p.ocean[i] ? 'Ocean outlet' :
    'Catchment ' + Math.round(p.flow[i]).toLocaleString('en-US') + ' km²'
  const next = p.receiver[i]
  const drop = next < 0 ? 0 : p.height[i] - Math.max(0, p.height[next] + p.lakeDepth[next])
  const flow = p.ocean[i] ? '' : p.lakeDepth[i] ? 'Water fills this basin to its spill point.'
    : next < 0 ? 'No downstream outlet.'
    : drainage + ' · ' + metres(Math.max(0, drop)) + ' fall to the next cell. Steeper slopes and more upstream runoff cut deeper channels.'
  const moisture = 'Rain index ' + p.precipitation[i].toFixed(2) + ' · Moisture ' + p.moisture[i].toFixed(2)
  const warm = p.height[i] + latitudeCooling(p.grid.y[i]) < 2400
  const climate = warm && p.moisture[i] < .18
    ? 'Heat raises water demand. Below 0.18 moisture, dunes can form on warm, gentle slopes.'
    : 'Seasonal winds lose moisture as they lift over ridges. Heat and dry seasons reduce the water available to plants.'
  const height = 'Bed elevation ' + metres(p.height[i])
  return {
    readings: [water || rock, height, plate + ' · ' + boundary, crust + ' crust',
      'Net uplift ' + change(p.uplift[i]), drainage, rock, erosion,
      'Local relief ' + metres(p.relief[i]), history, water || moisture],
    explanation: [
      plate + ' · ' + crust + ' crust · ' + rock,
      'Initial platform ' + metres(p.base[i] - p.ancient[i]) + ' · ' + history,
      erosion + ' · ' + height,
      flow,
      water || moisture + '. ' + climate,
    ].filter(Boolean).join('\n'),
  }
}
