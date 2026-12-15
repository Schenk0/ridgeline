import { coordinates, course, frameAt, radiusM } from './chart.ts'
import type { Planet } from './geology.ts'
import { globe, layerKeys, orientation, unproject } from './globe.ts'
import { landmarks, names } from './landmarks.ts'
import { clamp, smooth } from './noise.ts'
import { closest, detailOpacity, orbitalSpan, pitchFor, rad, viewingAngles, zoomCenter } from './planetCamera.ts'
import { airfields } from './planetSites.ts'
import { mainTributaries } from './riverSurface.ts'
import { cellAt } from './sphere.ts'
import { regionInfo, wheelZoom } from './map.ts'

const el = (id: string) => document.getElementById(id)!
type Action = 'takeoff' | 'fly' | 'approach' | 'waypoint' | 'clear'
type View = {
  planet: Planet
  aircraft: number[]
  minRunway: number
  heading: number
  destination?: number[]
}
type Field = ReturnType<typeof airfields>[number]

export function planner(choose: (action: Action | undefined, point: number[]) => void) {
  const panel = document.querySelector<HTMLDialogElement>('#orbit')!
  const layer = document.querySelector<HTMLSelectElement>('#geography')!
  const places = document.querySelector<HTMLSelectElement>('#destinations')!
  const canvas = document.querySelector<HTMLCanvasElement>('#earth')!
  const marks = document.querySelector<HTMLCanvasElement>('#earth-pins')!
  const ctx = marks.getContext('2d')!
  const pointers = new Map<number, PointerEvent>()
  let renderer: ReturnType<typeof globe>
  let view: View
  let lon = 0, lat = 0, span = orbitalSpan, scale = 1, ratio = 1
  let heading = 0, pitch = 0, bearing = 0, tilt = 0, terrain = true
  let frame: number[], focus: number[], cell = -1
  let info: ReturnType<typeof regionInfo>
  let runway: Field | undefined, nearest: Field
  let queued = 0, settle = 0

  const fullSpan = () => radiusM * Math.max(canvas.clientWidth, canvas.clientHeight) /
    (.42 * Math.min(canvas.clientWidth, canvas.clientHeight))

  function center(p: number[], width = span) {
    lon = Math.atan2(p[0], p[2])
    lat = Math.atan2(p[1], Math.hypot(p[0], p[2]))
    span = width
    draw()
  }

  function draw(moving = false) {
    if (!panel.open) return
    const width = canvas.clientWidth, height = canvas.clientHeight
    ratio = Math.min(2, devicePixelRatio)
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = marks.width = Math.round(width * ratio)
      canvas.height = marks.height = Math.round(height * ratio)
    }
    const { planet } = view
    span = Math.min(span, fullSpan())
    frame = orientation(lon, lat)
    focus = frame.slice(6)
    const selected = cellAt(planet.grid.size, focus[0], focus[1], focus[2])
    if (selected !== cell) {
      cell = selected
      info = regionInfo(planet, cell)
      el('processes').textContent = info.explanation
      el('downstream').hidden = planet.receiver[cell] < 0
    }
    scale = Math.max(width, height) * radiusM / span
    const index = layer.selectedIndex
    const opacity = detailOpacity(span)
    const displacement = (1 - opacity) / radiusM
    const angles = viewingAngles(span, terrain, pitch, heading)
    tilt = angles.tilt
    bearing = angles.bearing
    renderer.draw({ frame, scale: scale * ratio, layer: index, displacement,
      moving, grid: false, faults: index === 2, stage: 0 },
      opacity ? { span, tilt, bearing, opacity } : undefined)

    drawMarkers(width, height, displacement)
    inspect(index)
  }

  function drawMarkers(width: number, height: number, displacement: number) {
    const { planet, aircraft, destination } = view
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.translate(width / 2, height / 2)
    ctx.lineWidth = 2
    ctx.strokeStyle = '#09111a'
    ctx.fillStyle = '#fff'
    ctx.font = '600 12px system-ui'
    function pin(p: number[], elevation = 0) {
      const dot = (i: number) => frame[i] * p[0] + frame[i + 1] * p[1] + frame[i + 2] * p[2]
      if (dot(6) < .03) return
      const r = scale * (1 + elevation * displacement)
      const x = dot(0) * r, y = -dot(3) * r
      if (Math.abs(x) <= width / 2 && Math.abs(y) <= height / 2) return { x, y }
    }

    // Only the overhead projection is linear. Never paint flat markers across the sky.
    runway = undefined
    let best = Infinity
    for (const field of airfields(planet)) {
      const [x, y, z] = field.unit
      const distance = radiusM * Math.hypot(x - focus[0], y - focus[1], z - focus[2])
      if (field.halfLength * 2 >= view.minRunway && distance < best) {
        best = distance
        nearest = field
      }
      const pos = pin(field.unit, field.y)
      if (!pos) continue
      const a = field.trueHeading, s = Math.sin(a), c = Math.cos(a)
      const along = Math.abs(pos.x * s - pos.y * c), across = Math.abs(pos.x * c + pos.y * s)
      const half = field.halfLength * scale / radiusM
      const pad = Math.min(12, 400 * scale / radiusM)
      if (along < half + pad && across < field.halfWidth * scale / radiusM + pad) runway = field
      if (tilt || span > 420000) continue
      ctx.save()
      ctx.translate(pos.x, pos.y)
      ctx.rotate(a)
      const w = Math.max(2, field.halfWidth * scale / radiusM)
      ctx.strokeRect(-w, -half, 2*w, 2*half)
      ctx.fillRect(-w, -half, 2*w, 2*half)
      ctx.restore()
      if (span < 140000) {
        ctx.strokeText(field.name, pos.x + 8, pos.y - 7)
        ctx.fillText(field.name, pos.x + 8, pos.y - 7)
      }
    }
    if (!tilt) {
      const plane = pin(aircraft)
      const target = destination && pin(destination)
      if (target) {
        ctx.save()
        ctx.translate(target.x, target.y)
        ctx.rotate(Math.PI / 4)
        ctx.fillStyle = '#5ff5ff'
        ctx.fillRect(-6, -6, 12, 12)
        ctx.strokeRect(-6, -6, 12, 12)
        ctx.restore()
      }
      if (plane) {
        const forward = frameAt(aircraft, view.heading).slice(3, 6)
        const dot = (i: number) => frame[i] * forward[0] + frame[i + 1] * forward[1] + frame[i + 2] * forward[2]
        ctx.save()
        ctx.translate(plane.x, plane.y)
        ctx.rotate(Math.atan2(dot(0), dot(3)))
        ctx.fillStyle = '#ffce47'
        const icon = new Path2D('M0 -15L3 -5L12 1V4L3 2L2 8L6 11V13L0 12L-6 13V11L-2 8L-3 2L-12 4V1L-3 -5Z')
        ctx.stroke(icon)
        ctx.fill(icon)
        ctx.restore()
      }
    }
    if (!tilt && span < 2 * radiusM && width > 700 && height > 540) {
      const px = scale / radiusM
      const limit = Math.min(115, width / 4) / px
      const unit = 10 ** Math.floor(Math.log10(limit))
      const length = (limit / unit >= 5 ? 5 : limit / unit >= 2 ? 2 : 1) * unit
      const label = length < 1000 ? length + ' m' : length / 1000 + ' km'
      ctx.save()
      ctx.translate(width / 2 - 30, -height / 2 + 96)
      ctx.textAlign = 'right'
      ctx.strokeText(label, 0, -6)
      ctx.fillText(label, 0, -6)
      ctx.strokeRect(-length * px, 0, length * px, 2)
      ctx.fillRect(-length * px, 0, length * px, 2)
      ctx.restore()
    }
    if (!tilt || span >= 290) {
      ctx.beginPath()
      ctx.arc(0, 0, 16, 0, Math.PI * 2)
      ctx.lineWidth = 3
      ctx.stroke()
      ctx.strokeStyle = 'white'
      ctx.lineWidth = 1.4
      ctx.stroke()
    }
  }

  function inspect(index: number) {
    const { aircraft } = view
    const { distance, bearing: courseAngle } = course(frameAt(aircraft), 0, 0, focus)
    const degrees = (Math.round(courseAngle / rad) + 360) % 360
    el('orbit-fly').textContent = runway && runway.halfLength * 2 >= view.minRunway ? 'Take off' : 'Fly here'
    el('orbit-location').textContent = (runway ? runway.name + ' · ' + 2 * runway.halfLength + ' m · ' : '') + coordinates(focus)
    const range = distance < 1 ? 'Aircraft position' : (distance / 1000).toFixed(2) + ' km · ' + degrees + '°'
    el('orbit-distance').textContent = range + ' · ' + info.readings[index]
    el('orbit-tilt').setAttribute('aria-pressed', String(!!tilt))
    el('orbit-approach').title = 'Practice landing at ' + nearest.name + ' (L)'
    el('orbit-hint').textContent = tilt && span === closest ? 'Drag to look around · Arrows to move'
      : tilt ? 'Drag to move · Right-drag to orbit · T for overhead'
      : 'Drag to pan · Scroll to zoom · Double-click to descend'
  }

  function move(dx = 0, dy = 0) {
    const x = dx * Math.cos(bearing) - dy * Math.sin(bearing)
    const y = dy * Math.cos(bearing) + dx * Math.sin(bearing)
    lon -= x / (scale * Math.max(.025, Math.cos(lat)))
    lat = clamp(lat + y / scale, -Math.PI / 2, Math.PI / 2)
    if (span >= orbitalSpan) pitch = heading = 0
    // Rebuild the fine mesh only after movement stops.
    clearTimeout(settle)
    if (!queued) queued = requestAnimationFrame(() => {
      queued = 0
      draw(true)
      settle = window.setTimeout(draw, 140)
    })
  }
  function zoom(factor: number, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
    const next = clamp(span * factor, closest, fullSpan())
    if (next === span) return
    const width = canvas.clientWidth, height = canvas.clientHeight
    const size = Math.max(width, height)
    if (factor < 1 || span < fullSpan() / 3) {
      const target = zoomCenter(lon, lat, span, next, (x - width / 2) / size, (height / 2 - y) / size,
        terrain, pitch, heading)
      lon = target.lon
      lat = target.lat
    }
    if (factor < 1) pitch *= smooth(closest, 290, next)
    span = next
    move()
  }

  let tap: PointerEvent | undefined
  canvas.oncontextmenu = e => e.preventDefault()
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, e)
    tap = pointers.size === 1 && e.button === 0 ? e : undefined
  }
  canvas.onpointermove = (e) => {
    const old = pointers.get(e.pointerId)
    if (!old) return
    if (tap && Math.hypot(tap.clientX - e.clientX, tap.clientY - e.clientY) > 5) tap = undefined
    pointers.set(e.pointerId, e)
    const other = [...pointers.values()].find((p) => p.pointerId !== e.pointerId)
    const dx = e.clientX - old.clientX, dy = e.clientY - old.clientY
    if (other) {
      const gap = (p: PointerEvent) => Math.max(1, Math.hypot(other.clientX - p.clientX, other.clientY - p.clientY))
      zoom(gap(old) / gap(e), (other.offsetX + old.offsetX) / 2, (other.offsetY + old.offsetY) / 2)
    } else if (tilt && (e.shiftKey || e.buttons === 2 || span === closest)) {
      heading += dx * .006
      const base = pitchFor(span)
      pitch = clamp(base + pitch - dy * .25, 10, span === closest ? 118 : 88) - base
      move()
    } else move(dx, dy)
  }
  canvas.onclick = (e) => {
    if (!tap || e.detail > 1) return
    tap = undefined
    const x = e.offsetX * ratio, y = e.offsetY * ratio
    const hit = span <= orbitalSpan ? renderer.pick(x, y) : undefined
    const point = hit ? unproject(frame, hit.x, hit.y) : tilt ? undefined : renderer.pickGlobe(x, y)
    if (point) center(point)
    else draw()
  }
  canvas.onlostpointercapture = e => pointers.delete(e.pointerId)
  canvas.ondblclick = () => {
    pitch = 0
    center(focus, span > 18000 ? 10200 : span > 1800 ? 1250 : closest)
  }
  canvas.onwheel = e => {
    e.preventDefault()
    zoom(wheelZoom(e, canvas.clientHeight), e.offsetX, e.offsetY)
  }
  function changeLayer() {
    el('orbit-legend').replaceChildren(...layerKeys[layer.selectedIndex].map(([color, label]) => {
      const item = document.createElement('span')
      item.textContent = label
      item.style.borderColor = color
      return item
    }))
    draw()
  }
  layer.onchange = () => {
    canvas.focus()
    changeLayer()
  }
  function visit(i: number, width: number) {
    const { grid } = view.planet
    center([grid.x[i], grid.y[i], grid.z[i]], width)
  }
  places.onchange = () => {
    canvas.focus()
    const site = Number(places.value)
    places.selectedIndex = 0
    terrain = true
    pitch = heading = 0
    visit(site, 10200)
  }
  el('downstream').onclick = () => {
    const next = view.planet.receiver[cell]
    if (next >= 0) visit(next, clamp(span, 4000, 40000))
  }
  el('orbit-in').onclick = () => zoom(.55)
  el('orbit-out').onclick = () => zoom(1/.55)
  el('orbit-fit').onclick = () => {
    terrain = true
    pitch = heading = 0
    center(focus, fullSpan())
  }
  el('orbit-tilt').onclick = () => {
    terrain = !tilt
    if (terrain) span = Math.min(span, 10200)
    pitch = heading = 0
    draw()
  }
  el('orbit-ground').onclick = () => {
    terrain = true
    pitch = 0
    layer.selectedIndex = 0
    span = span === closest ? 4200 : closest
    changeLayer()
  }
  el('orbit-center').onclick = () => {
    terrain = true
    pitch = heading = 0
    center(view.aircraft, orbitalSpan)
  }
  el('orbit-airport').onclick = () => {
    terrain = false
    center(nearest.unit, 9000)
  }
  window.addEventListener('resize', () => draw())
  function close(action?: Action, point = focus) {
    cancelAnimationFrame(queued)
    clearTimeout(settle)
    queued = 0
    panel.close()
    pointers.clear()
    choose(action, point)
  }
  panel.oncancel = (e) => { e.preventDefault(); close() }
  panel.onkeydown = (e) => {
    e.stopPropagation()
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (e.target instanceof HTMLSelectElement && e.code.startsWith('Arrow')) return
    if (e.code === 'KeyM' || e.code === 'KeyC' || e.code === 'KeyN') {
      if (!e.repeat) close()
      return
    }
    switch (e.code) {
      case 'KeyL': el('orbit-approach').click(); break
      case 'KeyG': el('orbit-ground').click(); break
      case 'KeyT': el('orbit-tilt').click(); break
      case 'Home': el('orbit-center').click(); break
      case 'Equal': case 'NumpadAdd': zoom(.7); break
      case 'Minus': case 'NumpadSubtract': zoom(1/.7); break
      case 'ArrowLeft': move(50, 0); break
      case 'ArrowRight': move(-50, 0); break
      case 'ArrowUp': move(0, 50); break
      case 'ArrowDown': move(0, -50); break
      default: return
    }
    e.preventDefault()
  }
  el('orbit-back').onclick = () => close()
  el('orbit-waypoint').onclick = () => close('waypoint', runway?.unit ?? focus)
  el('clear-waypoint').onclick = () => close('clear')
  el('orbit-approach').onclick = () => close('approach', nearest.unit)
  el('orbit-fly').onclick = () => {
    if (runway && runway.halfLength * 2 >= view.minRunway) close('takeoff', runway.unit)
    else close('fly')
  }
  return {
    get active() { return panel.open },
    open(next: View) {
      renderer ??= globe(canvas)
      if (view?.planet !== next.planet) {
        cell = -1
        const main = mainTributaries(next.planet)
        renderer.upload(next.planet, main)
        places.replaceChildren(places.options[0])
        landmarks(next.planet, main).forEach((site, i) => {
          if (site >= 0) places.add(new Option(names[i], String(site)))
        })
      }
      view = next
      el('planet-seed').textContent = 'Seed ' + view.planet.seed
      el('clear-waypoint').hidden = !view.destination
      heading = pitch = 0
      terrain = true
      panel.showModal()
      center(view.aircraft, orbitalSpan)
    },
  }
}
