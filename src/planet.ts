import { generations } from './civilisation.ts'
import { aviation, countries, destinations, drawSociety, migration, readSociety, societyLayers } from './societyMap.ts'
import { velocity } from './deformation.ts'
import { landmarks, names, river, lake, plain, fjord, plateau, steppe, folds, limestone, meander, alpine, summit, hills, dunes, volcano, ice } from './landmarks.ts'
import { iceCover } from './ice.ts'
import { channelProjection } from './riverSurface.ts'
import { contact, generatePlanet, rock, rockTypes, type Planet, type Vector } from './geology.ts'
import { globe, layerKeys, orientation, unproject } from './globe.ts'
import { closest, detailOpacity, orbitalSpan, pitchFor, rad, viewingAngles, zoomCenter } from './planetCamera.ts'
import { clamp, smooth } from './noise.ts'
import { cellAt, radius } from './sphere.ts'

const canvas = document.querySelector<HTMLCanvasElement>('#planet')!
const marks = document.querySelector<HTMLCanvasElement>('#marks')!
const ctx = marks.getContext('2d')!
const seed = document.querySelector<HTMLInputElement>('#seed')!
const features = document.querySelector<HTMLSelectElement>('#features')!
const status = document.getElementById('status')!
const layers = document.getElementById('layers')!
const switches = document.getElementById('switches')!
const society = document.getElementById('society')!
const land = document.getElementById('land')!
const people = document.getElementById('people')!
const timeline = document.getElementById('history')!
const generation = document.querySelector<HTMLInputElement>('#generation')!
const play = document.getElementById('play')!
generation.max = String(generations)
generation.value = String(generations)
const icons = [
  'M5 22V3l5 2 6-2 5 2v10l-5-2-6 2-5-2',
  'M4 8h16l-5-5m5 13H4l5 5',
  'M4 18c0-15 16 3 16-13m-5 3 5-4 2 6M2 19h4v3H2z',
  'M10 3h4v4h-4zM2 17h5v4H2zm15 0h5v4h-5zM12 7v5H4v5m8-5h8v5',
  'M4 20 17 7M7 17C2 4 14 7 21 3c-1 9-1 17-14 14Z',
  'M4 3h13l5 6-10 12L2 9l2-6M2 9h20M8 3 6 9l6 12 5-12-4-6',
  'M8 3h8v18H8zM12 5v2m0 4v2m0 4v2',
]
societyLayers.forEach((name, i) => {
  const button = document.createElement('button')
  button.innerHTML = '<svg viewBox="0 0 24 24"><path d="' + icons[i] + '"/></svg><span>' + name + '</span>'
  society.append(button)
})
const buttons = [...document.querySelectorAll<HTMLButtonElement>('#layers button, #society button')]
const epoch = () => layer === migration ? generation.valueAsNumber : generations
let hitMarker: ReturnType<typeof drawSociety> | undefined
let timer = 0

function playback(active: boolean) {
  clearInterval(timer)
  const label = active ? 'Pause migration' : 'Play migration'
  play.setAttribute('aria-label', label)
  play.title = label
  play.querySelector('path')!.setAttribute('d', active ? 'M8 5v14m8-14v14' : 'M6 4l13 8L6 20z')
  timer = active ? window.setInterval(() => {
    generation.stepUp()
    if (epoch() === generations) playback(false)
    inspect(selected)
  }, 120) : 0
}
play.onclick = () => {
  if (!timer && epoch() === generations) generation.value = '1'
  playback(!timer)
  inspect(selected)
}
generation.min = '1'
generation.oninput = () => { playback(false); inspect(selected) }
land.onclick = () => choose(0)
people.onclick = () => choose(countries)
const faults = document.querySelector<HTMLInputElement>('#faults')!
const arrows = document.querySelector<HTMLInputElement>('#arrows')!
const grid = document.querySelector<HTMLInputElement>('#grid')!
const before = document.querySelector<HTMLInputElement>('#before')!
const sediment = document.querySelector<HTMLInputElement>('#sediment')!
const stage = document.querySelector<HTMLSelectElement>('#stage')!
const stages = [
  'Inherited rock layers and older folds form the starting landscape.',
  'Plate motion raises ranges, builds volcanic arcs and opens rift basins.',
  'Weathering opens gaps along fractures in sandstone and limestone.',
  'Ice deepens valleys. Seawater floods the cuts it can reach. Rivers and lakes come next.',
]
const terrain = document.querySelector<HTMLButtonElement>('#tilt')!
const map = document.querySelector<HTMLButtonElement>('#map')!
const orbit = document.getElementById('orbit')!
const ground = document.querySelector<HTMLButtonElement>('#ground')!
const scaleBar = document.getElementById('scale')!
const hint = document.getElementById('hint')!
const clear = document.getElementById('clear')!
const descriptions = [
  'Mountain belts rise where continents meet. Rivers cut valleys into the uplifted rock.',
  'Height above sea level and depth below it, including submerged ridges and trenches.',
  'Each color marks one rotating plate. Longer arrows show faster projected motion.',
  'Buoyant continental crust can extend offshore. A single plate can carry both kinds of crust.',
  'Vertical change from current plate interactions and volcanic deposits. Compare with elevation to see what broke the surface.',
  'Brighter channels collect water from more land. Rain, slope and rock strength control incision.',
  'Rock and structure survive from older landscapes. New volcanic rock covers parts of the active margins.',
  'Ice, rivers and weathering remove rock. Sediment settles where the water slows. Color shows the dominant change.',
  'Height range within 5 km of each point. High plains can be as smooth as coastal lowlands.',
  'Older collisions left worn ranges. Present plate motion lifts new ones. Vents build cones in rifts and behind trenches.',
  'Water available to plants. Compare the rainy side of a mountain range with the dry valleys downwind.',
  'Colours mark national borders. Zoom in to see the settlements and routes that connect them.',
  'Select a settlement to see its trading partners. Freight volumes are relative to other routes on this planet.',
  'Scrub through the generations to trace human expansion. Settlement sizes follow their population histories.',
  'Colours follow related communities. Pick a region to trace its culture back to its parent.',
  'Growing conditions reflect moisture, relief and access to water. Dots mark settlements.',
  'Brighter deposits have higher grades. White dots mark towns with working mines.',
  'Zoom in to inspect runway layouts. The nearest settlements supply passengers and freight.',
]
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
  'Broad slopes remain on old lowlands. Streams spread sediment over low banks as their gradient falls.',
  'Ice once flowed down this valley, deepening its floor below sea level. The sea flooded it as the ice retreated.',
  'Water attacks fractures in a resistant sandstone cap, leaving steep walls and flat-topped remnants.',
  'A dry midlatitude plain with gentle slopes. Moisture here depends on winds, distance from water and surrounding ranges.',
  'An older mountain belt left tilted layers. Water cuts the softer beds more easily, leaving parallel ridges.',
  'Water dissolves limestone along cracks. As the gaps widen, isolated hills survive between the valleys.',
  'On gentle slopes the river eats into the outer bank. Slower water deposits sediment on the inside of a bend.',
  'Glaciers cut through an uplifted range. Look up the valley to see the ridge crests and snowfields.',
  'The highest summit in the regional grid. Inspect a point to compare the detailed surface with its regional elevation.',
  'The river passes between low ridges. Trees grow close together on damp slopes and thin out on exposed crests.',
  'Long windward slopes climb to sharp crests. Smaller dunes cross the larger ridges as the sand thins toward the edge of the basin.',
  'Repeated eruptions built a cone around this vent. The crater cuts into the summit. Switch to Origins to trace the volcanic deposits.',
  'Cold air freezes the lake surface. Switch to Drainage to trace the streams that feed the lake.',
]
const loads = [['#efaf52', '0.1 km³+'], ['#ff7848', '1 km³+'], ['#fff0ac', '10 km³+']]
const boundaries = [['#ff5440', 'Converging'], ['#38f0ff', 'Diverging'], ['#ffd138', 'Sliding']]
const format = (n: number) => (Math.round(n) || 0).toLocaleString('en-US')
const metres = (h: number) => format(h) + ' m'
const degrees = (a: number) => (Math.abs(a) * 180 / Math.PI).toFixed(sample ? 4 : picked ? 2 : 1) + '°'
const home = { lon: 2.45, lat: 0.055, zoom: 1 }
const camera = { ...home }
let overhead = false, pitchOffset = 0, heading = 0
let tilt = 0, bearing = 0, displacement = 0
let picked: Vector | undefined
let sample: { height: number, water: boolean } | undefined
let world: Planet
let renderer: ReturnType<typeof globe>
let layer = 0, selected = -1, scale = 1, frame = orientation(camera.lon, camera.lat)
let sites: number[] = [], destination = -1
type Network = ReturnType<typeof channels>
let streams: Network, transport: Network
let stats: string[][][] = []
let overlays = { faults: false, arrows: false }

function stageHeight(i: number, step: number) {
  if (!step) return world.height[i]
  let h = world.base[i]
  if (step >= 2) h += world.uplift[i]
  if (step >= 3) h -= world.weathering[i]
  if (step >= 4) h -= world.glacial[i]
  return h
}

function statistics(step: number) {
  let land = 0, peak = 0, deepest = 0
  for (let i = 0; i < world.height.length; i++) {
    const h = stageHeight(i, step)
    if (h > 0 && (step || !world.lakeDepth[i])) land += world.grid.area[i]
    peak = Math.max(peak, h)
    deepest = Math.min(deepest, h)
  }
  return [
    ['Plates', String(world.plates.length)],
    ['Land area', format(land) + ' km²'],
    ['Highest peak', metres(peak)],
    ['Deepest point', metres(deepest)],
  ]
}

// Group reaches by line width. Keep both networks because erosion may
// open a new outlet after sediment has already moved downstream.
function channels(cargo: boolean) {
  const receiver = cargo ? world.sedimentReceiver : world.receiver
  const volume = cargo ? world.sedimentOut : world.flow
  const low = cargo ? 100 : 28
  const groups: number[][] = [[], [], []]
  const main = new Int32Array(receiver.length).fill(-1)
  for (let i = 0; i < receiver.length; i++) {
    const j = receiver[i]
    if (j < 0 || volume[i] < low) continue
    if ((world.lakeDepth[i] && world.lakeDepth[j]) || (cargo && world.sedimentCatchment[i] < 100)) continue
    groups[volume[i] >= low * 100 ? 2 : volume[i] >= low * 10 ? 1 : 0].push(i)
    if (!world.lakeDepth[i] && (main[j] < 0 || volume[main[j]] < volume[i])) main[j] = i
  }
  return { groups, main, receiver }
}

function summarize() {
  stats = []
  streams = channels(false)
  transport = channels(true)
  sites = landmarks(world, streams.main)
  features.replaceChildren(features.options[0])
  const landscapes = document.createElement('optgroup')
  landscapes.label = '3D terrain'
  for (const index of [alpine, fjord, volcano, ice, summit, hills, plateau, limestone, contact.arc, meander, steppe, dunes]) {
    if (sites[index] !== -1) landscapes.append(new Option(names[index], 't' + index))
  }
  const maps = document.createElement('optgroup')
  maps.label = 'Geography'
  sites.forEach((site, i) => {
    if (site !== -1 && i < alpine) maps.append(new Option(names[i], String(i)))
  })
  features.append(destinations(world), landscapes, maps)
}

function inspect(i: number) {
  if (!world) return
  if (i < 0) {
    destination = -1
    picked = sample = undefined
  }
  selected = i
  const { grid: { x, y, z }, plate, kind, height, crust, uplift, erosion, base, flow } = world
  clear.hidden = i < 0
  const name = document.getElementById('site')!
  const location = document.getElementById('location')!
  const step = before.checked ? Number(stage.value) : 0
  let values: string[][]
  let description = descriptions[layer]
  if (layer >= countries) {
    const data = readSociety(world, layer, i, epoch())
    name.textContent = data.title
    values = data.values
    if (data.story) description = data.story
    document.getElementById('epoch')!.textContent = 'Gen ' + epoch() + ' / ' + generations
    location.textContent = i < 0 ? 'Planet overview'
      : degrees(Math.asin(y[i])) + (y[i] < 0 ? ' S' : ' N') + '  ·  '
      + degrees(Math.atan2(x[i], z[i])) + (x[i] < 0 ? ' W' : ' E')
  } else if (i < 0) {
    values = stats[step] ??= statistics(step)
    name.textContent = step ? stage.selectedOptions[0].text : 'Planet overview'
    location.textContent = radius + ' km radius · ' + format(radius * 2 * Math.PI) + ' km around'
  } else {
    const [lonX, lat, lonZ] = picked ?? [x[i], y[i], z[i]]
    const wet = sample?.water ?? (world.ocean[i] !== 0 || world.lakeDepth[i] > 0)
    const level = sample?.height ?? Math.max(0, height[i] + world.lakeDepth[i])
    const frozen = !step && wet && iceCover(lonX, lat, lonZ, level, world.seed) >= 0.5
    const site = destination >= 0 ? destination : sites.indexOf(i)
    const feature = site >= 0 ? site
      : frozen && world.lakeDepth[i] > 0 ? ice
      : world.vents[i] ? volcano
      : world.lakeDepth[i] >= 1 ? lake
      : world.ocean[i] && world.glacial[i] > 200 && height[i] + world.glacial[i] > 0 ? fjord
      : world.weathering[i] > 250 && world.bedrock[i] === rock.limestone ? limestone
      : world.weathering[i] > 250 && world.bedrock[i] === rock.sandstone ? plateau
      : height[i] > 0 && world.bedrock[i] === rock.folded && Math.abs(uplift[i]) < 100 ? folds
      : Math.abs(uplift[i]) > 50 || world.distance[i] < 5 ? kind[i] : contact.interior
    const seaIce = layer === 0 && destination < 0 && frozen && world.ocean[i]
    name.textContent = seaIce ? 'Sea ice' : names[feature]
    if (seaIce) description = 'Polar cold freezes the ocean surface. Switch to Elevation to see the seafloor beneath the ice.'
    else if (layer < 6) description = explanations[feature]
    location.textContent = degrees(Math.asin(lat)) + (lat < 0 ? ' S' : ' N') + '  ·  '
      + degrees(Math.atan2(lonX, lonZ)) + (lonX < 0 ? ' W' : ' E')
    values = []
    if (!step && (sample || wet)) values.push([frozen ? 'Ice surface' : wet ? 'Water surface' : 'Ground here', metres(level)])
    values.push(['Plate ' + (plate[i] + 1), crust[i] > 0.5 ? 'Continental' : 'Oceanic'])
    if (!step && (!world.ocean[i] || world.glacial[i])) {
      values.push(['Bedrock', rockTypes[world.bedrock[i]]])
      if (!wet) {
        values.push(['Precipitation index', world.precipitation[i].toFixed(2)], ['Moisture index', world.moisture[i].toFixed(2)])
      }
    }
    const old = world.ancient[i], cone = world.volcanism[i]
    values.push(['Initial platform', metres(base[i] - old)])
    if (old >= 0.5) values.push(['Older collision', '+' + metres(old)])
    const through = step || 5
    if (through >= 2) {
      const motion = uplift[i] - cone
      values.push(['Plate motion', (motion >= 0.5 ? '+' : '') + metres(motion)])
      if (cone >= 0.5) values.push(['Volcanic deposits', '+' + metres(cone)])
      if (world.vents[i]) values.push(['Vent source', names[kind[i]]])
    }
    if (through >= 3 && world.weathering[i] >= 0.5) values.push(['Weathering', metres(-world.weathering[i])])
    if (through >= 4 && world.glacial[i] >= 0.5) values.push(['Ice carving', metres(-world.glacial[i])])
    if (step) {
      if (step > 1) values.push(['Height then', metres(stageHeight(i, step))])
    } else {
      if (erosion[i] >= 0.5) values.push(['River incision', metres(-erosion[i])])
      if (world.deposition[i] >= 0.5) values.push(['Deposited', '+' + metres(world.deposition[i])])
      if (world.sedimentOut[i] >= 1 && (sediment.checked || layer === 7 || feature === meander)) {
        values.push([world.ocean[i] ? 'To sea' : 'Transported', (world.sedimentOut[i] / 1000).toFixed(3) + ' km³'])
      }
      values.push(['Cell height', metres(height[i])])
      if (!world.ocean[i]) values.push(['Relief in 10 km', metres(world.relief[i])])
      if (world.lakeDepth[i] >= 1) values.push(['Lake depth', metres(world.lakeDepth[i])])
      if (!world.ocean[i]) values.push(['Catchment', format(flow[i]) + ' km²'])
    }
  }
  if (layer < countries && sediment.checked) description = 'Sediment carried by rivers draining at least 100 km² during erosion. Some rivers changed course afterward.'
  document.getElementById('title')!.textContent = step ? stage.selectedOptions[0].text
    : in3D() && layer === 0 && destination >= 0 ? names[destination]
    : buttons[layer].querySelector('span')!.textContent
  document.getElementById('description')!.textContent = step ? stages[step - 1] : description
  document.getElementById('values')!.replaceChildren(...values.flatMap(([label, value]) => {
    const term = document.createElement('dt'), data = document.createElement('dd')
    term.textContent = label
    data.textContent = value
    return [term, data]
  }))
  draw()
}

// Comparisons preserve the camera and switch back to the previous diagnostic.
function visibleLayer() {
  return before.checked && layer !== 1 ? 0 : layer
}

function in3D() {
  return !overhead && !before.checked && layer <= 1 && !sediment.checked && !arrows.checked
}

function updateLayers() {
  const human = layer >= countries
  land.setAttribute('aria-pressed', String(!human))
  people.setAttribute('aria-pressed', String(human))
  layers.hidden = switches.hidden = human
  society.hidden = !human
  timeline.hidden = layer !== migration
  terrain.setAttribute('aria-pressed', String(in3D()))
  map.setAttribute('aria-pressed', String(!in3D()))
  buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === visibleLayer())))
  stage.hidden = !before.checked
  sediment.disabled = before.checked
  const key = [...layerKeys[visibleLayer()], ...(!human && faults.checked ? boundaries : [])]
  if (!human && sediment.checked && !before.checked) key.push(...loads)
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
  if (layer === migration && i !== migration) playback(false)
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

// Cubic interpolation through displaced channel centers keeps tributary
// junctions fixed to the main channel and removes grid corners at close zoom.
function drawChannels({ groups, main, receiver }: Network, width: number, height: number) {
  const cargo = sediment.checked
  const surface = !cargo && layer === 0
  const { grid: { x, y, z } } = world
  function frozen(i: number) {
    const level = Math.max(0, world.height[i] + world.lakeDepth[i])
    return iceCover(x[i], y[i], z[i], level, world.seed) >= 0.5
  }
  const directions = new Path2D()
  const position = channelProjection(world, main, receiver, frame)
  function coordinate(i: number, axis: number) {
    return (axis ? height : width) / 2 + (axis ? -scale : scale) * elevationScale(i) * position(i, axis)
  }
  for (const [group, reaches] of groups.entries()) {
    ctx.beginPath()
    for (const i of reaches) {
      if (surface && world.flow[i] < 125) continue
      const j = receiver[i]
      if (project(i, 6) < 0 || project(j, 6) < 0) continue
      const x = coordinate(i, 0), y = coordinate(i, 3)
      const pad = 5 * scale / radius
      if (x < -pad || x > width + pad || y < -pad || y > height + pad) continue
      if (surface && (frozen(i) || frozen(j))) continue
      const u = coordinate(j, 0), v = coordinate(j, 3)
      const a = main[i] < 0 || world.lakeDepth[i] ? i : main[i]
      const b = receiver[j] < 0 || world.lakeDepth[j] ? j : receiver[j]
      // Thin out downstream arrows and hide them at globe scale.
      if (cargo && camera.zoom >= 5 && group > 0 && i % 7 === 0) {
        const length = Math.hypot(u - x, v - y)
        if (length > 8) {
          const dx = (u - x) * 5 / length, dy = (v - y) * 5 / length
          const cx = (x + u + dx) / 2, cy = (y + v + dy) / 2
          directions.moveTo(cx - dx + 0.73 * dy, cy - dy - 0.73 * dx)
          directions.lineTo(cx, cy)
          directions.lineTo(cx - dx - 0.73 * dy, cy - dy + 0.73 * dx)
        }
      }
      ctx.moveTo(x, y)
      ctx.bezierCurveTo(x + (u - coordinate(a, 0)) / 6, y + (v - coordinate(a, 3)) / 6,
        u - (coordinate(b, 0) - x) / 6, v - (coordinate(b, 3) - y) / 6, u, v)
    }
    ctx.lineWidth = Math.min(1.7, 0.72 + camera.zoom * 0.1) * (1 + group * 0.65)
    ctx.strokeStyle = cargo ? loads[group][0] : layer === 5 ? '#8eeeff' : '#1f536ab0'
    ctx.stroke()
  }
  if (cargo) {
    ctx.strokeStyle = '#17202c'
    ctx.lineWidth = 3.8
    ctx.stroke(directions)
    ctx.strokeStyle = '#fff4bd'
    ctx.lineWidth = 1.8
    ctx.stroke(directions)
  }
}

const unitScale = () => Math.min(canvas.clientWidth * .466, canvas.clientHeight * .416)
const zoomForSpan = (metres: number) => radius * 1000 * Math.max(canvas.clientWidth, canvas.clientHeight) / (metres * unitScale())
let local = false, settle = 0, queued = 0

function elevationScale(i: number) {
  return 1 + Math.max(0, world.height[i] + world.lakeDepth[i]) * displacement
}

function pose(span: number) {
  const angles = viewingAngles(span, in3D(), pitchOffset, heading)
  tilt = angles.tilt
  bearing = angles.bearing
  marks.hidden = !!tilt
  orbit.hidden = !tilt
  const message = tilt && span <= closest + .1 ? 'Drag to look around  ·  Arrow keys to move'
    : tilt ? 'Drag to move  ·  Shift-drag to look around'
    : in3D() ? 'Drag to rotate  ·  Scroll to descend  ·  Double-click to zoom in'
    : 'Drag to move  ·  Scroll to zoom  ·  Click to inspect'
  if (hint.textContent !== message) hint.textContent = message
}

function draw(moving = false) {
  if (!world || !canvas.clientWidth) return
  const { clientWidth: width, clientHeight: height } = canvas
  const ratio = canvas.width / width
  scale = unitScale() * camera.zoom
  frame = orientation(camera.lon, camera.lat)
  const span = Math.max(width, height) * radius * 1000 / scale
  pose(span)
  const opacity = before.checked || layer > 1 ? 0 : detailOpacity(span)
  displacement = in3D() ? (1 - opacity) / (radius * 1000) : 0
  local = opacity > 0
  const point: Vector | undefined = selected < 0 ? undefined : picked ?? [world.grid.x[selected], world.grid.y[selected], world.grid.z[selected]]
  const human = layer >= countries
  renderer.draw({ frame, scale: scale * ratio, layer: visibleLayer(), displacement, moving, faults: !human && faults.checked,
    generation: epoch(),
    stage: before.checked ? Number(stage.value) : 0, grid: !human && grid.checked },
    local ? { span, tilt, bearing, opacity, selected: picked } : undefined)
  scaleBar.hidden = camera.zoom < 2 || (!!tilt && span < 300)
  if (!scaleBar.hidden) {
    const metresPerPixel = span / Math.max(width, height)
    const limit = Math.min(115, width / 4) * metresPerPixel
    const unit = 10 ** Math.floor(Math.log10(limit))
    const distance = (limit / unit >= 5 ? 5 : limit / unit >= 2 ? 2 : 1) * unit
    scaleBar.style.width = distance / metresPerPixel + 'px'
    scaleBar.textContent = distance < 1000 ? distance + ' m' : distance / 1000 + ' km'
  }
  if (tilt) {
    ground.setAttribute('aria-pressed', String(span < closest + 1))
    document.getElementById('north')!.textContent = (Math.round(bearing / rad) % 360 + 360) % 360 + '°'
    return
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, width, height)
  hitMarker = human ? drawSociety(ctx, world, frame, scale, width, height, layer, selected, epoch()) : undefined
  if (!human && !before.checked && (sediment.checked || layer === 5 || (layer === 0 && camera.zoom > 2 && opacity < 1))) {
    if (!sediment.checked && layer === 0) ctx.globalAlpha = 1 - opacity
    drawChannels(sediment.checked ? transport : streams, width, height)
    ctx.globalAlpha = 1
  }
  if (!human && arrows.checked) vectors()
  if (point) {
    const dot = (offset: number) => frame[offset] * point[0] + frame[offset+1] * point[1] + frame[offset+2] * point[2]
    if (dot(6) <= 0) return
    ctx.beginPath()
    const distance = scale * elevationScale(selected)
    ctx.arc(width / 2 + distance * dot(0), height / 2 - distance * dot(3), 7, 0, Math.PI * 2)
    ctx.lineWidth = 5
    ctx.strokeStyle = '#0a0d13ce'
    ctx.stroke()
    ctx.lineWidth = 2.5
    ctx.strokeStyle = '#ffca44'
    ctx.stroke()
  }
}

function movedCamera() {
  clearTimeout(settle)
  if (queued) return
  queued = requestAnimationFrame(() => {
    queued = 0
    draw(true)
    if (local || displacement) settle = window.setTimeout(draw, 140)
  })
}

function resize() {
  const ratio = Math.min(2, window.devicePixelRatio)
  canvas.width = marks.width = Math.round(canvas.clientWidth * ratio)
  canvas.height = marks.height = Math.round(canvas.clientHeight * ratio)
  camera.zoom = Math.min(camera.zoom, zoomForSpan(closest))
  draw()
}

function turn(dx: number, dy: number) {
  const x = dx * Math.cos(bearing) - dy * Math.sin(bearing)
  const y = dy * Math.cos(bearing) + dx * Math.sin(bearing)
  camera.lon -= x / (scale * Math.max(.025, Math.cos(camera.lat)))
  camera.lat = clamp(camera.lat + y / scale, -Math.PI / 2, Math.PI / 2)
  movedCamera()
}
function look(yaw: number, pitch: number) {
  heading += yaw * rad
  const span = zoomForSpan(1) / camera.zoom
  const base = pitchFor(span)
  pitchOffset = clamp(base + pitchOffset + pitch, 10, span <= closest + .1 ? 118 : 88) - base
  movedCamera()
}
function zoom(factor: number, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
  const nextZoom = clamp(camera.zoom * factor, .78, zoomForSpan(closest))
  if (camera.zoom === nextZoom) return
  const { clientWidth: width, clientHeight: height } = canvas
  const size = Math.max(width, height)
  const unit = zoomForSpan(1)
  if (factor > 1 || camera.zoom >= 3) {
    Object.assign(camera, zoomCenter(camera.lon, camera.lat, unit / camera.zoom, unit / nextZoom,
      (x - width / 2) / size, (height / 2 - y) / size, in3D(), pitchOffset, heading))
  }
  if (nextZoom > camera.zoom) pitchOffset *= smooth(closest, 290, unit / nextZoom)
  if (nextZoom <= zoomForSpan(orbitalSpan)) pitchOffset = heading = 0
  camera.zoom = nextZoom
  movedCamera()
}
function reset() {
  Object.assign(camera, home)
  pitchOffset = heading = 0
  overhead = false
  selected = -1
  updateLayers()
}
function centerSelection() {
  if (selected < 0) return
  const [x, y, z] = picked ?? [world.grid.x[selected], world.grid.y[selected], world.grid.z[selected]]
  camera.lon = Math.atan2(x, z)
  camera.lat = Math.asin(y)
}
map.onclick = () => {
  overhead = true
  updateLayers()
}
terrain.onclick = () => {
  if (!world) return
  if (camera.zoom <= zoomForSpan(orbitalSpan)) {
    centerSelection()
    camera.zoom = zoomForSpan(10200)
  }
  overhead = false
  arrows.checked = sediment.checked = false
  overlays = { faults: false, arrows: false }
  choose(layer === 1 ? 1 : 0, false)
}
ground.onclick = () => {
  const down = camera.zoom < zoomForSpan(closest + 1)
  if (down && picked) centerSelection()
  camera.zoom = zoomForSpan(down ? closest : 3400)
  pitchOffset = 0
  draw()
}
document.getElementById('west')!.onclick = () => look(-20, 0)
document.getElementById('east')!.onclick = () => look(20, 0)
document.getElementById('north')!.onclick = () => look(-heading/rad, 0)
document.getElementById('rise')!.onclick = () => look(0, -8)
document.getElementById('lower')!.onclick = () => look(0, 8)
const pointers = new Map<number, { x: number, y: number }>()
let moved = 0
canvas.oncontextmenu = e => e.preventDefault()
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
  if (pointers.size === 1) {
    if (tilt && (e.shiftKey || e.buttons === 2 || camera.zoom >= zoomForSpan(closest))) look(dx*.32,-dy*.25)
    else turn(dx, dy)
  } else {
    const q = [...pointers.values()].find(r => r !== p)!
    const prev = Math.hypot(q.x - p.x, q.y - p.y)
    if (prev > 0) zoom(Math.hypot(q.x - e.offsetX, q.y - e.offsetY) / prev, (q.x+p.x)/2, (q.y+p.y)/2)
  }
  p.x = e.offsetX
  p.y = e.offsetY
}
canvas.onpointerup = e => {
  if (!pointers.delete(e.pointerId) || moved > 5) return
  const ratio = canvas.width / canvas.clientWidth
  const hit = local ? renderer.pick(e.offsetX*ratio, e.offsetY*ratio) : undefined
  const p = hit ? unproject(frame, hit.x, hit.y) : tilt ? undefined
    : displacement ? renderer.pickGlobe(e.offsetX*ratio, e.offsetY*ratio) : at(e.offsetX, e.offsetY)
  destination = -1
  const town = layer >= countries && hitMarker?.(e.offsetX, e.offsetY)
  if (typeof town === 'number') {
    picked = sample = undefined
    inspect(town)
    return
  }
  sample = hit
  picked = p
  inspect(p ? cellAt(world.grid.size, ...p) : -1)
}
canvas.ondblclick = () => {
  if (selected < 0) return
  centerSelection()
  const span = zoomForSpan(1) / camera.zoom
  const descend = span > 18000 ? 10200 : span > 1800 ? 1250 : closest
  camera.zoom = zoomForSpan(in3D() ? descend : Math.max(closest, span / 4))
  pitchOffset = 0
  draw()
}
canvas.onpointercancel = e => pointers.delete(e.pointerId)
canvas.onwheel = e => {
  e.preventDefault()
  const factor = Math.exp(-clamp(e.deltaY * (e.deltaMode ? 0.05 : 0.0016), -0.5, 0.5))
  zoom(factor, e.offsetX, e.offsetY)
}
buttons.forEach((b, i) => b.onclick = () => choose(i))
for (const input of [faults, arrows, grid, before, stage, sediment]) input.onchange = updateLayers
features.onchange = () => {
  if (!features.value) return
  const human = Number(features.selectedOptions[0].dataset.layer)
  if (human) {
    selected = Number(features.value)
    destination = -1
    picked = sample = undefined
    centerSelection()
    pitchOffset = heading = 0
    camera.zoom = zoomForSpan(human === migration ? 210000 : human === aviation ? 33000 : 115000)
    if (human === migration) {
      playback(false)
      generation.value = String(generations)
    }
    choose(human)
    features.value = ''
    canvas.focus({ preventScroll: true })
    return
  }
  const close = features.value.startsWith('t')
  const index = Number(features.value.replace('t', '')), i = sites[index]
  const { x, y, z } = world.grid
  camera.lon = Math.atan2(x[i], z[i])
  camera.lat = Math.asin(y[i])
  pitchOffset = heading = 0
  picked = sample = undefined
  if (close) {
    const [span, pitch] = index === meander ? [3600, 41]
      : index === alpine || index === fjord ? [10200, 76]
      : index === volcano ? [7400, 52]
      : index === ice ? [7600, 56]
      : index === summit ? [9650, 68]
      : index === hills ? [4600, 73]
      : index === dunes ? [3400, 66]
      : index === contact.arc ? [7400, 50] : [5400, 59]
    overhead = false
    pitchOffset = pitch - pitchFor(span)
    camera.zoom = zoomForSpan(span)
    arrows.checked = false
    overlays = { faults: false, arrows: false }
  } else camera.zoom = index === meander ? 12 : index >= plain ? 5.5 : 2.5
  sediment.checked = false
  selected = i
  destination = index
  const water = index === river || index === lake
  if (close || index >= plain) choose(0, false)
  else choose(water ? 5 : index === contact.transform ? 2 : index === contact.arc ? 0 : 4, !water)
  features.value = ''
  canvas.focus({ preventScroll: true })
}
clear.onclick = () => inspect(-1)
document.getElementById('fit')!.onclick = reset
document.getElementById('in')!.onclick = () => zoom(1.3)
document.getElementById('out')!.onclick = () => zoom(1 / 1.3)
document.onkeydown = e => {
  if (!world || e.target === seed || e.target === generation || ((e.target === stage || e.target === features) && e.key.startsWith('Arrow'))) return
  const key = e.key
  if (e.altKey || e.ctrlKey || e.metaKey) return
  if (/^[0-9]$/.test(key)) choose(key === '0' ? 9 : Number(key) - 1)
  else if (key.toLowerCase() === 'm') choose(10)
  else if (key.toLowerCase() === 't') (in3D() ? map : terrain).click()
  else if (tilt && key.toLowerCase() === 'g') ground.click()
  else if (tilt && ['q', 'w', 'e', 's'].includes(key.toLowerCase())) {
    const k = key.toLowerCase()
    look(k === 'q' ? -15 : k === 'e' ? 15 : 0, k === 'w' ? 6 : k === 's' ? -6 : 0)
  } else if (key === 'Escape') inspect(-1)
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
  playback(false)
  const ticket = ++pending
  seed.value = String(value)
  status.textContent = 'Generating planet…'
  status.hidden = false
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (ticket !== pending) return
    try {
      renderer ??= globe(canvas)
      world = generatePlanet(value, world?.grid)
      summarize()
      renderer.upload(world, streams.main)
      pitchOffset = heading = 0
      const start = sites[alpine] >= 0 ? sites[alpine] : sites[summit]
      if (start >= 0) {
        home.lon = Math.atan2(world.grid.x[start], world.grid.z[start])
        home.lat = Math.asin(world.grid.y[start])
      }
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
