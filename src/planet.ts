import { contact, generatePlanet, rock, rockTypes, velocity, type Planet } from './geology.ts'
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
const sediment = document.querySelector<HTMLInputElement>('#sediment')!
const stage = document.querySelector<HTMLSelectElement>('#stage')!
const stages = [
  'Inherited rock layers and older folds form the starting landscape.',
  'Plate motion raises ranges, builds volcanic arcs and opens rift basins.',
  'Weathering opens gaps along fractures in sandstone and limestone.',
  'Ice deepens valleys. Seawater floods the cuts it can reach. Rivers and lakes come next.',
]
const clear = document.getElementById('clear')!
const descriptions = [
  'Mountain belts rise where continents meet. Rivers cut valleys into the uplifted rock.',
  'Height above sea level and depth below it, including submerged ridges and trenches.',
  'Each color marks one rotating plate. Longer arrows show faster projected motion.',
  'Buoyant continental crust can extend offshore. A single plate can carry both kinds of crust.',
  'Vertical change from plate interactions alone. Compare with elevation to see what broke the surface.',
  'Brighter channels collect water from more land. Rain, slope and rock strength control incision.',
  'Rock and structure survive from older landscapes. New volcanic rock covers parts of the active margins.',
  'Ice, rivers and weathering remove rock. Sediment settles where the water slows. Color shows the dominant change.',
  'Height range within 5 km of each point. High plains can be as smooth as coastal lowlands.',
]
const names = [
  'Plate interior', 'Continental collision', 'Coastal subduction', 'Island arc',
  'Continental rift', 'Spreading ridge', 'Transform fault', 'River mouth', 'Lake',
  'Open plains', 'Fjord coast', 'Dissected plateau', 'Dry steppe', 'Folded ridges', 'Limestone hills', 'Meandering river',
]
const river = 7, lake = 8, plain = 9, fjord = 10, plateau = 11, steppe = 12, folds = 13, limestone = 14, meander = 15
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
]
const keys = [
  [],
  [['#28649a', 'Ocean'], ['#57a268', 'Sea level'], ['#dbbf71', '1 km'], ['#bd6339', '2.5 km'], ['#fff', '5 km+']],
  [],
  [['#315f8a', 'Oceanic'], ['#e3a459', 'Continental']],
  [['#38ceff', 'Sinking'], ['#71787c', 'Stable'], ['#ed502a', 'Uplift'], ['#ffe793', 'High uplift']],
  [['#3892ac', 'Tributary'], ['#8eeeff', 'Major channel'], ['#307acf', 'Lake']],
  ['#dfc483', '#ac87d1', '#dc7144', '#61c5b5', '#a4b8d7', '#dd93a8'].map((color, i) => [color, rockTypes[i]]),
  [['#9bedff', 'Ice'], ['#d181fa', 'Weathering'], ['#3399ee', 'Rivers'], ['#efb849', 'Deposits']],
  [['#23846a', '0 m'], ['#a4d75a', '60 m'], ['#e7b450', '200 m'], ['#d96139', '500 m'], ['#fff1e0', '1 km+']],
]
const loads = [['#efaf52', '0.1 km³+'], ['#ff7848', '1 km³+'], ['#fff0ac', '10 km³+']]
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

// Pick the middle of a broad plain, away from isolated flat spots on a
// mountain. The frontier starts at wet or rough cells on all six faces.
function plains(world: Planet) {
  const { height, lakeDepth, relief, grid: { neighbors } } = world
  const queue = new Int32Array(height.length)
  const width = new Int16Array(height.length).fill(-1)
  let tail = 0
  for (let i = 0; i < height.length; i++) {
    if (height[i] > 0 && !lakeDepth[i] && relief[i] < 60) continue
    width[i] = 0
    queue[tail++] = i
  }
  for (let k = 0; k < tail; k++) {
    const i = queue[k]
    for (let d = 0; d < 8; d++) {
      const j = neighbors[i * 8 + d]
      if (width[j] >= 0) continue
      width[j] = width[i] + 1
      queue[tail++] = j
    }
  }
  return width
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
    if (world.lakeDepth[i] >= 1 || (cargo && world.sedimentCatchment[i] < 100)) continue
    groups[volume[i] >= low * 100 ? 2 : volume[i] >= low * 10 ? 1 : 0].push(i)
    if (main[j] < 0 || volume[main[j]] < volume[i]) main[j] = i
  }
  return { groups, main, receiver }
}

function summarize() {
  const { height, base, kind, distance, flow, uplift, shear, lakeDepth, receiver } = world
  const { grid: { y, neighbors }, bedrock, ocean, relief, glacial, weathering, moisture } = world
  const width = plains(world)
  // Prefer sites in a cluster of outcrops over an isolated coastal cliff.
  function outcrop(i: number) {
    let count = 0
    for (let d = 0; d < 8; d++) {
      const j = neighbors[i * 8 + d]
      if (bedrock[i] === bedrock[j] && !lakeDepth[j] && height[j] > 0) count++
    }
    return count
  }
  stats = []
  sites = new Array(names.length).fill(-1)
  const best = sites.map(() => 0)
  streams = channels(false)
  transport = channels(true)
  function consider(index: number, i: number, score: number) {
    if (score <= best[index]) return
    best[index] = score
    sites[index] = i
  }
  for (let i = 0; i < height.length; i++) {
    if (!ocean[i]) {
      if (flow[i] > 140 && !lakeDepth[i] && receiver[i] === world.sedimentReceiver[i] && !ocean[receiver[i]]) {
        const { drift } = world
        const shift = Math.hypot(drift[3 * i], drift[3 * i + 1], drift[3 * i + 2])
        if (shift > 0.4 && Math.abs(y[i]) < 0.72 && moisture[i] > 0.25 && world.sedimentOut[i] >= 100 && world.sedimentCatchment[i] > 100) {
          // Look for alternating cut banks along a continuous channel.
          let bends = 0, j = i
          for (let k = 0; k < 12 && j >= 0 && !lakeDepth[j]; k++) {
            const b = receiver[j]
            if (b < 0 || streams.main[b] !== j) break
            bends += Math.hypot(drift[3 * j] - drift[3 * b], drift[3 * j + 1] - drift[3 * b + 1],
              drift[3 * j + 2] - drift[3 * b + 2])
            j = b
          }
          consider(meander, i, bends * shift * Math.log1p(flow[i]) / (1 + relief[i] / 100))
        }
      }
      if (ocean[receiver[i]]) consider(river, i, flow[i])
      consider(lake, i, lakeDepth[i] * Math.log1p(flow[i]))
    }
    if (width[i] >= 3 && Math.abs(y[i]) < 0.78) {
      if (moisture[i] > 0.42) consider(plain, i, width[i] * (1 + moisture[i]))
      if (moisture[i] > 0.12 && moisture[i] < 0.34 && Math.abs(y[i]) > 0.36) {
        consider(steppe, i, width[i] * (1 - Math.abs(moisture[i] - 0.23)))
      }
    }
    if (ocean[i] && glacial[i] > 200 && height[i] < -75 && height[i] + glacial[i] > 0) {
      // Prefer a drowned channel enclosed by two high walls.
      const wall = (d: number) => height[neighbors[i * 8 + d]]
      const sides = Math.max(Math.min(wall(0), wall(1)), Math.min(wall(2), wall(3)),
        Math.min(wall(4), wall(7)), Math.min(wall(5), wall(6)))
      if (sides > 150) consider(fjord, i, sides * Math.sqrt(-height[i] * glacial[i]))
    }
    if (height[i] > 0 && !lakeDepth[i] && Math.abs(uplift[i]) < 100 && !glacial[i]) {
      if (bedrock[i] === rock.folded && Math.abs(y[i]) < 0.65 && relief[i] > 300) {
        consider(folds, i, outcrop(i) * height[i] / (1 + Math.abs(uplift[i])))
      }
      if (weathering[i] > 250 && (bedrock[i] === rock.sandstone || bedrock[i] === rock.limestone)) {
        consider(bedrock[i] === rock.sandstone ? plateau : limestone, i, weathering[i] * Math.min(850, relief[i]) * outcrop(i))
      }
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
  const step = before.checked ? Number(stage.value) : 0
  let values: string[][]
  let description = descriptions[layer]
  if (i < 0) {
    values = stats[step] ??= statistics(step)
    name.textContent = step ? stage.selectedOptions[0].text : 'Planet overview'
    location.textContent = radius + ' km radius · ' + format(radius * 2 * Math.PI) + ' km around'
  } else {
    const site = sites.indexOf(i)
    const feature = site >= 0 ? site
      : world.lakeDepth[i] >= 1 ? lake
      : world.ocean[i] && world.glacial[i] > 200 && height[i] + world.glacial[i] > 0 ? fjord
      : world.weathering[i] > 250 && world.bedrock[i] === rock.limestone ? limestone
      : world.weathering[i] > 250 && world.bedrock[i] === rock.sandstone ? plateau
      : height[i] > 0 && world.bedrock[i] === rock.folded && Math.abs(uplift[i]) < 100 ? folds
      : Math.abs(uplift[i]) > 50 || world.distance[i] < 5 ? kind[i] : contact.interior
    name.textContent = names[feature]
    if (layer < 6) description = explanations[feature]
    location.textContent = degrees(Math.asin(y[i])) + (y[i] < 0 ? ' S' : ' N') + '  ·  '
      + degrees(Math.atan2(x[i], z[i])) + (x[i] < 0 ? ' W' : ' E')
    values = [['Plate ' + (plate[i] + 1), crust[i] > 0.5 ? 'Continental' : 'Oceanic']]
    if (!step && (!world.ocean[i] || world.glacial[i])) {
      values.push(['Bedrock', rockTypes[world.bedrock[i]]], ['Moisture index', world.moisture[i].toFixed(2)])
    }
    values.push(['Initial height', metres(base[i])])
    const through = step || 5
    if (through >= 2) values.push(['Tectonics', (uplift[i] >= 0.5 ? '+' : '') + metres(uplift[i])])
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
      values.push(['Final height', metres(height[i])])
      if (!world.ocean[i]) values.push(['Relief in 10 km', metres(world.relief[i])])
      if (world.lakeDepth[i] >= 1) values.push(['Lake depth', metres(world.lakeDepth[i])])
      if (!world.ocean[i]) values.push(['Catchment', format(flow[i]) + ' km²'])
    }
  }
  if (sediment.checked) description = 'Sediment carried by rivers draining at least 100 km² during erosion. Some rivers changed course afterward.'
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

function updateLayers() {
  buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === visibleLayer())))
  stage.hidden = !before.checked
  sediment.disabled = before.checked
  document.getElementById('title')!.textContent = before.checked ? stage.selectedOptions[0].text : buttons[layer].querySelector('span')!.textContent
  const key = [...keys[visibleLayer()], ...(faults.checked ? boundaries : [])]
  if (sediment.checked && !before.checked) key.push(...loads)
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

// Cubic interpolation through displaced channel centers keeps tributary
// junctions fixed to the main channel and removes grid corners at close zoom.
function drawChannels({ groups, main, receiver }: Network, width: number, height: number) {
  const cargo = sediment.checked
  const { drift, grid: { area } } = world
  const directions = new Path2D()
  function coordinate(i: number, axis: number) {
    const offset = (drift[3 * i] * frame[axis] + drift[3 * i + 1] * frame[axis + 1]
      + drift[3 * i + 2] * frame[axis + 2]) * 0.38 * Math.sqrt(area[i]) / radius
    const a = main[i], b = receiver[i]
    const center = project(i, axis)
    const smoothed = a < 0 || b < 0 || world.lakeDepth[i] >= 1 ? center
      : (project(a, axis) + 4 * center + project(b, axis)) / 6
    return (axis ? height : width) / 2 + (axis ? -scale : scale) * (smoothed + offset)
  }
  for (const [group, reaches] of groups.entries()) {
    ctx.beginPath()
    for (const i of reaches) {
      if (!cargo && layer === 0 && world.flow[i] < 125) continue
      const j = receiver[i]
      if (project(i, 6) < 0 || project(j, 6) < 0) continue
      const x = coordinate(i, 0), y = coordinate(i, 3)
      if (x < -60 || x > width + 60 || y < -60 || y > height + 60) continue
      const u = coordinate(j, 0), v = coordinate(j, 3)
      const a = main[i] < 0 ? i : main[i], b = receiver[j] < 0 ? j : receiver[j]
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

function draw() {
  if (!world || !canvas.clientWidth) return
  const { clientWidth: width, clientHeight: height } = canvas
  const ratio = canvas.width / width
  scale = Math.min(width * 0.466, height * 0.416) * camera.zoom
  frame = orientation(camera.lon, camera.lat)
  renderer.draw({ frame, scale: scale * ratio, layer: visibleLayer(), faults: faults.checked, stage: before.checked ? Number(stage.value) : 0, grid: grid.checked })
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, width, height)
  const screenX = (i: number) => width / 2 + scale * project(i, 0)
  const screenY = (i: number) => height / 2 - scale * project(i, 3)
  if (!before.checked && (sediment.checked || layer === 5 || (layer === 0 && camera.zoom > 2))) {
    drawChannels(sediment.checked ? transport : streams, width, height)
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
const maxZoom = 12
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
for (const input of [faults, arrows, grid, before, stage, sediment]) input.onchange = updateLayers
features.onchange = () => {
  if (!features.value) return
  const index = Number(features.value), i = sites[index]
  const { x, y, z } = world.grid
  camera.lon = Math.atan2(x[i], z[i])
  camera.lat = Math.asin(y[i])
  camera.zoom = index === meander ? 12 : index >= plain ? 5.5 : 2.5
  sediment.checked = false
  selected = i
  const water = index === river || index === lake
  if (index >= plain) choose(0, false)
  else choose(water ? 5 : index === contact.transform ? 2 : index === contact.arc ? 0 : 4, !water)
  features.value = ''
  canvas.focus({ preventScroll: true })
}
clear.onclick = () => inspect(-1)
document.getElementById('fit')!.onclick = reset
document.getElementById('in')!.onclick = () => zoom(1.3)
document.getElementById('out')!.onclick = () => zoom(1 / 1.3)
document.onkeydown = e => {
  if (!world || e.target === seed || ((e.target === stage || e.target === features) && e.key.startsWith('Arrow'))) return
  const key = e.key
  if (e.altKey || e.ctrlKey || e.metaKey) return
  if (/^[1-9]$/.test(key)) choose(Number(key) - 1)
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
