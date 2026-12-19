import { compassLabel } from './units.ts'
import type { Flight } from './flight.ts'
import { clamp, tau } from './terrain.ts'

const dial = document.querySelector<HTMLCanvasElement>('#attitude canvas')!.getContext('2d')!
const degree = Math.PI / 180
const gold = '#ffca44'
const ink = '#071525'
const wings = new Path2D('M-54 0H-23L-14 8M14 8L23 0H54M-8 0L0 -6L8 0')
const index = new Path2D('M-4 -84H4L0 -92Z')
const needle = new Path2D('M90 -5L102 0L90 5Z')
const pointer = new Path2D('M0 0L9 -4V4Z')

dial.scale(2, 2)
dial.translate(160, 96)
dial.textAlign = 'center'
dial.font = '600 11px Helvetica Neue, Arial'
dial.lineJoin = 'round'
const shade = dial.createRadialGradient(-8, -18, 0, -8, -18, 122)
shade.addColorStop(0, '#ffffff0d')
shade.addColorStop(0.62, '#07152500')
shade.addColorStop(1, '#0715255c')

const sweep = 47 * degree
const loadAngle = (g: number) => sweep * (4 - clamp(g, -2, 10)) / 6
const ramp = dial.createLinearGradient(0, 103, 0, -103)
for (const [g, color] of [
  [-2, '#ff5652'], [-1, gold], [0, '#63e6ab'], [3, '#63e6ab'],
  [5, gold], [7.5, '#ff5652'], [10, '#ff5652'],
] as const) {
  ramp.addColorStop((1 - Math.sin(loadAngle(g))) / 2, color)
}

function stroke(color: string | CanvasGradient, width: number) {
  dial.strokeStyle = color
  dial.lineWidth = width
  dial.stroke()
}

function horizon({ pitch, bank }: Flight, heading: number) {
  dial.save()
  dial.scale(0.86, 0.86)
  dial.beginPath()
  dial.arc(0, 0, 100, 0, tau)
  dial.clip()
  dial.save()
  dial.rotate(-bank)
  const sin = Math.sin(pitch), cos = Math.cos(pitch)
  dial.fillStyle = '#1978b3'
  dial.fillRect(-100, -100, 200, 200)
  // The visible equator is half an ellipse, curving down as the nose rises.
  dial.beginPath()
  dial.ellipse(0, 0, 100, 100 * Math.abs(sin), 0, 0, Math.PI, sin < 0)
  dial.lineTo(-100, 100)
  dial.lineTo(100, 100)
  dial.fillStyle = '#95583a'
  dial.fill()
  stroke('white', 1.6)

  // Project the sphere onto the dial, skipping the far side of each grid line.
  function gridLine(lon: number, lat: number, dx: number, dy: number, steps: number) {
    let visible = false
    for (let i = 0; i <= steps; i++, lon += dx, lat += dy) {
      const radius = 100 * Math.cos(lat)
      const up = 100 * Math.sin(lat), forward = radius * Math.cos(lon)
      if (forward * cos + up * sin < 0) {
        visible = false
        continue
      }
      const x = radius * Math.sin(lon), y = forward * sin - up * cos
      if (visible) dial.lineTo(x, y)
      else dial.moveTo(x, y)
      visible = true
    }
  }
  dial.beginPath()
  dial.fillStyle = 'white'
  for (let angle = 0; angle < 360; angle += 30) {
    const lon = angle * degree - heading
    gridLine(lon, -Math.PI / 2, 0, 5 * degree, 36)

    // Anchor each heading at its meridian and follow the curve of the horizon.
    const forward = Math.cos(lon), side = Math.sin(lon)
    if (forward * cos < 0.6) continue // Leave the outer fifth of the radius for the roll scale.
    dial.save()
    dial.translate(100 * side, 100 * forward * sin)
    dial.rotate(Math.atan2(-side * sin, forward))
    dial.fillRect(-0.6, 0, 1.2, 3)
    dial.fillText(compassLabel(angle), 0, 13)
    dial.restore()
  }
  for (let i = -75; i <= 75; i += 15)
    if (i) gridLine(-Math.PI, i * degree, 5 * degree, 0, 72)
  stroke('#ffffff4a', 0.7)

  dial.beginPath()
  for (let i = -60; i <= 60; i += 15) {
    const lat = i * degree
    if (!i || Math.cos(lat - pitch) < 0.47) continue
    gridLine(-15 * degree, lat, 5 * degree, 0, 6)
    if (Math.abs(i) > 45) continue
    const radius = 100 * Math.cos(lat)
    const y = radius * Math.cos(22 * degree) * sin - 100 * Math.sin(lat) * cos
    const offset = radius * Math.sin(22 * degree)
    if (Math.hypot(offset, y) < 82)
      for (const x of [-offset, offset]) dial.fillText(String(Math.abs(i)), x, y + 4)
  }
  stroke('white', 1.25)
  dial.fillStyle = shade
  dial.fillRect(-100, -100, 200, 200)
  dial.fillStyle = 'white'
  dial.fill(index)
  dial.restore()

  dial.fillStyle = 'white'
  for (let i = -60; i <= 60; i += 10) {
    dial.rotate(i * degree)
    dial.fillRect(-0.5, -97, 1, i % 30 ? 4 : 9)
    dial.rotate(-i * degree)
  }
  dial.strokeStyle = ink
  dial.lineWidth = 4
  dial.stroke(wings)
  dial.strokeStyle = gold
  dial.lineWidth = 2.4
  dial.stroke(wings)
  dial.beginPath()
  dial.arc(0, 0, 99.4, 0, tau)
  stroke('#ffffffaa', 1.2)
  dial.restore()
}

function scaleMarks(count: number, zero?: number) {
  for (let i = 0; i <= count; i++) {
    const angle = sweep * (2 * i / count - 1)
    dial.rotate(angle)
    dial.fillStyle = i % 2 ? '#ffffff99' : '#ffffffdc'
    dial.fillRect(109, -0.5, i === zero ? 9 : i % 2 ? 3 : 6, 1)
    dial.rotate(-angle)
  }
}

function gauges({ throttle, normalG }: Flight) {
  dial.save()
  dial.scale(-1, 1)
  dial.beginPath()
  dial.arc(0, 0, 103, -sweep, sweep)
  stroke('#ffffff8c', 1.25)
  if (throttle > 0) {
    dial.beginPath()
    dial.arc(0, 0, 103, sweep * (1 - 2 * throttle), sweep)
    stroke(gold, 4)
  }
  scaleMarks(8)
  dial.restore()

  dial.save()
  dial.beginPath()
  dial.arc(0, 0, 103, -sweep, sweep)
  stroke(ramp, 3)
  // One tick per G from +10 at the top to −2 at the bottom.
  scaleMarks(12, 10)
  dial.rotate(loadAngle(normalG))
  dial.fillStyle = 'white'
  dial.fill(needle)
  dial.strokeStyle = ink
  dial.lineWidth = 1.1
  dial.stroke(needle)
  dial.restore()
}

function tape(side: number, value: number, step: number) {
  dial.save()
  dial.scale(side, 1)
  dial.translate(137, 0)
  dial.fillStyle = 'white'
  dial.fill(pointer)
  const center = value * 4 / step
  for (let i = Math.max(0, Math.ceil(center - 8)); i <= center + 8; i++) {
    const y = (center - i) * 8.5
    if (Math.abs(y) < 6) continue
    dial.globalAlpha = 0.94 * (1 - (y / 68) ** 2)
    dial.fillRect(0, y - 0.55, i % 2 ? 5 : i % 4 ? 9 : 15, 1.1)
  }
  dial.restore()
}

export function drawAttitude(f: Flight, heading: number) {
  dial.clearRect(-160, -96, 320, 192)
  horizon(f, heading)
  gauges(f)
  tape(-1, f.speed * 3.6, 20)
  tape(1, f.y, f.y < 100 ? 10 : 100)
}
