import { contact, generatePlanet, velocity, type Planet } from './geology.ts'
import { globe, orientation, unproject } from './globe.ts'
import { clamp } from './noise.ts'
import { cellAt, radius } from './sphere.ts'

const canvas = document.querySelector<HTMLCanvasElement>('#planet')!
const marks = document.querySelector<HTMLCanvasElement>('#marks')!
const ctx = marks.getContext('2d')!
const seed = document.querySelector<HTMLInputElement>('#seed')!
const features = document.querySelector<HTMLSelectElement>('#features')!
const status = document.getElementById('status')!
const buttons = [...document.querySelectorAll<HTMLButtonElement>('#layers button')]
const faults = document.querySelector<HTMLInputElement>('#faults')!
const arrows = document.querySelector<HTMLInputElement>('#arrows')!
const grid = document.querySelector<HTMLInputElement>('#grid')!
const before = document.querySelector<HTMLInputElement>('#before')!
const clear = document.getElementById('clear')!
const descriptions = [
  'Mountain belts rise where continents meet. Rivers cut valleys into the uplifted rock.',
  'Height above sea level and depth below it, including submerged ridges and trenches.',
  'Each color marks one rotating plate. Longer arrows show faster projected motion.',
  'Buoyant continental crust can extend offshore. A single plate can carry both kinds of crust.',
  'Vertical change from plate interactions alone. Compare with elevation to see what broke the surface.',
  'Brighter channels collect water from more land. Flow and slope control how deeply each valley is cut.',
]
const names = [
  'Plate interior', 'Continental collision', 'Coastal subduction', 'Island arc',
  'Continental rift', 'Spreading ridge', 'Transform fault', 'River mouth', 'Lake',
]
const river = 7, lake = 8
const explanations = [
  'Far from active margins, inherited crust and weathering account for most of the relief.',
  'Two continental margins push together. The crust thickens into a broad mountain belt.',
  'Oceanic crust sinks at the trench. A range rises behind it on the overriding continent.',
  'One oceanic plate dives beneath another. Peaks on the upper plate can emerge as islands.',
  'The plates pull apart, lowering the valley floor between two raised shoulders.',
  'The plates pull apart. Young oceanic crust stands higher than the older seafloor around it.',
  'The plates slide past each other. Sideways motion alone adds no height in this model.',
  'Runoff from the whole catchment passes through this cell on its way to the sea.',
  'Water collects in a depression until it can spill across the lowest pass.',
]
const keys = [
  [],
  [['#28649a', 'Ocean'], ['#57a268', 'Sea level'], ['#dbbf71', '1 km'], ['#bd6339', '2.5 km'], ['#fff', '5 km+']],
  [],
  [['#315f8a', 'Oceanic'], ['#e3a459', 'Continental']],
  [['#38ceff', 'Sinking'], ['#71787c', 'Stable'], ['#ed502a', 'Uplift'], ['#ffe793', 'High uplift']],
  [['#3892ac', 'Tributary'], ['#8eeeff', 'Major channel'], ['#307acf', 'Lake']],
]
const boundaries = [['#ff5440', 'Converging'], ['#38f0ff', 'Diverging'], ['#ffd138', 'Sliding']]
const format = (n: number) => (Math.round(n) || 0).toLocaleString('en-US')
const metres = (h: number) => format(h) + ' m'
const degrees = (a: number) => (Math.abs(a) * 180 / Math.PI).toFixed(1) + '°'
const home = { lon: 2.45, lat: 0.055, zoom: 1 }
const camera = { ...home }
let world: Planet
let renderer: ReturnType<typeof globe>
let layer = 0, selected = -1, scale = 1, frame = orientation(camera.lon, camera.lat)
let sites: number[] = []
let streams: number[] = []
let stats: string[][] = [], initial: string[][] = []
let overlays = { faults: false, arrows: false }

function statistics(height: Float32Array, lakes?: Float32Array) {
  let land = 0, peak = 0, deepest = 0
  for (let i = 0; i < height.length; i++) {
    if (height[i] > 0 && !lakes?.[i]) land += world.grid.area[i]
    peak = Math.max(peak, height[i])
    deepest = Math.min(deepest, height[i])
  }
  return [
    ['Plates', String(world.plates.length)],
    ['Land area', format(land) + ' km²'],
    ['Highest peak', metres(peak)],
    ['Deepest point', metres(deepest)],
  ]
}

function summarize() {
  const { height, base, kind, distance, flow, uplift, shear, lakeDepth, receiver } = world
  initial = statistics(base)
  stats = statistics(height, lakeDepth)
  sites = new Array(names.length).fill(-1)
  const best = sites.map(() => 0)
  streams = []
  function consider(index: number, i: number, score: number) {
    if (score <= best[index]) return
    best[index] = score
    sites[index] = i
  }
  for (let i = 0; i < height.length; i++) {
    if (height[i] > 0) {
      if (flow[i] > 28 && lakeDepth[i] < 1) streams.push(i)
      if (height[receiver[i]] <= 0) consider(river, i, flow[i])
      consider(lake, i, lakeDepth[i] * Math.log1p(flow[i]))
    }
    const k = kind[i]
    if (k === contact.transform && distance[i] < 1.5) consider(k, i, shear[i])
    if (k === contact.rift && base[i] > 0) consider(k, i, -uplift[i])
    if (k === contact.ridge && base[i] < -2500 && height[i] < 0 && distance[i] < 2) consider(k, i, uplift[i])
    if (k === contact.arc && base[i] < -2500) consider(k, i, Math.min(height[i], uplift[i]))
    if (k === contact.collision || k === contact.subduction) consider(k, i, Math.min(height[i], uplift[i]))
  }
  features.length = 1
  sites.forEach((site, i) => {
    if (site !== -1) features.add(new Option(names[i], String(i)))
  })
}

function inspect(i: number) {
  if (!world) return
  selected = i
  const { grid: { x, y, z }, plate, kind, height, crust, uplift, erosion, base, flow } = world
  clear.hidden = i < 0
  const name = document.getElementById('site')!
  const location = document.getElementById('location')!
  let values = before.checked ? initial : stats
  let description = descriptions[layer]
  if (i < 0) {
    name.textContent = before.checked ? 'Initial terrain' : 'Planet overview'
    location.textContent = radius + ' km radius · ' + format(radius * 2 * Math.PI) + ' km around'
  } else {
    const feature = i === sites[river] ? river
      : world.lakeDepth[i] >= 1 ? lake
      : Math.abs(uplift[i]) > 50 || world.distance[i] < 5 ? kind[i] : contact.interior
    name.textContent = names[feature]
    description = explanations[feature]
    location.textContent = degrees(Math.asin(y[i])) + (y[i] < 0 ? ' S' : ' N') + '  ·  '
      + degrees(Math.atan2(x[i], z[i])) + (x[i] < 0 ? ' W' : ' E')
    values = [
      ['Plate ' + (plate[i] + 1), crust[i] > 0.5 ? 'Continental' : 'Oceanic'],
      ['Initial height', metres(base[i])],
      ['Tectonics', (uplift[i] >= 0.5 ? '+' : '') + metres(uplift[i])],
      ['Erosion', metres(-erosion[i])],
      ['Final height', metres(height[i])],
    ]
    if (world.lakeDepth[i] >= 1) values.push(['Lake depth', metres(world.lakeDepth[i])])
    if (height[i] > 0) values.push(['Catchment', format(flow[i]) + ' km²'])
  }
  document.getElementById('description')!.textContent = before.checked
    ? 'Inherited crust and local relief, before the plates reshape the terrain and runoff cuts channels.'
    : description
  document.getElementById('values')!.replaceChildren(...values.flatMap(([label, value]) => {
    const term = document.createElement('dt'), data = document.createElement('dd')
    term.textContent = label
    data.textContent = value
    return [term, data]
  }))
  draw()
}

// Comparisons temporarily show the original surface (or bathymetry) in
// exactly the same camera pose, then restore the selected diagnostic.
function visibleLayer() {
  return before.checked && layer !== 1 ? 0 : layer
}

function updateLayers() {
  buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === visibleLayer())))
  document.getElementById('title')!.textContent = before.checked ? 'Initial terrain' : buttons[layer].querySelector('span')!.textContent
  const key = [...keys[visibleLayer()], ...(faults.checked ? boundaries : [])]
  document.getElementById('legend')!.replaceChildren(...key.map(([color, label]) => {
    const item = document.createElement('span'), line = document.createElement('i')
    line.style.background = color
    item.append(line, label)
    return item
  }))
  inspect(selected)
}

function choose(i: number, boundaries?: boolean) {
  if (layer !== 2 && i === 2) {
    overlays = { faults: faults.checked, arrows: arrows.checked }
    faults.checked = arrows.checked = true
  } else if (layer === 2 && i !== 2) {
    faults.checked = overlays.faults
    arrows.checked = overlays.arrows
  }
  if (boundaries !== undefined) faults.checked = boundaries
  layer = i
  before.checked = false
  updateLayers()
}

function project(i: number, offset: number) {
  const { x, y, z } = world.grid
  return frame[offset] * x[i] + frame[offset + 1] * y[i] + frame[offset + 2] * z[i]
}

function at(x: number, y: number) {
  return unproject(frame, (x - canvas.clientWidth / 2) / scale, (canvas.clientHeight / 2 - y) / scale)
}

function vectors() {
  const step = canvas.clientWidth > 700 ? 70 : 51
  ctx.lineWidth = 1.7
  ctx.lineJoin = 'round'
  ctx.beginPath()
  for (let y = step / 2; y < canvas.clientHeight; y += step) {
    for (let x = step / 2; x < canvas.clientWidth; x += step) {
      const p = at(x, y)
      if (!p) continue
      const a = world.plate[cellAt(world.grid.size, ...p)]
      const [u, v, w] = velocity(world.plates[a].rotation, ...p)
      const dx = (u * frame[0] + v * frame[1] + w * frame[2]) * step * 0.43
      const dy = -(u * frame[3] + v * frame[4] + w * frame[5]) * step * 0.43
      const length = Math.hypot(dx, dy)
      if (length < 4) continue
      const r = Math.min(0.45, 6 / length)
      const tx = x + dx / 2, ty = y + dy / 2
      ctx.moveTo(x - dx / 2, y - dy / 2)
      ctx.lineTo(tx, ty)
      ctx.moveTo(tx - (dx + dy * 0.6) * r, ty - (dy - dx * 0.6) * r)
      ctx.lineTo(tx, ty)
      ctx.lineTo(tx - (dx - dy * 0.6) * r, ty - (dy + dx * 0.6) * r)
    }
  }
  ctx.strokeStyle = '#10141b99'
  ctx.lineWidth = 3.5
  ctx.stroke()
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 1.5
  ctx.stroke()
}

function draw() {
  if (!world || !canvas.clientWidth) return
  const { clientWidth: width, clientHeight: height } = canvas
  const ratio = canvas.width / width
  scale = Math.min(width * 0.466, height * 0.416) * camera.zoom
  frame = orientation(camera.lon, camera.lat)
  renderer.draw({ frame, scale: scale * ratio, layer: visibleLayer(), faults: faults.checked, before: before.checked, grid: grid.checked })
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, width, height)
  const screenX = (i: number) => width / 2 + scale * project(i, 0)
  const screenY = (i: number) => height / 2 - scale * project(i, 3)
  if (visibleLayer() === 5) {
    ctx.beginPath()
    for (const i of streams) {
      const j = world.receiver[i]
      if (j < 0 || project(i, 6) < 0 || project(j, 6) < 0) continue
      ctx.moveTo(screenX(i), screenY(i))
      ctx.lineTo(screenX(j), screenY(j))
    }
    ctx.lineWidth = 1.1
    ctx.strokeStyle = '#8eeeff'
    ctx.stroke()
  }
  if (arrows.checked) vectors()
  if (selected !== -1 && project(selected, 6) > 0) {
    ctx.beginPath()
    ctx.arc(screenX(selected), screenY(selected), 7, 0, Math.PI * 2)
    ctx.lineWidth = 5
    ctx.strokeStyle = '#0a0d13ce'
    ctx.stroke()
    ctx.lineWidth = 2.5
    ctx.strokeStyle = '#ffca44'
    ctx.stroke()
  }
}

function resize() {
  const ratio = Math.min(2, window.devicePixelRatio)
  canvas.width = marks.width = Math.round(canvas.clientWidth * ratio)
  canvas.height = marks.height = Math.round(canvas.clientHeight * ratio)
  draw()
}

function turn(dx: number, dy: number) {
  camera.lon -= dx / scale
  camera.lat = clamp(camera.lat + dy / scale, -Math.PI / 2, Math.PI / 2)
  draw()
}
const maxZoom = 6
function zoom(factor: number) {
  camera.zoom = clamp(camera.zoom * factor, 0.78, maxZoom)
  draw()
}
function reset() {
  Object.assign(camera, home)
  inspect(-1)
}
const pointers = new Map<number, { x: number, y: number }>()
let moved = 0
canvas.onpointerdown = e => {
  if (!world) return
  canvas.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY })
  moved = pointers.size > 1 ? 10 : 0
}
canvas.onpointermove = e => {
  const p = pointers.get(e.pointerId)
  if (!p) return
  const dx = e.offsetX - p.x, dy = e.offsetY - p.y
  moved += Math.hypot(dx, dy)
  if (pointers.size === 1) turn(dx, dy)
  else {
    const q = [...pointers.values()].find(r => r !== p)!
    const prev = Math.hypot(q.x - p.x, q.y - p.y)
    if (prev > 0) zoom(Math.hypot(q.x - e.offsetX, q.y - e.offsetY) / prev)
  }
  p.x = e.offsetX
  p.y = e.offsetY
}
canvas.onpointerup = e => {
  if (!pointers.delete(e.pointerId) || moved > 5) return
  const p = at(e.offsetX, e.offsetY)
  inspect(p ? cellAt(world.grid.size, ...p) : -1)
}
canvas.onpointercancel = e => pointers.delete(e.pointerId)
canvas.onwheel = e => {
  e.preventDefault()
  const factor = Math.exp(-clamp(e.deltaY * (e.deltaMode ? 0.05 : 0.0016), -0.5, 0.5))
  const p = at(e.offsetX, e.offsetY)
  // Keep the point under the pointer fixed on zoom-in by solving the
  // inverse projection for the new camera latitude and longitude.
  if (p && factor > 1 && camera.zoom < maxZoom) {
    const next = scale * Math.min(factor, maxZoom / camera.zoom)
    const u = (e.offsetX - canvas.clientWidth / 2) / next
    const v = (canvas.clientHeight / 2 - e.offsetY) / next
    const w = Math.sqrt(Math.max(0, 1 - u * u - v * v))
    const lat = Math.asin(clamp(p[1] / Math.hypot(v, w), -1, 1)) - Math.atan2(v, w)
    camera.lat = clamp(lat, -Math.PI / 2, Math.PI / 2)
    camera.lon = Math.atan2(p[0], p[2]) - Math.atan2(u, w * Math.cos(camera.lat) - v * Math.sin(camera.lat))
  }
  zoom(factor)
}
buttons.forEach((b, i) => b.onclick = () => choose(i))
for (const input of [faults, arrows, grid, before]) input.onchange = updateLayers
features.onchange = () => {
  if (!features.value) return
  const index = Number(features.value), i = sites[index]
  const { x, y, z } = world.grid
  camera.lon = Math.atan2(x[i], z[i])
  camera.lat = Math.asin(y[i])
  camera.zoom = 2.5
  selected = i
  const water = index === river || index === lake
  choose(water ? 5 : index === contact.transform ? 2 : index === contact.arc ? 0 : 4, !water)
  features.value = ''
  canvas.focus({ preventScroll: true })
}
clear.onclick = () => inspect(-1)
document.getElementById('fit')!.onclick = reset
document.getElementById('in')!.onclick = () => zoom(1.3)
document.getElementById('out')!.onclick = () => zoom(1 / 1.3)
document.onkeydown = e => {
  if (!world || e.target === seed || (e.target === features && e.key.startsWith('Arrow'))) return
  const key = e.key
  if (e.altKey || e.ctrlKey || e.metaKey) return
  if (/^[1-6]$/.test(key)) choose(Number(key) - 1)
  else if (key === 'Escape') inspect(-1)
  else if (key === 'r' || key === 'R') reset()
  else if (key === '+' || key === '=') zoom(1.25)
  else if (key === '-') zoom(0.8)
  else if (key === 'ArrowUp') turn(0, 28)
  else if (key === 'ArrowDown') turn(0, -28)
  else if (key === 'ArrowLeft') turn(28, 0)
  else if (key === 'ArrowRight') turn(-28, 0)
  else return
  e.preventDefault()
}

let pending = 0
function generate(value: number) {
  const ticket = ++pending
  seed.value = String(value)
  status.textContent = 'Generating planet…'
  status.hidden = false
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (ticket !== pending) return
    try {
      renderer ??= globe(canvas)
      world = generatePlanet(value, world?.grid)
      renderer.upload(world)
      summarize()
      selected = -1
      Object.assign(camera, home)
      updateLayers()
      status.hidden = true
    } catch (e) {
      status.textContent = e instanceof Error ? e.message : 'Planet generation failed'
      console.error(e)
    }
  }))
}
seed.onkeydown = e => {
  if (e.key === 'Enter') seed.blur()
}
seed.onchange = () => {
  if (/^\d+$/.test(seed.value)) generate(Number(seed.value))
  else seed.value = String(world?.seed ?? 458)
}
document.getElementById('generate')!.onclick = () => generate(Math.floor(Math.random() * 1_000_000))
new ResizeObserver(resize).observe(canvas)
generate(Number(seed.value))
