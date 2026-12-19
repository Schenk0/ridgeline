import { N, cell, tau, full, frozenWater, type Region, type World } from './terrain.ts'
import { drawAttitude } from './attitude.ts'
import { aboveGround, compassLabel, speedKmh, signedTenths, wholeMetres } from './units.ts'
import type { Flight } from './flight.ts'

export function readout(id: string, value: string) {
  const element = document.getElementById(id)!
  if (element.textContent !== value) element.textContent = value
}

const tape = document.querySelector<HTMLCanvasElement>('#tape')!.getContext('2d')!
const map = document.querySelector<HTMLCanvasElement>('#map')!.getContext('2d')!
const chart = document.createElement('canvas')
chart.width = chart.height = N
const ctx = chart.getContext('2d')!
let pattern: CanvasPattern
const img = ctx.createImageData(N, N)
export function paintContours(
  world: World,
  img: ImageData,
  { x: x0, z: z0, width, height }: Region = full,
) {
  const { h, climate, water: level } = world
  for (let z = z0; z < z0 + height; z++)
    for (let x = x0; x < x0 + width; x++) {
      const i = x + N * z
      const band = Math.floor(h[i] / 175)
      const line =
        band !== Math.floor(h[i % N ? i - 1 : i + N - 1] / 175) ||
        band !== Math.floor(h[(i - N + h.length) % h.length] / 175)
      const tone = band * 3 + (line ? 61 : 0)
      const dry = climate[4 * i + 2] / 255,
        wet = climate[4 * i + 1] / 255
      const water = h[i] <= level[i]
      const ice = water ? frozenWater(world, x * cell, z * cell, level[i]) : world.hydrology[4 * i + 2] >= 20
      img.data[4 * i] = ice ? 158 : water ? 64 : 40 + tone + dry * 99 - wet * 23
      img.data[4 * i + 1] = ice ? 211 : water ? 160 : 39 + tone + dry * 48 + wet * 25
      img.data[4 * i + 2] = ice ? 235 : water ? 180 : 29 + tone + wet * 17
      img.data[4 * i + 3] = 255
    }
}

export function contours(world: World, area: Region = full) {
  paintContours(world, img, area)
  showContours(img, area)
}

export function showContours(image: ImageData, area: Region = full) {
  ctx.putImageData(image, 0, 0, area.x, area.z, area.width, area.height)
  pattern = map.createPattern(chart, 'repeat')!
}

const marker = new Path2D(
  'M160 130L165 151L185 163V169L164 164L163 178L170 183V187L160 185L150 187V183L157 178L156 164L135 169V163L155 151Z',
)
const mask = tape.createLinearGradient(0, 0, 680, 0)
mask.addColorStop(0, 'transparent')
mask.addColorStop(0.21, 'white')
mask.addColorStop(0.79, 'white')
mask.addColorStop(1, 'transparent')
const diamond = new Path2D('M0 -12L10 0L0 12L-10 0Z')
const arrow = new Path2D('M-9 -13L10 0L-9 13L-4 0Z')

const throttle = document.querySelector<HTMLInputElement>('#throttle')!
const gear = document.getElementById('gear')!
const load = document.getElementById('g-load')!

function trend(rate: number) {
  return Math.abs(rate) < 0.05 ? '' : rate > 0 ? '↗' : '↘'
}

function gearState(f: Flight) {
  if (f.kind === 'cub') return 'Fixed'
  if (f.gearExtension === 1) return 'Down'
  if (f.gearExtension === 0) return 'Up'
  return f.gearDown ? 'Lowering' : 'Raising'
}

export function orientation(f: Flight, turn?: number) {
  readout('speed', String(speedKmh(f.speed)))
  readout('alt', wholeMetres.format(f.y))
  readout('agl', aboveGround(f.agl))
  readout('speed-rate', signedTenths.format(f.speedRate) + ' m/s² ' + trend(f.speedRate))
  readout('height-rate', trend(f.climb) + ' ' + signedTenths.format(f.climb) + ' m/s')
  const g = f.normalG
  readout('g-load', signedTenths.format(g) + ' G')
  load.classList.toggle('high', g >= 7.5 || g <= -2)
  load.classList.toggle('caution', g >= 5 || g <= -1)
  const power = Math.round(f.throttle * 100)
  if (throttle.valueAsNumber !== power) throttle.valueAsNumber = power
  readout('power', 'THR ' + power + '%')
  const state = gearState(f)
  const locked = f.status !== 'flying' || f.kind === 'cub'
  if (gear.dataset.state !== state || gear.hasAttribute('disabled') !== locked) {
    gear.toggleAttribute('disabled', locked)
    gear.dataset.state = state
    gear.setAttribute('aria-pressed', String(f.gearDown))
    gear.title = 'Landing gear ' + state.toLowerCase() + (locked ? '' : ' (G)')
    gear.setAttribute('aria-label', gear.title)
  }
  const heading = f.trueHeading
  drawAttitude(f, heading)
  compass(heading, turn)
}

function compass(heading: number, turn?: number) {
  const deg = ((((heading / tau) * 360) % 360) + 360) % 360
  tape.clearRect(0, 0, 680, 120)
  tape.fillStyle = mask
  tape.font = '600 23px Helvetica Neue, Arial'
  tape.textAlign = 'center'
  for (let i = Math.floor(deg / 5) * 5 - 40; i < deg + 40; i += 5) {
    const x = 340 + 9 * (i - deg)
    const major = i % 15 === 0
    tape.fillRect(x - 1, 39, 2, major ? 16 : 9)
    if (major) {
      const angle = (i + 360) % 360
      tape.fillText(compassLabel(angle), x, 29)
    }
  }
  if (turn !== undefined) {
    const offset = turn * 9
    const offScale = Math.abs(offset) > 320
    const symbol = offScale ? arrow : diamond
    tape.save()
    tape.translate(340 + (offScale ? Math.sign(turn) * 320 : offset), 46)
    if (turn < 0) tape.scale(-1, 1)
    tape.strokeStyle = '#102732'
    tape.lineWidth = 4
    tape.stroke(symbol)
    tape.fillStyle = '#5ff5ff'
    tape.fill(symbol)
    tape.restore()
  }
  tape.fillStyle = '#ffca44'
  tape.beginPath()
  tape.moveTo(340, 57)
  tape.lineTo(332, 71)
  tape.lineTo(348, 71)
  tape.fill()
  tape.fillStyle = 'white'
  tape.font = 'bold 28px Helvetica Neue, Arial'
  tape.fillText(String(Math.round(deg) % 360).padStart(3, '0') + '°', 340, 105)
}

export function instruments(f: Flight, world: World, turn?: number) {
  orientation(f, turn)
  map.clearRect(0, 0, 320, 320)
  map.save()
  map.translate(160, 160)
  map.beginPath()
  map.arc(0, 0, 156, 0, tau)
  map.clip()
  map.globalAlpha = 0.87
  map.rotate(-f.heading)
  const zoom = 1 / Math.max(1, Math.min(2.45, f.speed / 130))
  pattern.setTransform(new DOMMatrix().scale(zoom).translate(-f.x / cell, -f.z / cell))
  map.fillStyle = pattern
  map.fillRect(-160, -160, 320, 320)
  const x = f.x + f.originX,
    z = f.z + f.originZ
  const scale = zoom / cell
  for (const a of world.airports.nearby(x, z, 156 / scale + 1300)) {
    const length = a.halfLength * scale
    map.save()
    map.translate((a.x - x) * scale, (a.z - z) * scale)
    map.rotate(a.heading)
    for (const x of a.parallel ? [0, a.parallel * scale] : [0]) {
      map.fillStyle = '#08171b'
      map.fillRect(x - 6, -length - 2, 12, 2 * length + 4)
      map.fillStyle = '#fffbec'
      map.fillRect(x - 4, -length, 8, 2 * length)
      map.fillStyle = '#283638'
      map.fillRect(x - 2, -length + 2, 4, 2 * length - 4)
    }
    map.restore()
  }
  map.globalAlpha = 1
  map.rotate(-f.northOffset)
  map.translate(0, -129)
  map.rotate(f.trueHeading)
  map.fillStyle = 'white'
  map.textAlign = 'center'
  map.font = 'bold 23px Helvetica Neue, Arial'
  map.fillText('N', 0, 8)
  map.restore()
  map.lineWidth = 3
  map.strokeStyle = '#ffffffaa'
  map.stroke()
  map.fillStyle = '#ffce47'
  map.strokeStyle = '#14232b'
  map.stroke(marker)
  map.fill(marker)
}
