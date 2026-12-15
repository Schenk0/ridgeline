import type { MapCamera } from './map.ts'
import { mat4, type vec3 } from 'gl-matrix'
import { radiusM } from './chart.ts'
import { clamp, surface, wrap, type World } from './terrain.ts'

const radians = Math.PI / 180
export const surveyFov = 50 * radians

// Project a curved sightline back to the same horizontal chart distance.
// The focus and the terrain under the pointer must lie on the same ray.
function drop(eye: number, height: number, range: number) {
  const angle = range / radiusM
  const radius = radiusM + height
  const sag = 2 * radius * Math.sin(angle / 2) ** 2
  const scale = angle ? (radius * Math.sin(angle)) / range : radius / radiusM
  return (eye - height + sag) / scale
}

// Keep the focus in absolute world coordinates. Only the renderer uses
// the wrapped coordinates of the rolling heightfield.
export class SurveyCamera {
  x: number
  z: number
  yaw = 0
  tilt = 37
  distance = 4000
  originX = 0
  originZ = 0
  elevation = 0
  private eyeHeight = 0
  private rise = this.distance * Math.sin(this.tilt * radians)
  private reach = this.distance * Math.cos(this.tilt * radians)

  constructor(x: number, z: number) {
    this.x = x
    this.z = z
  }

  update(world: World, eye: vec3, view: mat4) {
    const x = wrap(this.x),
      z = wrap(this.z)
    this.originX = this.x - x
    this.originZ = this.z - z
    const y = (this.elevation = surface(world, x, z))
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw)
    this.reach = this.distance * Math.cos(this.tilt * radians)
    eye[0] = x - s * this.reach
    eye[2] = z + c * this.reach
    eye[1] = Math.max(
      y + this.distance * Math.sin(this.tilt * radians),
      surface(world, eye[0], eye[2]) + Math.min(8, 1.65 + this.distance * 0.036),
    )
    this.eyeHeight = eye[1]
    this.rise = world.atlas ? drop(eye[1], y, this.reach) : eye[1] - y
    // A horizontal up vector also defines north at exactly 90 degrees.
    mat4.lookAt(view, eye, [x, eye[1] - this.rise, z], [s, 0, -c])
  }

  get metresPerHeight() {
    return 2 * Math.hypot(this.reach, this.rise) * Math.tan(surveyFov / 2)
  }

  // Intersect a screen ray with the horizontal plane through the focus.
  // Distances on screen are expressed as fractions of the viewport height.
  offset(x: number, y: number) {
    const d = Math.hypot(this.reach, this.rise)
    const v = y * this.metresPerHeight
    const perspective = this.rise / Math.max(this.rise * 0.3, this.rise + (v * this.reach) / d)
    const across = x * this.metresPerHeight * perspective
    const back = ((v * d) / this.rise) * perspective
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw)
    return { x: c * across - s * back, z: s * across + c * back }
  }

  // Find the visible hillside instead of aiming through it at the
  // valley floor. Only sample rays on wheel, pinch and double click.
  private surfaceOffset(world: World, x: number, y: number) {
    const offset = this.offset(x, y)
    const startX = -Math.sin(this.yaw) * this.reach
    const startZ = Math.cos(this.yaw) * this.reach
    const dx = offset.x - startX,
      dz = offset.z - startZ
    const distance = Math.hypot(dx, dz)
    const above = (t: number) => {
      const h = surface(world, wrap(this.x + startX + t * dx), wrap(this.z + startZ + t * dz))
      const rise = world.atlas ? drop(this.eyeHeight, h, t * distance) : this.eyeHeight - h
      return rise - this.rise * t
    }
    let t = 0
    for (let i = 1; i <= 60; i++) {
      const end = i / 40
      if (above(end) > 0) {
        t = end
        continue
      }
      let high = end
      for (let j = 0; j < 8; j++) {
        const mid = (t + high) / 2
        if (above(mid) > 0) t = mid
        else high = mid
      }
      return { x: startX + t * dx, z: startZ + t * dz }
    }
    return offset
  }

  zoom(factor: number, x = 0, y = 0, world?: World) {
    const next = clamp(this.distance * factor, 2.5, 10000)
    const offset = world ? this.surfaceOffset(world, x, y) : this.offset(x, y)
    this.x += offset.x * (1 - next / this.distance)
    this.z += offset.z * (1 - next / this.distance)
    this.distance = next
  }
}

export function wheelZoom(e: WheelEvent, height: number) {
  const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1)
  return Math.exp(clamp(delta * (e.ctrlKey ? 0.009 : 0.0018), -0.8, 0.8))
}

export function surveyGestures(
  scene: HTMLElement,
  current: () => SurveyCamera | MapCamera | undefined,
  world: () => World,
) {
  const pointers = new Map<number, PointerEvent>()
  function point(x: number, y: number) {
    const rect = scene.getBoundingClientRect()
    return [(x - rect.left - rect.width / 2) / rect.height, (y - rect.top) / rect.height - 0.5] as const
  }
  scene.addEventListener('contextmenu', (e) => {
    if (current()) e.preventDefault()
  })
  scene.addEventListener(
    'wheel',
    (e) => {
      const camera = current()
      if (!camera) return
      e.preventDefault()
      camera.zoom(wheelZoom(e, scene.clientHeight), ...point(e.clientX, e.clientY), world())
    },
    { passive: false },
  )
  scene.addEventListener('dblclick', (e) =>
    current()?.zoom(0.5, ...point(e.clientX, e.clientY), world()),
  )
  scene.addEventListener('pointerdown', (e) => {
    if (!current() || e.target instanceof HTMLButtonElement) return
    scene.focus({ preventScroll: true })
    scene.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, e)
  })
  scene.addEventListener('lostpointercapture', (e) => pointers.delete(e.pointerId))
  scene.addEventListener('pointermove', (e) => {
    const camera = current(),
      prev = pointers.get(e.pointerId)
    if (!camera || !prev) return
    pointers.set(e.pointerId, e)
    const dx = e.clientX - prev.clientX,
      dy = e.clientY - prev.clientY
    if (camera instanceof SurveyCamera && pointers.size === 1 && ((e.buttons & 2) !== 0 || e.shiftKey)) {
      camera.yaw -= dx * 0.006
      camera.tilt = clamp(camera.tilt + dy * 0.21, 5, 90)
      return
    }
    const other = Array.from(pointers.values()).find((p) => p.pointerId !== e.pointerId)
    const start = camera.offset(...point(prev.clientX, prev.clientY))
    const end = camera.offset(...point(e.clientX, e.clientY))
    camera.x += (start.x - end.x) / pointers.size
    camera.z += (start.z - end.z) / pointers.size
    if (other) {
      const span = (p: PointerEvent) =>
        Math.max(8, Math.hypot(other.clientX - p.clientX, other.clientY - p.clientY))
      camera.zoom(
        span(prev) / span(e),
        ...point((e.clientX + other.clientX) / 2, (e.clientY + other.clientY) / 2),
        world(),
      )
    }
  })
}
