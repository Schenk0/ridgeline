import { direction, frameAt, project, transport, type Atlas } from './chart.ts'
import { generatePlanet } from './geology.ts'
import { startingFrame } from './planetSites.ts'
import { planner } from './planner.ts'
import type { CameraMode } from './camera.ts'
import { navigation, wheelZoom, type Waypoint } from './map.ts'
import { layers } from './overlays.ts'
import { plant, plantRows } from './forest.ts'
import { soundscape } from './audio.ts'
import { flightSounds } from './sounds.ts'
import {
  bake,
  type World,
  N,
  pageRegion,
  pageIndex,
  surface,
  clamp,
  createPlanetWorld,
  distantPages,
  generateDistant,
  distantRows,
  pageRows,
  generatePage,
  pendingPages,
  streamingPages,
  cell,
  tile,
  type Page,
} from './terrain.ts'
import { drawForces } from './vectors.ts'
import { Flight, departure, input, minimumRunway, type Start, type Kind } from './flight.ts'
import { renderer } from './renderer.ts'
import { contours, instruments, readout } from './instruments.ts'
import { speedKmh, takeoffTarget } from './units.ts'

const el = (id: string) => document.getElementById(id)!
const randomSeed = () => 1 + Math.floor(Math.random() * 999999)
const scene = document.querySelector('canvas')!
const panel = document.querySelector<HTMLDialogElement>('#panel')!
const seed = document.querySelector<HTMLInputElement>('#seed')!
const drops = document.querySelector<HTMLInputElement>('#erosion')!
const live = document.querySelector<HTMLInputElement>('#live')!
const progress = document.querySelector('progress')!
let impactTime = 0
let flight: Flight
let atlas: Atlas
let home: number[]
let selection: number[] | undefined
let preparing: Generator<void> | undefined
let waypoint: Waypoint | undefined
let cameraMode: CameraMode = 'chase'
let paused = false,
  busy = true,
  time = 0
let terrain: World
let world: ReturnType<typeof renderer>
let currentSeed = 458,
  currentDrops = 220000
let rainfall = 1
let streaming: Generator<void> | undefined
let centerX = 0,
  centerZ = 0,
  horizonX = 0,
  horizonZ = 0
const pageSpan = tile * cell
const weather = el('weather')
const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
function error(e: unknown) {
  console.error(e)
  el('loading').hidden = false
  el('status').textContent = e instanceof Error ? e.message : String(e)
  progress.hidden = true
}
function fill(page: Page) {
  generatePage(terrain, page, rainfall)
  plant(terrain, page)
}
function upload(pixels = bake(terrain)) {
  world.region(terrain, terrain.shade)
  world.upload(pixels)
  contours(terrain)
  applyOverlay()
}
function useChart(next: Atlas, ready?: World) {
  streaming = preparing = undefined
  atlas = next
  terrain = ready ?? createPlanetWorld(atlas, currentDrops)
  if (waypoint?.unit) Object.assign(waypoint, project(atlas.frame, waypoint.unit))
}
function chooseStart(start: Start, planet = atlas.planet) {
  return start === 'globe' && selection ? selection : startingFrame(planet, start)
}
async function generate() {
  busy = true
  el('crash').hidden = true
  streaming = undefined
  rainfall = live.checked && currentDrops > 0 ? 0 : 1
  rainRow = 0
  finalRows = rainfall === 1 ? 2 * N : 0
  weather.hidden = rainfall === 1
  el('loading').hidden = false
  el('status').textContent = 'Growing mountain ranges…'
  progress.value = 0
  await frame()
  await frame()
  waypoint = undefined
  const planet = atlas?.planet.seed === currentSeed ? atlas.planet : generatePlanet(currentSeed)
  home = chooseStart(startPoint, planet)
  useChart({ planet, frame: home })
  await launch()
}
async function loadAround(site: { x: number; z: number }) {
  const pages = pendingPages(terrain, site.x, site.z)
  const horizon = distantPages(terrain, site.x, site.z)
  if (pages.length || horizon.length) {
    busy = true
    updateCursor()
    el('crash').hidden = true
    el('loading').hidden = false
    el('status').textContent = 'Shaping terrain…'
    progress.value = 0
    for (const [i, page] of pages.entries()) {
      fill(page)
      if (i % 12 === 11) {
        progress.value = (i + 1) / pages.length
        await frame()
      }
    }
    for (const [i, page] of horizon.entries()) {
      generateDistant(terrain, page)
      if (i % 18 === 17) await frame()
    }
    upload()
    busy = false
    el('loading').hidden = true
  }
  centerX = Math.round(site.x / pageSpan)
  centerZ = Math.round(site.z / pageSpan)
  horizonX = Math.round(site.x / (4 * pageSpan))
  horizonZ = Math.round(site.z / (4 * pageSpan))
  streaming = undefined
}
async function launch() {
  preparing = undefined
  if (atlas.frame !== home) useChart({ planet: atlas.planet, frame: home })
  const site = departure(terrain, startPoint, kind)
  await loadAround(site)
  flight = new Flight(terrain, startPoint, kind, site)
  resetControls()
}

// Spread terrain generation across frames so it doesn't block flight on the main thread.
function* replacements(x: number, z: number) {
  for (const { page, far } of streamingPages(terrain, x, z)) {
    if (far) {
      yield* distantRows(terrain, page)
      world.horizon(terrain, page)
      yield
      continue
    }
    const startedAt = rainfall
    yield* pageRows(terrain, page, startedAt)
    yield* plantRows(terrain, page)
    yield
    const area = pageRegion(page)
    if (startedAt !== rainfall) {
      // Rainfall can change while a distant page is half built.
      for (let z = area.z; z < area.z + area.height; z++)
        for (let i = z * N + area.x; i < z * N + area.x + area.width; i++)
          terrain.h[i] = terrain.initial[i] + rainfall * (terrain.eroded[i] - terrain.initial[i])
    }
    const apron = { x: area.x - 32, z: area.z - 32, width: tile + 64, height: tile + 64 }
    for (let row = 0; row < apron.height; row += 32) {
      bake(terrain, { ...apron, z: apron.z + row, height: 32 })
      yield
    }
    world.page(terrain, area)
    world.surface(terrain, apron)
    // The biome layer resolves each texture slot to its absolute world position.
    terrain.slots[pageIndex(page.x, page.z)] = page
    world.updateLayer(overlay.selectedIndex, terrain, area)
    contours(terrain, area)
    yield
  }
}

function stream() {
  const { x, z } = position()
  const a = Math.round(x / pageSpan),
    b = Math.round(z / pageSpan)
  const i = Math.round(x / (4 * pageSpan)),
    j = Math.round(z / (4 * pageSpan))
  if (a !== centerX || b !== centerZ || i !== horizonX || j !== horizonZ) {
    centerX = a
    centerZ = b
    horizonX = i
    horizonZ = j
    streaming = replacements(x, z)
  }
  runStream()
}
function runStream() {
  if (!streaming) return
  // At top speed a fresh strip of tiles is needed every 1.8 seconds.
  // Leave the other half of a 60 Hz frame for input, simulation and drawing.
  const budget = 3.6 + 4.4 * Math.min(1, flight.speed / 700)
  const end = performance.now() + budget
  do {
    if (streaming.next().done) {
      streaming = undefined
      break
    }
  } while (performance.now() < end)
}

// Build the next chart in the background. Keep the current one live for
// rendering and physics until the new cache covers the moving aircraft.
function* nextChart(x: number, z: number) {
  const { planet, frame } = atlas
  const next = { planet, frame: transport(frame, direction(frame, x, z)) }
  const fresh = createPlanetWorld(next, currentDrops)
  let focus
  for (;;) {
    const p = position()
    focus = project(next.frame, direction(frame, p.x, p.z))
    const jobs = streamingPages(fresh, focus.x, focus.z)
    if (!jobs.length) {
      // Spread lighting across frames too. Check clearance and cache
      // coverage again in case a low approach interrupted the rebuild.
      for (let row = 0; row < N; row += 32) {
        bake(fresh, { x: 0, z: row, width: N, height: 32 })
        yield
      }
      const here = position()
      const current = project(next.frame, direction(frame, here.x, here.z))
      if (Math.hypot(current.x - focus.x, current.z - focus.z) < pageSpan &&
          flight.y - surface(fresh, current.x, current.z) > flight.profile.gear + 5) break
    }
    for (const { page, far } of jobs) {
      if (far) yield* distantRows(fresh, page)
      else {
        yield* pageRows(fresh, page, 1)
        yield* plantRows(fresh, page)
        fresh.slots[pageIndex(page.x, page.z)] = page
      }
      yield
    }
  }
  flight.changeFrame(next.frame)
  useChart(next, fresh)
  centerX = Math.round(focus.x / pageSpan)
  centerZ = Math.round(focus.z / pageSpan)
  horizonX = Math.round(focus.x / (4 * pageSpan))
  horizonZ = Math.round(focus.z / (4 * pageSpan))
  world.trails.reset()
  world.camera.resetShot()
  upload(fresh.pixels)
}

function advanceChart() {
  const { x, z } = position()
  if (!preparing) {
    // At 32 km the transverse scale error is still below 0.17%.
    if (rainfall < 1 || Math.hypot(x, z) < 32000) return
    preparing = nextChart(x, z)
  }
  // Keep the ground fixed during the flare and while taxiing. Reserve
  // a slice even during near-tile streaming on sustained fast flights.
  if (flight.status !== 'flying' || flight.agl < flight.profile.gear + 5) return
  const end = performance.now() + (streaming ? 2 : 5)
  do {
    if (preparing.next().done) break
  } while (performance.now() < end)
}

// Update live erosion a strip at a time. Finish with one complete sweep
// of the final heights plus their neighbouring lighting samples.
let rainRow = 0,
  finalRows = 0
function advanceRain(dt: number) {
  if (finalRows >= 2 * N) return
  rainfall = Math.min(1, rainfall + (dt * 18000) / currentDrops)
  const { h, initial, eroded } = terrain
  const rows = 32
  const area = { x: 0, z: rainRow, width: N, height: rows }
  for (let i = rainRow * N; i < (rainRow + rows) * N; i++)
    h[i] = initial[i] + rainfall * (eroded[i] - initial[i])
  bake(terrain, area)
  world.surface(terrain, area)
  world.updateLayer(overlay.selectedIndex, terrain, area, true)
  rainRow = (rainRow + rows) % N
  weather.textContent = 'Erosion ' + Math.floor(100 * rainfall) + '%'
  if (rainfall === 1) {
    if (finalRows >= N) contours(terrain, area)
    finalRows += rows
    if (finalRows >= 2 * N) weather.hidden = true
  }
}
const overlay = document.querySelector<HTMLSelectElement>('#overlay')!
const opacity = document.querySelector<HTMLInputElement>('#opacity')!
let previousLayer = 1
// The option order also selects the corresponding shader field.
for (const layer of layers) {
  let group = overlay.lastElementChild
  if (!(group instanceof HTMLOptGroupElement) || group.label !== layer.group) {
    const section = document.createElement('optgroup')
    section.label = layer.group
    overlay.append(section)
    group = section
  }
  group.append(new Option(layer.name))
}

function applyOverlay() {
  const index = overlay.selectedIndex
  const layer = layers[index - 1]
  el('overlay-controls').hidden = el('legend').hidden = !layer
  world.overlay(index, terrain)
  world.opacity(opacity.valueAsNumber / 100)
  if (layer) {
    previousLayer = index
    el('layer-name').textContent = layer.name
    el('ramp').hidden = !!layer.categories
    el('ramp').style.background = 'linear-gradient(to right,' + layer.colors.join(',') + ')'
    el('labels').classList.toggle('swatches', !!layer.categories)
    el('labels').replaceChildren(
      ...layer.labels.map((text, i) => {
        const label = document.createElement('span')
        label.textContent = text
        if (layer.categories) label.style.setProperty('--swatch', layer.colors[i])
        return label
      }),
    )
  }
  if (!busy) render()
}
function cycleLayer(direction: number) {
  overlay.selectedIndex =
    1 + (((overlay.selectedIndex || previousLayer) - 1 + direction + layers.length) % layers.length)
  applyOverlay()
}
function toggleLayer() {
  overlay.selectedIndex = overlay.selectedIndex ? 0 : previousLayer
  applyOverlay()
}
el('prev-layer').onclick = () => cycleLayer(-1)
el('next-layer').onclick = () => cycleLayer(1)
el('hide-layer').onclick = toggleLayer
overlay.onchange = applyOverlay
opacity.oninput = () => {
  el('opacity-value').textContent = opacity.value + '%'
  world.opacity(opacity.valueAsNumber / 100)
  render()
}

const throttle = document.querySelector<HTMLInputElement>('#throttle')!
const locationSelect = document.querySelector<HTMLSelectElement>('#start')!
const aircraftSelect = document.querySelector<HTMLSelectElement>('#aircraft')!
const levels = { engine: 1, wind: 1, effects: 1 }
let mixing = false
let kind: Kind = 'raptor'
let startPoint: Start = 'runway'
let sounds: ReturnType<typeof flightSounds> | undefined
let audio: ReturnType<typeof soundscape> | undefined
let muted = false
function updateAudio() {
  if (!audio || !flight) return
  audio.update(
    flight,
    !map.active && !busy && !muted && !document.hidden && (panel.open ? mixing : !paused),
    cameraMode === 'pilot',
  )
}
function enableAudio() {
  if (muted || !sounds) return
  audio ??= soundscape(new AudioContext(), levels, sounds)
  el('mix-mute').textContent = 'Mute all'
  if (audio.ctx.state === 'suspended') void audio.ctx.resume()
  el('sound').setAttribute('aria-pressed', 'true')
  el('waves').setAttribute('d', 'M16 9q3 3 0 6m3-9q6 6 0 12')
  updateAudio()
}
for (const name of ['engine', 'wind', 'effects'] as const) {
  const slider = document.querySelector<HTMLInputElement>('#' + name)!
  slider.oninput = () => {
    levels[name] = slider.valueAsNumber / 100
    el(name + '-level').textContent = slider.value + '%'
    mixing = true
    audio?.setLevel(name, levels[name])
    enableAudio()
  }
}
function setMuted(value: boolean) {
  muted = value
  if (!muted) enableAudio()
  else {
    el('mix-mute').textContent = 'Unmute all'
    el('waves').setAttribute('d', 'm16 9 6 6m0-6-6 6')
    el('sound').setAttribute('aria-pressed', 'false')
    updateAudio()
  }
}
el('sound').onclick = () => setMuted(!!audio && !muted)
el('mix-mute').onclick = () => {
  mixing = true
  setMuted(!muted)
}
document.addEventListener('visibilitychange', updateAudio)
throttle.oninput = () => {
  if (!busy && flight.status !== 'crashed') {
    enableAudio()
    flight.throttle = throttle.valueAsNumber / 100
    render()
  }
}

// Local files can use pointer lock even when the browser reports an opaque origin.
const canLock = !!scene.requestPointerLock && (window.origin !== 'null' || location.protocol === 'file:')
let recentering = false
// Chromium can report the cursor warp during capture as a large mouse move.
function ignoreWarp() {
  recentering = true
  requestAnimationFrame(() => (recentering = false))
}
function flightActive() {
  return !busy && !map.active && !paused && !panel.open && flight.status !== 'crashed'
}
function unlock() {
  if (document.pointerLockElement === scene) document.exitPointerLock()
}
function updateCursor() {
  const active = flightActive()
  scene.classList.toggle('flying', active && flight.status === 'flying')
  if (!active) unlock()
}
function mouseHelp(available = canLock) {
  const locked = document.pointerLockElement === scene
  readout('mouse-hint', locked ? 'Esc to release' : available ? 'Click to lock mouse' : 'Drag to look')
  readout(
    'mouse-help',
    available
      ? 'Click the flight view to lock the mouse. Press Esc to release it.'
      : 'Hold and drag to keep looking past the window edge. This page limits mouse locking.',
  )
}
mouseHelp()
document.addEventListener('pointerlockchange', () => {
  ignoreWarp()
  updateCursor()
  mouseHelp()
})
document.addEventListener('pointerlockerror', () => mouseHelp(false))
const forces = document.querySelector<HTMLInputElement>('#forces')!
const vectors = document.querySelector<HTMLCanvasElement>('#vectors')!
function updateForces() {
  const hidden = !forces.checked || cameraMode === 'pilot' || flight.status === 'crashed'
  if (vectors.hidden !== hidden) vectors.hidden = hidden
  if (!hidden && !el('hud').hidden) drawForces(vectors, flight, world.vp)
}
forces.onchange = updateForces

function render() {
  updateCursor()
  world.draw(
    flight,
    cameraMode,
    time,
    terrain,
    impactTime,
    reduction === scales.length - 1,
  )
  updateForces()
  updateAudio()
  const route = waypoint && navigation(flight, waypoint, atlas.frame)
  instruments(flight, terrain, route?.turn)
  readout('destination', route?.label ?? '')
  readout('runways', route?.runways ?? '')
  el('takeoff').hidden = flight.status !== 'landed'
  el('brake').hidden = flight.status !== 'landed' || (flight.speed < 1 && !input.brake)
  el('auto').hidden = flight.status === 'landed'
  readout(
    'mode',
    flight.guided ? 'Guided flight' : flight.status === 'landed' ? 'Landed' : 'Manual flight',
  )
  el('hint').hidden =
    flight.status !== 'flying' ||
    (!flight.guided && cameraMode !== 'cinematic') ||
    flight.stallWarning > 0.5
  readout(
    'notice',
    flight.status === 'landed'
      ? flight.speed >= flight.takeoffSpeed && flight.throttle > 0.2
        ? 'Pull back to take off'
        : 'Add power · Pull back at ' + takeoffTarget(flight.takeoffSpeed)
      : flight.stall
        ? 'Stall · Lower nose and add power'
        : flight.stallWarning > 0.5
          ? 'Near stall · Ease off and add power'
          : !flight.guided
            ? flight.approachHint
            : '',
  )
  el('crash').hidden = flight.status !== 'crashed' || impactTime < 1
  if (flight.status === 'crashed') {
    el('notice').textContent = ''
    el('mode').textContent = 'Crashed'
    el('hint').hidden = true
    el('reason').textContent = [flight.reason, speedKmh(flight.speed) + ' km/h', flight.impactDetail]
      .filter(Boolean)
      .join(' · ')
    el('hud').hidden = false
  }
}
function pause(value: boolean) {
  paused = value && flight?.status !== 'crashed'
  updateCursor()
  updateAudio()
  el('resume').hidden = !paused || panel.open
  el('pause').setAttribute('aria-label', paused ? 'Resume' : 'Pause')
  el('pause').title = paused ? 'Resume (Space)' : 'Pause (Space)'
  el('pauseIcon').setAttribute('d', paused ? 'M6 4v16l13-8z' : 'M6 4h4v16H6zm8 0h4v16h-4z')
  release()
}
function restart() {
  if (busy) return
  launch().catch(error)
}
function resetControls() {
  aircraftSelect.value = kind
  el('airframe').textContent = flight.profile.name + ' ▾'
  el('landing-help').textContent =
    flight.profile.name +
    ' · Aim for ' +
    speedKmh(flight.landingSpeed) +
    ' km/h or less. Match the slope and ease the descent below 3.2 m/s. ' +
    'Reduce power and brake after touchdown. Pull up above ' +
    takeoffTarget(flight.takeoffSpeed) +
    ' to take off.'
  locationSelect.value = startPoint
  time = 0
  world.trails.reset()
  impactTime = 0
  pause(false)
  render()
}
function toggleGuide() {
  if (flight.status !== 'flying') return
  release()
  flight.guided = !flight.guided
  if (flight.guided) flight.destination = waypoint?.unit
  render()
}
const nextCamera = {
  chase: 'horizon',
  horizon: 'tail',
  tail: 'pilot',
  pilot: 'cinematic',
  cinematic: 'chase',
} as const
function cycleCamera() {
  cameraMode = nextCamera[cameraMode]
  el('camera').title = 'Switch to ' + nextCamera[cameraMode] + ' camera (V)'
  el('cinematic-hint').hidden = cameraMode !== 'cinematic'
  el('flight-hint').hidden = cameraMode === 'cinematic'
  render()
}
async function fullscreen() {
  if (document.fullscreenElement) await document.exitFullscreen()
  else await document.documentElement.requestFullscreen()
}
el('pause').onclick = () => pause(!paused)
el('resume').onclick = () => pause(false)
el('camera').onclick = cycleCamera
el('gear').onclick = () => {
  if (flightActive()) flight.toggleGear()
}
el('auto').onclick = toggleGuide
el('screen').hidden = !document.fullscreenEnabled
el('screen').onclick = () => fullscreen().catch(() => (el('screen').hidden = true))
el('airframe').onclick = () => {
  el('settings').click()
  aircraftSelect.focus()
}
function syncTerrainSettings() {
  seed.valueAsNumber = currentSeed
  drops.valueAsNumber = currentDrops
  updateRainfall()
}
el('settings').onclick = () => {
  syncTerrainSettings()
  release()
  locationSelect.value = startPoint
  aircraftSelect.value = kind
  mixing = false
  panel.showModal()
  updateCursor()
  updateAudio()
  el('resume').hidden = true
}
panel.onclose = () => pause(paused)
panel.onclick = (e) => {
  const bounds = panel.getBoundingClientRect()
  if (
    e.target === panel &&
    (e.clientX < bounds.left ||
      e.clientX > bounds.right ||
      e.clientY < bounds.top ||
      e.clientY > bounds.bottom)
  )
    panel.close()
}
function fly(point: Start) {
  if (point === 'approach') {
    const { x, z } = position()
    const field = terrain.airports.nearest(x, z, minimumRunway(kind))
    home = frameAt(direction(atlas.frame, field.x, field.z))
  } else if (point !== startPoint || point !== 'runway') home = chooseStart(point)
  startPoint = point
  panel.close()
  enableAudio()
  restart()
}
el('fly').onclick = () => {
  kind = aircraftSelect.value as Kind
  fly(locationSelect.value as Start)
}
el('again').onclick = restart
el('close').onclick = () => panel.close()
el('restart').onclick = () => {
  panel.close()
  restart()
}
el('random').onclick = () => (seed.valueAsNumber = randomSeed())
function updateRainfall() {
  el('rainfall').textContent = drops.valueAsNumber.toLocaleString('en-US') + ' drops'
}
drops.oninput = updateRainfall
el('apply').onclick = () => {
  if (!seed.value || !seed.reportValidity()) return
  startPoint = locationSelect.value as Start
  kind = aircraftSelect.value as Kind
  panel.close()
  currentSeed = seed.valueAsNumber
  currentDrops = drops.valueAsNumber
  generate().catch(error)
}

const position = () => ({ x: flight.x + flight.originX, z: flight.z + flight.originZ })

const map = planner((action, unit) => {
  last = performance.now()
  flightFrame = requestAnimationFrame(tick)
  if (!action) return render()
  if (action === 'clear') {
    flight.destination = waypoint = undefined
  } else if (action === 'waypoint') {
    const point = project(atlas.frame, unit)
    const field = terrain.airports.at(point.x, point.z)
    const airport = field && Math.hypot(point.x - field.x, point.z - field.z) < 1 ? field : undefined
    waypoint = { ...point, unit, airport }
    flight.destination = unit
  } else {
    home = frameAt(unit)
    startPoint = action === 'takeoff' ? 'runway' : action === 'approach' ? 'approach' : 'globe'
    if (startPoint === 'globe') {
      selection = home
      el('custom-start').hidden = false
    }
    enableAudio()
    restart()
    return
  }
  render()
})

function openMap() {
  if (busy || panel.open || map.active) return
  release()
  const { x, z } = position()
  map.open({
    planet: atlas.planet,
    minRunway: minimumRunway(kind),
    aircraft: direction(atlas.frame, x, z),
    heading: flight.trueHeading,
    destination: waypoint?.unit,
  })
  cancelAnimationFrame(flightFrame)
  updateAudio()
  updateCursor()
  countFrame(0, false)
}
el('open-map').onclick = el('map-button').onclick = openMap

const keys = new Set<string>()
const brake = el('brake')
brake.onpointerdown = (e) => {
  brake.setPointerCapture(e.pointerId)
  keys.add('Brake')
  controls()
}
brake.onlostpointercapture = () => {
  keys.delete('Brake')
  controls()
}
let pointer: number | undefined,
  originX = 0,
  originY = 0
function release() {
  input.brake = false
  keys.clear()
  pointer = undefined
  input.bank = input.pitch = input.throttle = input.yaw = 0
}
function controls() {
  const pressed = (...codes: string[]) => Number(codes.some((code) => keys.has(code)))
  if (pointer === undefined) {
    input.bank = pressed('KeyD', 'ArrowRight', 'Numpad6') - pressed('KeyA', 'ArrowLeft', 'Numpad4')
    input.pitch = pressed('KeyS', 'ArrowDown', 'Numpad5') - pressed('KeyW', 'ArrowUp', 'Numpad8')
  }
  input.brake = keys.has('KeyB') || keys.has('Numpad0') || keys.has('Brake')
  input.yaw = pressed('KeyE', 'Numpad9') - pressed('KeyQ', 'Numpad7')
  input.throttle =
    pressed('ShiftLeft', 'ShiftRight', 'Equal', 'NumpadAdd') -
    pressed('ControlLeft', 'ControlRight', 'Minus', 'NumpadSubtract')
}
window.addEventListener('keydown', (e) => {
  if (busy || panel.open || map.active || e.metaKey || e.altKey) return
  const numpad = /^Numpad([0456789]|Add|Subtract)$/.test(e.code)
  const flightKey = numpad || /^(Key[WASDQEBZX]|Arrow.*|(Shift|Control)(Left|Right))$/.test(e.code)
  if (e.ctrlKey) {
    if (!flightKey || !flightActive()) return
    e.preventDefault()
  }
  if (e.code === 'KeyT') {
    if (!e.repeat) el('sound').click()
    return
  }
  // With Num Lock off, keypad keys can also navigate the page or move the throttle slider.
  if (numpad || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault()
  if (e.repeat || (flightKey && !flightActive())) return
  if (flightKey || e.code === 'Minus' || e.code === 'Equal') enableAudio()
  switch (e.code) {
    case 'KeyZ':
    case 'KeyX':
      flight.throttle = e.code === 'KeyZ' ? 1 : 0
      break
    case 'Digit1':
    case 'Digit2':
    case 'Digit3':
      kind = e.code === 'Digit1' ? 'cub' : e.code === 'Digit2' ? 'blackbird' : 'raptor'
      fly(startPoint)
      break
    case 'KeyO':
      toggleLayer()
      break
    case 'BracketLeft':
      cycleLayer(-1)
      break
    case 'BracketRight':
      cycleLayer(1)
      break
    case 'KeyC':
    case 'KeyN':
    case 'KeyM':
      openMap()
      break
    case 'KeyL':
      fly('approach')
      break
    case 'Space':
      pause(!paused)
      break
    case 'KeyV':
      cycleCamera()
      break
    case 'KeyI':
      forces.click()
      break
    case 'KeyH':
      el('hud').hidden = !el('hud').hidden
      updateForces()
      break
    case 'KeyR':
      restart()
      break
    case 'KeyG':
      el('gear').click()
      break
    case 'KeyP':
      toggleGuide()
      break
    case 'KeyF':
      el('screen').click()
      break
    case 'Escape':
      el('hud').hidden = false
      updateForces()
      break
    default:
      keys.add(e.code)
      controls()
  }
})
window.addEventListener('keyup', (e) => {
  keys.delete(e.code)
  controls()
})
window.addEventListener('blur', () => {
  release()
  unlock()
})
scene.addEventListener(
  'wheel',
  (e) => {
    if (!flightActive()) return
    e.preventDefault()
    if (cameraMode !== 'pilot' && cameraMode !== 'cinematic') world.camera.zoom(wheelZoom(e, scene.clientHeight))
  },
  { passive: false },
)
scene.onpointerdown = (e) => {
  if (map.active || busy || paused || pointer !== undefined) return
  enableAudio()
  if (e.pointerType === 'mouse') {
    if (e.button !== 0 || !flightActive() || document.pointerLockElement) return
    scene.setPointerCapture(e.pointerId)
    if (canLock) {
      ignoreWarp()
      scene.requestPointerLock()?.catch(() => mouseHelp(false))
    }
    return
  }
  pointer = e.pointerId
  originX = e.clientX
  originY = e.clientY
  scene.setPointerCapture(pointer)
}
// Locked browsers send relative mouse events even with a stationary pointer.
scene.onmousemove = (e) => {
  if (recentering || !flightActive() || cameraMode === 'cinematic') return
  if (!e.movementX && !e.movementY) return
  const sensitivity = Math.PI / Math.max(300, innerWidth * 0.46)
  world.camera.look(e.movementX * sensitivity, e.movementY * sensitivity)
}
scene.onpointermove = (e) => {
  if (e.pointerId !== pointer || flight.status === 'crashed') return
  const distance = Math.min(110, innerWidth * 0.22)
  input.bank = clamp((e.clientX - originX) / distance, -1, 1)
  input.pitch = clamp((e.clientY - originY) / distance, -1, 1)
}
scene.onlostpointercapture = (e) => {
  if (e.pointerId === pointer) {
    pointer = undefined
    controls()
  }
}
let canReadGamepads = !!navigator.getGamepads
function readStick(dt: number) {
  if (!canReadGamepads) return input
  let pad: Gamepad | null | undefined
  try {
    pad = navigator.getGamepads().find((g) => g?.mapping === 'standard')
  } catch {
    // Embedded browsers can disable gamepads through Permissions Policy.
    canReadGamepads = false
    return input
  }
  if (!pad) return input
  const axis = (v: number) => Math.sign(v) * clamp((Math.abs(v) - 0.13) / 0.87)
  if (cameraMode === 'horizon') {
    const x = axis(pad.axes[2] ?? 0),
      y = axis(pad.axes[3] ?? 0)
    if (x || y) world.camera.look(x * Math.PI * dt, y * Math.PI * dt)
  }
  const bank = axis(pad.axes[0]),
    pitch = axis(pad.axes[1])
  const yaw = pad.buttons[5].value - pad.buttons[4].value
  const throttle = pad.buttons[7].value - pad.buttons[6].value
  if (!audio && (bank || pitch || yaw || throttle)) enableAudio()
  return {
    bank: input.bank || bank,
    pitch: input.pitch || pitch,
    yaw: input.yaw || yaw,
    throttle: input.throttle || throttle,
    brake: input.brake || pad.buttons[0].pressed,
  }
}
const fps = el('fps')
// Adapt only the landscape, leaving the aircraft and instruments sharp.
// Back off after recurring misses, then require sustained smooth flight
// before trying a higher resolution again.
const outputPixels = 3840 * 2160
const movingPixels = 2_160_000
const scales = [1, 0.8, 0.6, 0.54]
let reduction = 0
let stableSince = 0
let misses = 0
let probeAt = 0
let late = 0
function reduceScenery() {
  reduction++
  stableSince = misses = late = 0
  resize()
}
let sampleStart = 0
let frames = 0
function countFrame(now: number, drawing: boolean) {
  if (!drawing) {
    if (sampleStart) fps.textContent = '0 FPS'
    frames = sampleStart = misses = stableSince = probeAt = late = 0
  } else if (!sampleStart) sampleStart = now
  else {
    // Allow normal browser buffering. A second late marker confirms
    // persistent pressure before stepping down the terrain detail.
    if (reduction < scales.length - 1 && now >= probeAt) {
      probeAt = now + 110
      late = world.gpuBehind() ? late + 1 : 0
      if (late >= 2) reduceScenery()
    }
    frames++
    const elapsed = now - sampleStart
    if (elapsed < 500) return
    const rate = (frames * 1000) / elapsed
    fps.textContent = Math.round(rate) + ' FPS'
    if (rate < 59) {
      stableSince = 0
      misses++
    } else {
      misses = 0
      if (!stableSince) stableSince = now
    }
    if (misses >= 2 && reduction < scales.length - 1) {
      reduceScenery()
    } else if (reduction > 0 && stableSince && now - stableSince > 20000) {
      reduction--
      stableSince = now
      resize()
    }
    sampleStart = now
    frames = 0
  }
}
document.addEventListener('visibilitychange', () => countFrame(0, false))

let last = 0, flightFrame = 0
function tick(now: number) {
  const delta = Math.min(0.08, (now - last) / 1000)
  last = now
  const impactDuration = 2.4
  const playing = flight.status === 'crashed' ? impactTime < impactDuration : !paused
  countFrame(now, !busy && !panel.open && playing)
  if (panel.open && mixing) updateAudio()
  if (!busy && !paused && !panel.open && flight.status !== 'crashed' && delta > 0) {
    stream()
    advanceRain(delta)
    advanceChart()
    const steps = Math.ceil(delta * 120)
    const stick = readStick(delta)
    const dt = delta / steps
    for (let i = 0; i < steps; i++) {
      flight.advance(terrain, dt, stick)
      time += dt
      world.trails.record(flight, time)
    }
    render()
  }
  if (!busy && !panel.open && flight.status === 'crashed' && impactTime < impactDuration) {
    impactTime += delta
    render()
  }
  flightFrame = requestAnimationFrame(tick)
}
function resize() {
  const { clientWidth: width, clientHeight: height } = scene
  // Limit the output buffer to a 4K pixel budget on very large displays.
  const pixels = Math.max(1, width * height)
  const output = Math.min(devicePixelRatio, Math.sqrt(outputPixels / pixels))
  const scale = scales[reduction]
  const ratio = scale * Math.min(devicePixelRatio, Math.sqrt(movingPixels / pixels))
  const w = Math.max(1, Math.round(width * output)),
    h = Math.max(1, Math.round(height * output))
  if (scene.width !== w) scene.width = w
  if (scene.height !== h) scene.height = h
  world.resize(Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio)))
}
async function start() {
  const gl = scene.getContext('webgl2', { antialias: false, alpha: false, depth: false })
  if (!gl) throw Error('This flight needs WebGL 2. Enable hardware acceleration and reload.')
  world = renderer(gl)
  resize()
  window.addEventListener('resize', () => {
    resize()
    if (!busy && !map.active) render()
  })
  await generate()
  // Synthesize while the GPU finishes the first draw. Only a user gesture
  // should open the audio device.
  if (window.AudioContext && window.AudioBuffer) sounds = flightSounds()
  // The first real draw may compile GPU pipelines lazily. Leave the
  // loading screen up until that frame is ready and start the clock there.
  const firstFrame = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
  if (firstFrame) {
    busy = true
    el('loading').hidden = false
    el('status').textContent = 'Preparing first frame…'
    gl.flush()
    do {
      last = await frame()
    } while (gl.clientWaitSync(firstFrame, 0, 0) === gl.TIMEOUT_EXPIRED)
    gl.deleteSync(firstFrame)
    busy = false
    el('loading').hidden = true
  }
  flightFrame = requestAnimationFrame(tick)
}
start().catch(error)
