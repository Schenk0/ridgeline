import { vec3, vec4, type mat4 } from 'gl-matrix'
import { gravity } from './aerodynamics.ts'
import type { Flight } from './flight.ts'
import { clamp } from './noise.ts'

// Spread the resultant forces across the model so that, viewed from
// directly behind, thrust and drag don't cover lift and weight.
const arrows = [
  ['lift', 'Lift', '#53e6ff', -0.29, 0],
  ['weight', 'Weight', '#ffcf52', 0, 0],
  ['thrust', 'Thrust', '#70ff93', 0, 0.1],
  ['drag', 'Drag', '#ff7469', 0.29, 0],
  ['side', 'Side', '#df9bff', 0, -0.34],
  ['support', 'Ground', '#ffffff', 0.1, -0.08],
  ['friction', 'Tires', '#ffad6e', -0.1, -0.08],
] as const

const anchor = vec3.create()
const point = vec4.create()
const direction = vec4.create()

export function drawForces(canvas: HTMLCanvasElement, f: Flight, vp: mat4) {
  const width = innerWidth,
    height = innerHeight
  const scale = Math.min(devicePixelRatio, 2)
  const w = Math.round(width * scale),
    h = Math.round(height * scale)
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.clearRect(0, 0, width, height)
  const compact = width < 680 || height < 500
  const size = Math.min(175, height * 0.17, width * 0.2)
  const labels: { x: number; y: number; color: string; text: string }[] = []
  ctx.font = 'bold ' + (compact ? 11 : 14) + 'px Arial'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#09131fe6'

  for (const [key, name, color, across, ahead] of arrows) {
    const load = f.loads[key]
    const force = vec3.length(load)
    if (force < 0.005 * gravity) continue
    const span = f.profile.span
    vec3.set(anchor, f.x, f.y, f.z)
    vec3.scaleAndAdd(anchor, anchor, f.right, across * span)
    vec3.scaleAndAdd(anchor, anchor, f.forward, ahead * span)
    if (key === 'support' || key === 'friction') vec3.scaleAndAdd(anchor, anchor, f.up, -f.profile.gear)
    vec4.set(point, anchor[0], anchor[1], anchor[2], 1)
    vec4.transformMat4(point, point, vp)
    if (point[3] <= 0) continue
    const u = point[0] / point[3],
      v = point[1] / point[3]
    const x = ((1 + u) * width) / 2,
      y = ((1 - v) * height) / 2

    // Project the tangent at the anchor, avoiding a reversed arrow if a
    // large force would put its world-space endpoint behind the camera.
    vec4.set(direction, load[0], load[1], load[2], 0)
    vec4.transformMat4(direction, direction, vp)
    const dx = (direction[0] - u * direction[3]) * width
    const dy = (v * direction[3] - direction[1]) * height
    const projected = Math.hypot(dx, dy)
    if (projected < 1e-5) continue
    const ax = dx / projected,
      ay = dy / projected
    // Leave room for the flight instruments below downward arrows during rollout.
    const bottom = height - (f.status === 'landed' ? (height < 500 ? 110 : 150) : 40)
    const room = ay > 0 ? Math.max(20, (bottom - y) / ay) : Infinity
    const length = Math.min(room, size * clamp(Math.sqrt(force / gravity), 0.23, 1.45))
    const tx = x + ax * length,
      ty = y + ay * length
    const head = compact ? 9 : 13
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(Math.atan2(dy, dx))
    ctx.beginPath()
    ctx.moveTo(0, -2)
    ctx.lineTo(length - head, -2)
    ctx.lineTo(length - head, -head / 2)
    ctx.lineTo(length, 0)
    ctx.lineTo(length - head, head / 2)
    ctx.lineTo(length - head, 2)
    ctx.lineTo(0, 2)
    ctx.closePath()
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.fillStyle = color
    ctx.fill()
    ctx.beginPath()
    ctx.arc(0, 0, 4, 0, 2 * Math.PI)
    ctx.stroke()
    ctx.fill()

    ctx.restore()
    const kN = (force * f.profile.mass) / 1000
    const text = name + ' ' + kN.toFixed(kN < 1 ? 2 : kN < 100 ? 1 : 0) + ' kN'
    const lx = clamp(tx + ax * 42, 58, width - 58)
    let ly = clamp(ty + ay * 16, 16, height - 16)
    while (labels.some((l) => Math.abs(l.x - lx) < 112 && Math.abs(l.y - ly) < 19))
      ly += ty > height / 2 ? -20 : 20
    labels.push({ x: lx, y: ly, text, color })
  }
  ctx.lineWidth = 4
  for (const { x, y, text, color } of labels) {
    ctx.strokeText(text, x, y)
    ctx.fillStyle = color
    ctx.fillText(text, x, y)
  }
}
