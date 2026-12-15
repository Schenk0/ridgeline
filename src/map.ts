import { fieldMargin, localPoint, runwayPair, sectorSize, type Airport } from './airports.ts'
import { convergence, coordinates, course, direction } from './chart.ts'
import { Overview } from './overview.ts'
import {
  biome,
  cell,
  clamp,
  pageIndex,
  size,
  surface,
  survey,
  tau,
  tile,
  type Page,
  type World,
} from './terrain.ts'
import type { Flight } from './flight.ts'
import { aboveGround } from './units.ts'

// The detailed chart fits the flight cache. The overview samples the
// same world directly, within the 16-sector airport cache on each axis.
const side = cell * tile
const detailed = size - side * 2
const widest = 100000
const closest = 1500

export class MapCamera {
  x: number
  z: number
  span = 16000
  airport?: Airport
  width = 1
  height = 1
  readonly overview = new Overview()

  get wide() {
    return this.span > detailed
  }

  constructor(x: number, z: number) {
    this.x = x
    this.z = z
  }

  get metresPerPixel() {
    return this.span / Math.max(this.width, this.height)
  }

  // The queue is renewed at half-page crossings. Include every tile
  // that can enter the view before then, plus the interpolation border.
  needs(page: Page) {
    const visible = (index: number, center: number, pixels: number) =>
      Math.abs(index + 0.5 - Math.round(center / side)) * side <=
      (pixels * this.metresPerPixel) / 2 + side + cell
    return visible(page.x, this.x, this.width) && visible(page.z, this.z, this.height)
  }

  // Pointer coordinates are fractions of the viewport height, as in God view.
  offset(x: number, y: number) {
    const metres = this.height * this.metresPerPixel
    return { x: x * metres, z: y * metres }
  }

  zoom(factor: number, x = 0, y = 0) {
    const next = clamp(this.span * factor, closest, widest)
    const anchor = this.offset(x, y)
    this.x += anchor.x * (1 - next / this.span)
    this.z += anchor.z * (1 - next / this.span)
    this.span = next
  }

  center(f: Flight) {
    this.x = f.x + f.originX
    this.z = f.z + f.originZ
  }

  focusAirport(site: Airport) {
    this.x = site.x
    this.z = site.z
    const aspect = Math.max(this.width, this.height) / Math.min(this.width, this.height)
    this.span = clamp(4 * site.halfLength * aspect, 3200, detailed)
  }

  targets(site: Airport) {
    const { across, aft } = localPoint(site, this.x, this.z)
    return fieldMargin(site, across, aft) < 0 || Math.hypot(across, aft) < 18 * this.metresPerPixel
  }

  destination(w: World): Waypoint {
    // A pan can move the cursor ahead of the last frame of streamed labels.
    let airport = this.airport
    if (!airport || !this.targets(airport)) airport = w.airports.at(this.x, this.z)
    return airport && this.targets(airport)
      ? { x: airport.x, z: airport.z, airport }
      : { x: this.x, z: this.z }
  }

  key(code: string, f: Flight) {
    const step = (this.metresPerPixel * Math.min(this.width, this.height)) / 8
    switch (code) {
      case 'ArrowUp':
        this.z -= step
        break
      case 'ArrowDown':
        this.z += step
        break
      case 'ArrowLeft':
        this.x -= step
        break
      case 'ArrowRight':
        this.x += step
        break
      case 'Home':
        this.center(f)
        break
      case 'Equal':
      case 'NumpadAdd':
        this.zoom(0.65)
        break
      case 'Minus':
      case 'NumpadSubtract':
        this.zoom(1 / 0.65)
        break
      default:
        return false
    }
    return true
  }
}

export function distanceScale(element: HTMLElement, metresPerPixel: number, width: number) {
  const target = Math.min(132, width * 0.29) * metresPerPixel
  const power = 10 ** Math.floor(Math.log10(target))
  const length = power * (target >= power * 5 ? 5 : target >= power * 2 ? 2 : 1)
  element.style.width = length / metresPerPixel + 'px'
  element.textContent =
    length >= 1000
      ? length / 1000 + ' km'
      : length < 1
        ? Math.round(length * 100) + ' cm'
        : length + ' m'
}

const degrees = (radians: number) =>
  String(((Math.round((radians * 360) / tau) % 360) + 360) % 360).padStart(3, '0') + '°'
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const el = (id: string) => document.getElementById(id)!

export type Waypoint = { x: number; z: number; airport?: Airport; unit?: number[] }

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
        ? 'RWY ' + runwayPair(a) + ' · ' + degrees(a.trueHeading ?? a.heading) + ' / ' + degrees((a.trueHeading ?? a.heading) + Math.PI)
        : '',
  }
}

// Keep airport identifiers upright as the runway follows the heading on the chart.
function airportLabels(view: MapCamera, w: World) {
  const { x, z, width, height, metresPerPixel } = view
  const labels = el('map-airports')
  labels.classList.toggle('compact', view.wide && sectorSize / metresPerPixel < 130)
  view.airport = undefined
  let count = 0
  for (const site of w.airports.nearby(x, z, view.span / 2)) {
    if (view.targets(site)) view.airport = site
    const px = width / 2 + (site.x - x) / metresPerPixel
    const py = height / 2 + (site.z - z) / metresPerPixel
    if (px < 0 || px > width || py < 0 || py > height) continue
    const old = labels.children[count]
    const label =
      old instanceof HTMLButtonElement ? old : labels.appendChild(document.createElement('button'))
    if (label.textContent !== site.name) label.textContent = site.name
    if (view.wide) {
      label.style.setProperty('--heading', site.heading + 'rad')
      label.style.setProperty('--runway', Math.max(12, (2 * site.halfLength) / metresPerPixel) + 'px')
    }
    label.title =
      'Airport ' +
      site.name +
      ' · ' +
      runwayPair(site) +
      ' · ' +
      number.format(site.halfLength * 2) +
      ' m'
    label.onclick = () => view.focusAirport(site)
    label.style.left = px + 'px'
    label.style.top = py + 'px'
    label.className = Math.abs(site.sin) > 0.72 ? 'above' : px < width - 135 ? 'right' : 'left'
    count++
  }
  while (labels.childElementCount > count) labels.lastElementChild!.remove()
}

export function mapReadings(view: MapCamera, w: World, f: Flight, waypoint?: Waypoint) {
  airportLabels(view, w)
  const { x, z, metresPerPixel, span } = view
  const dx = x - (f.x + f.originX),
    dz = z - (f.z + f.originZ)
  const distance = Math.hypot(dx, dz)
  const here = distance < 24 * metresPerPixel
  const marker = el('map-course')
  marker.style.transform = `translate(${-dx / metresPerPixel}px, ${-dz / metresPerPixel}px) rotate(${f.heading}rad)`
  const target = view.airport ?? view
  const selected = waypoint?.x === target.x && waypoint.z === target.z
  const pin = el('map-waypoint')
  pin.hidden = !waypoint
  if (waypoint) {
    pin.style.left = view.width / 2 + (waypoint.x - x) / metresPerPixel + 'px'
    pin.style.top = view.height / 2 + (waypoint.z - z) / metresPerPixel + 'px'
  }
  el('clear-waypoint').hidden = !waypoint
  el('set-waypoint').toggleAttribute('disabled', selected)
  el('set-waypoint').textContent = selected ? 'Waypoint set' : 'Set waypoint'
  el('map-target').hidden = selected || !!view.airport || distance === 0
  el('map-flight').textContent =
    f.profile.name + ' · ' + degrees(f.trueHeading) + '\n' +
    number.format(f.y) + ' m MSL · ' + aboveGround(f.agl) + ' m AGL'
  const frame = w.atlas?.frame
  el('map-north').style.transform = 'rotate(' + (frame ? -convergence(frame, x, z) : 0) + 'rad)'
  const px = Math.floor(x / side),
    pz = Math.floor(z / side)
  const page = w.slots[pageIndex(px, pz)]
  const a = view.airport
  el('map-approach').hidden = !a
  const position = el('map-position')
  const bearing = (east: number, south: number) => {
    const sx = f.x + f.originX, sz = f.z + f.originZ
    const route = frame
      ? course(frame, sx, sz, direction(frame, sx + east, sz + south))
      : { distance: Math.hypot(east, south), bearing: Math.atan2(east, -south) }
    return (route.distance / 1000).toFixed(2) + ' km from aircraft · ' + degrees(route.bearing + f.northOffset)
  }
  if (a) {
    el('map-place').textContent = a.name + ' · RWY ' + runwayPair(a)
    const start = degrees(a.trueHeading ?? a.heading),
      end = degrees((a.trueHeading ?? a.heading) + Math.PI)
    position.textContent =
      number.format(a.halfLength * 2) + ' m · ' + start + ' / ' + end + ' · Elev. ' + a.y + ' m'
    if (!here) position.textContent += '\n' + bearing(a.x - (f.x + f.originX), a.z - (f.z + f.originZ))
  } else {
    const place = el('map-place')
    if (page?.x === px && page.z === pz) {
      place.textContent = biome(w, x, z) + ' · ' + number.format(surface(w, x, z)) + ' m'
    } else if (view.wide) {
      const { h, water } = survey(w, x, z)
      place.textContent = 'Elevation ≈ ' + number.format(Math.max(h, water)) + ' m'
    } else place.textContent = ''
    position.textContent = here
      ? frame ? coordinates(direction(frame, x, z)) : 'X ' + number.format(x) + ' m · Z ' + number.format(z) + ' m'
      : bearing(dx, dz)
  }
  distanceScale(el('map-scale'), metresPerPixel, view.width)
  el('map-in').toggleAttribute('disabled', span === closest)
  el('map-out').toggleAttribute('disabled', span === widest)
}
