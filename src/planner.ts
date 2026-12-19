import { coordinates, course, direction, frameAt, radiusM } from './chart.ts'
import { civilisation, generations, statehood, townRadius } from './civilisation.ts'
import type { Planet } from './geology.ts'
import { globe, layerKeys, orientation, unproject } from './globe.ts'
import { landmarks, names } from './landmarks.ts'
import { clamp, smooth } from './noise.ts'
import { closest, detailOpacity, orbitalSpan, pitchFor, rad, viewingAngles, zoomCenter } from './planetCamera.ts'
import { airfields } from './planetSites.ts'
import { mainTributaries } from './riverSurface.ts'
import { clockLabel, localSun, solarMinutes, type Sky } from './solar.ts'
import { cellAt } from './sphere.ts'
import { age, aviation, countries, destinations, drawSociety, migration, readSociety, societyLayers } from './societyMap.ts'
import { surfacePins, type Chart } from './surfaceMap.ts'
import { timeline } from './timeline.ts'
import { regionInfo, wheelZoom } from './map.ts'

const el = (id: string) => document.getElementById(id)!
type Action = 'takeoff' | 'fly' | 'waypoint' | 'clear'
type View = {
  chart?: Chart
  planet: Planet
  sky: Sky
  aircraft: number[]
  minRunway: number
  heading: number
  destination?: number[]
}
type Field = ReturnType<typeof airfields>[number]

export function planner(choose: (action: Action | undefined, point: number[], field?: Field, secondary?: boolean) => void) {
  const panel = document.querySelector<HTMLDialogElement>('#orbit')!
  const layer = document.querySelector<HTMLSelectElement>('#geography')!
  const places = document.querySelector<HTMLSelectElement>('#destinations')!
  const canvas = document.querySelector<HTMLCanvasElement>('#earth')!
  const marks = document.querySelector<HTMLCanvasElement>('#earth-pins')!
  const ctx = marks.getContext('2d')!
  const history = timeline(() => draw())
  const pointers = new Map<number, PointerEvent>()
  let renderer: ReturnType<typeof globe>
  let uploaded: Planet | undefined
  function prepare(planet: Planet) {
    renderer ??= globe(canvas)
    if (uploaded !== planet) {
      renderer.upload(planet, mainTributaries(planet))
      uploaded = planet
    }
    return renderer
  }
  let view: View
  let lon = 0, lat = 0, span = orbitalSpan, scale = 1, ratio = 1
  let heading = 0, pitch = 0, bearing = 0, tilt = 0, terrain = true
  let frame: number[], focus: number[], cell = -1
  let info: ReturnType<typeof regionInfo>
  let runway: Field | undefined, nearest: Field
  let secondary = false
  let queued = 0, settle = 0
  let hitMarker: ReturnType<typeof surfacePins> | undefined
  const human = () => layer.selectedIndex >= countries
  const group = document.createElement('optgroup')
  group.label = 'Civilisation'
  for (const name of societyLayers) group.append(new Option(name))
  layer.append(group)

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
    }
    scale = Math.max(width, height) * radiusM / span
    const index = layer.selectedIndex
    const generation = history.show(index)
    if (!el('history').hidden) {
      el('era').textContent = index === countries && generation < statehood
        ? 'First states in gen ' + statehood : age(generation)
      const { towns } = civilisation(planet)
      let count = 0, population = 0
      for (const t of towns) if (t.founded <= generation) {
        count++
        population += t.history[generation]
      }
      el('population').textContent = count === 0 ? 'No permanent settlements yet'
        : count.toLocaleString('en-US') + (count === 1 ? ' settlement' : ' settlements') +
          ' · ' + population.toLocaleString('en-US') + ' residents'
    }
    const opacity = human() ? 0 : detailOpacity(span)
    const displacement = human() ? 0 : (1 - opacity) / radiusM
    const angles = viewingAngles(span, !human() && terrain, pitch, heading)
    tilt = angles.tilt
    bearing = angles.bearing
    const landmarksInView = renderer.draw({ frame, chart: view.chart, surface: index === 0, scale: scale * ratio, layer: index, displacement, generation,
      sun: index === 0 ? localSun(frame, view.sky.sun) : undefined, spin: view.sky.spin,
      moving, grid: false, faults: index === 2, stage: 0 },
      opacity ? { span, tilt, bearing, opacity } : undefined)

    drawMarkers(width, height, displacement, landmarksInView)
    inspect(index)
  }

  function drawMarkers(width: number, height: number, displacement: number, landmarksInView: ReturnType<typeof renderer.draw>) {
    const { planet, aircraft, destination } = view
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)
    hitMarker = layer.selectedIndex === 0
      ? surfacePins(ctx, planet, frame, scale, width, height, cell, tilt, bearing, landmarksInView)
      : human() ? drawSociety(ctx, planet, frame, scale, width, height, layer.selectedIndex, cell, history.value) : undefined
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
    secondary = false
    let best = Infinity
    for (const field of airfields(planet)) {
      const [x, y, z] = field.unit
      const distance = radiusM * Math.hypot(x - focus[0], y - focus[1], z - focus[2])
      if (field.halfLength * 2 >= view.minRunway && distance < best) {
        best = distance
        nearest = field
      }
      if (human() && layer.selectedIndex !== aviation) continue
      const pos = pin(field.unit, field.y)
      if (!pos) continue
      const a = field.trueHeading, s = Math.sin(a), c = Math.cos(a)
      const along = Math.abs(pos.x * s - pos.y * c), side = pos.x * c + pos.y * s
      const other = Math.abs(side + (field.parallel ?? 0) * scale / radiusM)
      const across = Math.min(Math.abs(side), other)
      const half = field.halfLength * scale / radiusM
      const pad = Math.min(12, 400 * scale / radiusM)
      if (along < half + pad && across < field.halfWidth * scale / radiusM + pad) {
        runway = field
        secondary = other < Math.abs(side)
      }
      if (tilt || span > 420000 || human() || layer.selectedIndex === 0) continue
      ctx.save()
      ctx.translate(pos.x, pos.y)
      ctx.rotate(a)
      const w = Math.max(2, field.halfWidth * scale / radiusM)
      for (const offset of field.parallel ? [0,field.parallel] : [0]) {
        const x = offset * scale / radiusM
        ctx.strokeRect(x-w, -half, 2*w, 2*half)
        ctx.fillRect(x-w, -half, 2*w, 2*half)
      }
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
    const takeoff = runway?.parallel ? (secondary ? 'Take off right' : 'Take off left') : 'Take off'
    el('orbit-fly').textContent = runway && runway.halfLength * 2 >= view.minRunway ? takeoff
      : history.value === generations ? 'Fly here' : 'Fly here today'
    const data = human() ? readSociety(view.planet, index, runway?.town ?? cell, history.value) : undefined
    el('formation').querySelector('summary')!.textContent = data ? 'Local history and economy' : 'How this region formed'
    el('processes').textContent = data ? [data.story, ...data.values.map(row => row.join('  ·  '))].filter(Boolean).join('\n') : info.explanation
    el('downstream').hidden = !!data || view.planet.receiver[cell] < 0
    const town = index === 0 && civilisation(view.planet).towns.find(t => t.cell === cell)
    const airfield = runway && (runway.name + ' · ' + (runway.parallel ? '2 × ' : '') +
      2 * runway.halfLength + (runway.dirt ? ' m dirt · Bush plane' : ' m'))
    const local = clockLabel(solarMinutes(focus, view.sky.sun)) + ' local'
    el('orbit-location').textContent = [airfield || (town && town.name), data?.title, local, coordinates(focus).replaceAll('° ', '°\u00a0')].filter(Boolean).join(' · ')
    const range = distance < 1 ? 'Aircraft position' : (distance / 1000).toFixed(2) + ' km · ' + degrees + '°'
    el('orbit-distance').textContent = [range, data ? data.values[0]?.join(' ') : info.readings[index]].filter(Boolean).join(' · ')
    el('orbit-tilt').setAttribute('aria-pressed', String(!!tilt))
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
        !human() && terrain, pitch, heading)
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
    const marker = hitMarker?.(e.offsetX, e.offsetY)
    if (marker !== undefined) return typeof marker === 'number' ? visit(marker, span) : center(marker)
    if (human()) {
      const point = unproject(frame, (e.offsetX-canvas.clientWidth/2)/scale, (canvas.clientHeight/2-e.offsetY)/scale)
      if (point) center(point)
      return
    }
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
    const target = Number(places.selectedOptions[0].dataset.layer)
    places.selectedIndex = 0
    history.reset()
    if (!layer.selectedIndex && target && target !== migration) {
      terrain = false
      pitch = heading = 0
      visit(site, target === aviation ? 12000 : 16000)
      return
    }
    if (target || human()) {
      layer.selectedIndex = target || 0
      changeLayer()
    }
    terrain = true
    pitch = heading = 0
    visit(site, target === aviation ? 33000 : target ? 100000 : 10200)
  }
  el('downstream').onclick = () => {
    const next = view.planet.receiver[cell]
    if (next >= 0) visit(next, clamp(span, 4000, 40000))
  }
  el('orbit-in').onclick = () => zoom(.55)
  el('orbit-out').onclick = () => zoom(1/.55)
  el('present').onclick = () => { history.reset(); draw() }
  el('orbit-history').onclick = () => {
    const origin = civilisation(view.planet).origins[0]
    history.reset(1)
    layer.selectedIndex = migration
    pitch = heading = 0
    if (origin !== undefined) visit(origin, fullSpan())
    changeLayer()
    history.slider.focus()
  }
  el('orbit-fit').onclick = () => {
    terrain = true
    pitch = heading = 0
    center(focus, fullSpan())
  }
  el('orbit-tilt').onclick = () => {
    terrain = !tilt
    if (human()) {
      layer.selectedIndex = 0
      changeLayer()
    }
    if (terrain) {
      const town = !layer.selectedIndex && civilisation(view.planet).towns.find(t => t.cell === cell)
      span = Math.min(span, town ? Math.max(1800, townRadius(town.population)) : 10200)
    }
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
    if (human()) {
      layer.selectedIndex = aviation
      changeLayer()
    }
    center(nearest.unit, 9000)
  }
  window.addEventListener('resize', () => draw())
  function close(action?: Action) {
    cancelAnimationFrame(queued)
    clearTimeout(settle)
    queued = 0
    history.pause()
    panel.close()
    pointers.clear()
    const { grid } = view.planet
    const atCentre = Math.hypot(grid.x[cell] - focus[0], grid.y[cell] - focus[1], grid.z[cell] - focus[2]) < 1 / radiusM
    const town = action === 'fly' && (human() || (!layer.selectedIndex && atCentre)) &&
      civilisation(view.planet).towns.find(t => t.cell === cell)
    if (runway && (action === 'takeoff' || action === 'waypoint')) {
      const unit = secondary && runway.parallel
        ? direction(frameAt(runway.unit, runway.trueHeading), runway.parallel, 0)
        : runway.unit
      choose(action, unit, runway, secondary)
    } else if (town) {
      // Give the pilot a view of the destination before crossing the town centre.
      const { x, y, z } = view.planet.grid
      const approach = Math.max(3100, townRadius(town.population) + 1100)
      choose(action, direction(frameAt([x[cell], y[cell], z[cell]]), 0, approach))
    } else choose(action, focus)
  }
  panel.oncancel = (e) => { e.preventDefault(); close() }
  panel.onkeydown = (e) => {
    e.stopPropagation()
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (e.target === history.slider && (e.code.startsWith('Arrow') || e.code === 'Home' || e.code === 'End')) return
    if (e.target instanceof HTMLSelectElement && e.code.startsWith('Arrow')) return
    if (e.code === 'KeyM') {
      if (!e.repeat) close()
      return
    }
    switch (e.code) {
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
  el('orbit-waypoint').onclick = () => close('waypoint')
  el('clear-waypoint').onclick = () => close('clear')
  el('orbit-fly').onclick = () => {
    if (runway && runway.halfLength * 2 >= view.minRunway) close('takeoff')
    else close('fly')
  }
  return {
    get active() { return panel.open },
    prepare,
    open(next: View) {
      prepare(next.planet)
      if (view?.planet !== next.planet) {
        history.reset()
        cell = -1
        const main = mainTributaries(next.planet)
        places.replaceChildren(places.options[0], destinations(next.planet))
        landmarks(next.planet, main).forEach((site, i) => {
          if (site >= 0) places.add(new Option(names[i], String(site)))
        })
      }
      view = next
      el('planet-seed').textContent = 'Seed ' + view.planet.seed
      el('clear-waypoint').hidden = !view.destination
      heading = pitch = 0
      terrain = true
      layer.selectedIndex = 0
      el('orbit-legend').replaceChildren()
      panel.showModal()
      center(view.aircraft, orbitalSpan)
    },
  }
}
