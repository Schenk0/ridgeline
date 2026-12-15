import { coordinates, course, frameAt, radiusM } from './chart.ts'
import type { Planet } from './geology.ts'
import { globe, moistureKey, orientation, originsKey, unproject } from './globe.ts'
import { landmarks, names } from './landmarks.ts'
import { clamp } from './noise.ts'
import { detailOpacity } from './planetCamera.ts'
import { airfields } from './planetSites.ts'
import { mainTributaries } from './riverSurface.ts'
import { cellAt } from './sphere.ts'

const el = (id: string) => document.getElementById(id)!
type Action = 'takeoff' | 'fly' | 'inspect' | 'waypoint'
type View = {
  planet: Planet
  center: number[]
  aircraft: number[]
  minRunway: number
  nearest: (point: number[]) => number[]
  heading: number
  destination?: number[]
}

// The planner shares the explorer's displaced sphere and the game's live seed.
// Only the local terrain renderer owns flight-scale detail and collision.
export function planner(choose: (action: Action, point: number[]) => void, resume: () => void) {
  const panel = document.querySelector<HTMLDialogElement>('#orbit')!
  const layer = document.querySelector<HTMLSelectElement>('#geography')!
  const places = document.querySelector<HTMLSelectElement>('#destinations')!
  const canvas = document.querySelector<HTMLCanvasElement>('#earth')!
  const marks = document.querySelector<HTMLCanvasElement>('#earth-pins')!
  const ctx = marks.getContext('2d')!
  const legend = el('orbit-legend')
  const climate = document.createElement('div')
  let renderer: ReturnType<typeof globe>
  let view: View
  let lon = 0, lat = 0, zoom = 1, scale = 1, ratio = 1
  let displacement = 1 / radiusM
  let focus: number[]
  let runway: number[] | undefined
  let scheduled = false

  function center(p: number[]) {
    lon = Math.atan2(p[0], p[2])
    lat = Math.atan2(p[1], Math.hypot(p[0], p[2]))
    draw()
  }

  function draw() {
    if (!panel.open) return
    const width = canvas.clientWidth, height = canvas.clientHeight
    ratio = Math.min(2, devicePixelRatio)
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = marks.width = Math.round(width * ratio)
      canvas.height = marks.height = Math.round(height * ratio)
    }
    const frame = orientation(lon, lat)
    const { planet, aircraft, heading, destination } = view
    focus = frame.slice(6)
    scale = Math.min(width, height) * 0.435 * zoom
    // At regional scale use the explorer's overhead terrain, so planning
    // a flight shows the shore and inlets between the global grid points.
    const span = Math.max(width, height) * radiusM / scale
    const opacity = detailOpacity(span, layer.selectedIndex)
    displacement = (1 - opacity) / radiusM
    renderer.draw({ frame, scale: scale * ratio, layer: layer.selectedIndex, displacement,
      moving: pointers.size > 0, grid: false, faults: false, stage: 0 },
      opacity ? { span, tilt: 0, bearing: 0, opacity } : undefined)
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.translate(width / 2, height / 2)
    function pin(p: number[], heightM: number) {
      const component = (i: number) => frame[i] * p[0] + frame[i + 1] * p[1] + frame[i + 2] * p[2]
      if (component(6) < 0.03) return
      const r = scale * (1 + heightM * displacement)
      return { x: component(0) * r, y: -component(3) * r }
    }
    const elevation = (p: number[]) => {
      const i = cellAt(planet.grid.size, p[0], p[1], p[2])
      return Math.max(0, planet.height[i] + planet.lakeDepth[i])
    }
    ctx.lineWidth = 1.5
    ctx.strokeStyle = '#0a151d'
    ctx.fillStyle = '#fff'
    ctx.font = '600 12px system-ui'
    let airport = ''
    runway = undefined
    for (const field of airfields(planet)) {
      const pos = pin(field.unit, field.y)
      if (!pos || Math.abs(pos.x) > width / 2 || Math.abs(pos.y) > height / 2) continue
      const near = Math.hypot(pos.x, pos.y) < Math.min(7, scale * 400 / radiusM)
      if (near) {
        airport = field.name + ' · '
        if (2 * field.halfLength >= view.minRunway) runway = field.unit
      }
      if (zoom < 3 && !near) continue
      ctx.beginPath()
      ctx.arc(pos.x, pos.y, 3, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      if (zoom >= 10 || near) {
        ctx.strokeText(field.name, pos.x + 7, pos.y + 4)
        ctx.fillText(field.name, pos.x + 7, pos.y + 4)
      }
    }
    if (destination) {
      const mark = pin(destination, elevation(destination))
      if (mark) {
        ctx.save()
        ctx.translate(mark.x, mark.y)
        ctx.rotate(Math.PI / 4)
        ctx.fillStyle = '#5ff5ff'
        ctx.fillRect(-6, -6, 12, 12)
        ctx.strokeRect(-6, -6, 12, 12)
        ctx.restore()
      }
    }
    const plane = pin(aircraft, elevation(aircraft))
    if (plane) {
      const forward = frameAt(aircraft, heading).slice(3, 6)
      const component = (i: number) => frame[i] * forward[0] + frame[i + 1] * forward[1] + frame[i + 2] * forward[2]
      ctx.save()
      ctx.translate(plane.x, plane.y)
      ctx.rotate(Math.atan2(component(0), component(3)))
      ctx.fillStyle = '#ffce47'
      const icon = new Path2D('M0 -15L3 -5L12 1V4L3 2L2 8L6 11V13L0 12L-6 13V11L-2 8L-3 2L-12 4V1L-3 -5Z')
      ctx.fill(icon)
      ctx.stroke(icon)
      ctx.restore()
    }
    ctx.beginPath()
    ctx.arc(0, 0, 17, 0, Math.PI * 2)
    for (let i = 0; i < 4; i++) {
      ctx.moveTo(12, 0)
      ctx.lineTo(22, 0)
      ctx.rotate(Math.PI / 2)
    }
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.strokeStyle = 'white'
    ctx.lineWidth = 1.4
    ctx.stroke()
    const { distance, bearing } = course(frameAt(aircraft), 0, 0, focus)
    const degrees = (Math.round(bearing * 180 / Math.PI) + 360) % 360
    el('orbit-fly').textContent = runway ? 'Take off' : 'Fly here'
    el('orbit-location').textContent = airport + coordinates(focus)
    if (layer.selectedIndex === 10) {
      const i = cellAt(planet.grid.size, focus[0], focus[1], focus[2])
      climate.textContent = planet.ocean[i] || planet.lakeDepth[i] ? '' :
        'Moisture ' + planet.moisture[i].toFixed(2) + ' · Precipitation ' + planet.precipitation[i].toFixed(2)
    }
    el('orbit-distance').textContent = distance < 1 ? 'Aircraft position' :
      (distance / 1000).toFixed(2) + ' km from aircraft · ' + degrees + '°'
  }

  function move(dx: number, dy: number, factor = 1) {
    lon -= dx / (scale * Math.max(.12, Math.cos(lat)))
    lat = clamp(lat + dy / scale, -Math.PI / 2, Math.PI / 2)
    zoom = clamp(zoom * factor, 1, 45)
    if (!scheduled) {
      scheduled = true
      requestAnimationFrame(() => { scheduled = false; draw() })
    }
  }

  const pointers = new Map<number, PointerEvent>()
  let tap: PointerEvent | undefined
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, e)
    tap = pointers.size === 1 ? e : undefined
  }
  canvas.onpointermove = (e) => {
    const old = pointers.get(e.pointerId)
    if (!old) return
    if (tap && Math.hypot(tap.clientX - e.clientX, tap.clientY - e.clientY) > 5) tap = undefined
    pointers.set(e.pointerId, e)
    const other = [...pointers.values()].find((p) => p.pointerId !== e.pointerId)
    if (other) {
      const span = (p: PointerEvent) => Math.max(1, Math.hypot(other.clientX - p.clientX, other.clientY - p.clientY))
      move(0, 0, span(e) / span(old))
    } else move(e.clientX - old.clientX, e.clientY - old.clientY)
  }
  canvas.onpointerup = (e) => {
    if (!tap) return
    const hit = displacement ? renderer.pickGlobe(e.offsetX * ratio, e.offsetY * ratio)
      : unproject(orientation(lon, lat), (e.offsetX - canvas.clientWidth / 2) / scale,
        (canvas.clientHeight / 2 - e.offsetY) / scale)
    if (hit) center(hit)
  }
  canvas.onlostpointercapture = (e) => {
    pointers.delete(e.pointerId)
    draw()
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    move(0, 0, Math.exp(-clamp(e.deltaY * (e.deltaMode ? .06 : .002), -.7, .7)))
  }
  layer.onchange = () => {
    const key = layer.selectedIndex === 9 ? originsKey : layer.selectedIndex === 10 ? moistureKey : []
    legend.hidden = !key.length
    legend.replaceChildren(...key.map(([color, label]) => {
      const item = document.createElement('span')
      item.textContent = label
      item.style.borderColor = color
      return item
    }))
    if (key === moistureKey) legend.append(climate)
    draw()
  }
  places.onchange = () => {
    const { grid } = view.planet
    const site = Number(places.value)
    places.selectedIndex = 0
    zoom = view.planet.vents[site] || view.planet.lakeDepth[site] ? 42 : 13
    center([grid.x[site], grid.y[site], grid.z[site]])
  }
  el('orbit-in').onclick = () => move(0, 0, 1.8)
  el('orbit-out').onclick = () => move(0, 0, 1 / 1.8)
  el('orbit-center').onclick = () => center(view.aircraft)
  el('orbit-airport').onclick = () => {
    zoom = Math.max(zoom, 15)
    center(view.nearest(focus))
  }
  window.addEventListener('resize', draw)
  function close(action?: Action) {
    panel.close()
    pointers.clear()
    if (action) choose(action, action === 'takeoff' && runway ? runway : focus)
    else resume()
  }
  panel.oncancel = (e) => { e.preventDefault(); close() }
  panel.onkeydown = (e) => {
    e.stopPropagation()
    if (e.code === 'KeyN') close()
    if (e.target === layer || e.target === places) return
    if (e.code === 'Equal') move(0, 0, 1.4)
    if (e.code === 'Minus') move(0, 0, 1 / 1.4)
    if (e.code === 'ArrowLeft') move(50, 0)
    if (e.code === 'ArrowRight') move(-50, 0)
    if (e.code === 'ArrowUp') move(0, 50)
    if (e.code === 'ArrowDown') move(0, -50)
  }
  el('orbit-back').onclick = () => close()
  el('orbit-waypoint').onclick = () => close('waypoint')
  el('orbit-fly').onclick = () => close(runway ? 'takeoff' : 'fly')
  el('orbit-inspect').onclick = () => close('inspect')
  return {
    get active() { return panel.open },
    open(next: View) {
      renderer ??= globe(canvas)
      if (view?.planet !== next.planet) {
        const main = mainTributaries(next.planet)
        renderer.upload(next.planet, main)
        places.replaceChildren(places.options[0])
        landmarks(next.planet, main).forEach((site, i) => {
          if (site >= 0) places.add(new Option(names[i], String(site)))
        })
      }
      view = next
      el('planet-seed').textContent = 'Seed ' + view.planet.seed
      zoom = 1
      panel.showModal()
      center(view.center)
    },
  }
}
