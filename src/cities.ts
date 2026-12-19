import { siteNames } from './infrastructure.ts'
import { frameAt } from './chart.ts'
import { contains, zones, type Zone } from './cityPlan.ts'
import { civilisation, generations, minerals, type Town } from './civilisation.ts'
import {
  crossing,
  loading,
  parking,
  trailer,
  garden,
  patio,
  play,
  vegetables,
  hedge,
  shed,
  bench,
  planter,
  stall,
  fountain,
  counter,
} from './neighbourhood.ts'
import { graded } from './foundations.ts'
import { deckTop, stride } from './districts.ts'
import { generatePlanet, type Planet } from './geology.ts'
import { clamp } from './noise.ts'
import type { Point } from './roads.ts'
import { cell, createPlanetWorld, generatePage, ground as surfaceHeight, N, sample, tile } from './terrain.ts'

const el = (id: string) => document.getElementById(id)!
const input = (id: string) => document.querySelector<HTMLInputElement>('#' + id)!
const canvas = document.querySelector('canvas')!
const ctx = canvas.getContext('2d')!
const picker = document.querySelector('select')!
const modes = [...document.querySelectorAll<HTMLButtonElement>('#modes button')]
const colors: Record<Zone, string> = {
  Houses: '#d9c8ac',
  Apartments: '#e99767',
  'High-rise': '#c6a9fb',
  Industry: '#e0bd55',
  Park: '#71bf85',
  Waterfront: '#69d3d6',
  Hospital: '#ff6d79',
}
const heightColors = ['#738489', '#7bcac3', '#ffcf75', '#ff835d', '#fda3d2']
const number = (n: number) => n.toLocaleString('en-US')
let planet: Planet, towns: Town[], view: ReturnType<typeof survey>
const districts = 0,
  heights = 1,
  ground = 2,
  streets = 3
let mode = districts,
  focus: Zone | undefined
let scale = 1,
  cx = 0,
  cz = 0
const pause = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))

async function load(seed: number, cellId?: number) {
  const status = el('loading')
  status.hidden = false
  document.querySelector('aside')!.inert = true
  try {
    if (planet?.seed !== seed) {
      status.textContent = 'Generating planet ' + seed + '…'
      await pause()
      const next = generatePlanet(seed, planet?.grid)
      status.textContent = 'Simulating ' + generations + ' generations…'
      await pause()
      const sorted = civilisation(next)
        .towns.slice()
        .sort((a, b) => b.population - a.population)
      if (!sorted.length) throw Error('No settlements on this planet. Try a different seed.')
      planet = next
      towns = sorted
      picker.replaceChildren(...towns.map((t) => new Option(t.name, String(t.cell))))
    }
    const town = towns.find((t) => t.cell === cellId) ?? towns[0]
    picker.value = String(town.cell)
    status.textContent = 'Surveying ' + town.name + '…'
    await pause()
    view = survey(town)
    focus = undefined
    details(town)
    fit()
    status.hidden = true
  } catch (error) {
    status.textContent = String(error)
  } finally {
    document.querySelector('aside')!.inert = false
  }
}

function survey(town: Town) {
  const { grid } = planet,
    i = town.cell
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const w = createPlanetWorld({ planet, frame }, 220000)
  const city = w.districts,
    place = city.places.find((p) => p.town === town)!
  const plan = city.plans.get(i)!
  const radius = place.radius
  const pages = Math.min(7, Math.ceil((radius * 1.35 + 2200) / (cell * tile)))
  const extent = pages * tile * cell
  const surfaces: { points: Point[]; material: number }[] = []
  city.drawSurface = (points, material) => surfaces.push({ points, material })
  for (let j = -pages; j < pages; j++) for (let k = -pages; k < pages; k++) generatePage(w, { x: k, z: j })
  surfaces.sort((a, b) => a.material - b.material)
  const lots = city.blocks.filter((b) => b !== undefined)
  const works = city.works.filter(
    (b) => Math.hypot(b.x, b.z) < extent && (b.kind || b.quay || b.mine || b.radius === 76),
  )
  const blocks = city.places
    .filter((p) => Math.max(Math.abs(p.x), Math.abs(p.z)) < extent + p.radius)
    .flatMap((p) => city.plans.get(p.town.cell)?.blocks ?? [])
  const lines = city.nearby(0, 0, extent * 1.42)
  const marks: (Point & { name: string })[] = works.map((b) => ({
    x: b.x,
    z: b.z,
    name: b.kind ? siteNames[b.kind] : b.quay ? (b.yard > 115 ? 'Cargo harbour' : 'Harbour') : b.mine ? 'Mine' : 'Fort',
  }))
  for (const b of blocks) if (b.zone === 'Hospital') marks.push({ x: b.x, z: b.z, name: 'Hospital' })
  const airports = w.airports.nearby(0, 0, extent)
  for (const a of airports) marks.push({ ...a, name: a.name })
  for (const p of city.places)
    if (p !== place && Math.hypot(p.x, p.z) < extent) marks.push({ ...p, name: p.town.name })
  const bridges: Point[] = []
  for (const arr of lots)
    for (let j = 0; j < arr.length; j += stride) {
      if (Math.floor(arr[j + 7]) !== 9) continue
      const x = arr[j],
        z = arr[j + 1]
      if (
        sample(w.h, x, z) > sample(w.water, x, z) ||
        bridges.some((b) => Math.hypot(b.x - x, b.z - z) < 260)
      )
        continue
      bridges.push({ x, z })
    }
  const shops = plan.fronts.filter((f) => f.shop)
  const market = shops.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0]
  if (market) marks.push({ ...market, name: 'Waterfront shops' })
  const landing = plan.fronts.find(
    (f) => f.pier && (!market || Math.hypot(market.x - f.x, market.z - f.z) > 550),
  )
  if (landing)
    marks.push({ x: landing.x + landing.s * 60, z: landing.z - landing.c * 60, name: 'Public pier' })
  for (const p of bridges) marks.push({ ...p, name: 'Bridge' })
  marks.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))
  const terrain = document.createElement('canvas')
  const size = (terrain.width = terrain.height = pages * tile * 4)
  const context = terrain.getContext('2d')!,
    data = context.createImageData(size, size)
  // Cover district fills with the finished shoreline, including river
  // channels that cut through only part of a waterfront block.
  const waterLayer = document.createElement('canvas')
  waterLayer.width = waterLayer.height = size
  const wet = context.createImageData(size, size)
  const step = cell / 2
  for (let j = 0; j < size; j++)
    for (let k = 0; k < size; k++) {
      const x = k * step - extent,
        z = j * step - extent
      const h = graded(city, x, z, sample(w.h, x, z)),
        water = sample(w.water, x, z),
        depth = water - h
      const relief = clamp((h - sample(w.h, x - step, z - step)) * 3, -16, 18)
      const at = ((Math.round(x / cell) & (N - 1)) + N * (Math.round(z / cell) & (N - 1))) * 4
      const field = w.landUse[at + 1] / 255
      const contour = h % 20 < 1 ? -5 : 0
      const shade = relief + contour + field * 9
      const shoal = 1 - clamp(depth / 50)
      const rgb =
        depth > 0
          ? [12 + 10 * shoal, 42 + 38 * shoal, 58 + 43 * shoal]
          : [47 + shade + field * 5, 62 + shade, 55 + shade - field * 8]
      const offset = 4 * (j * size + k)
      data.data.set([...rgb, 255], offset)
      if (depth > 0) wet.data.set([...rgb, 255], offset)
    }
  context.putImageData(data, 0, 0)
  waterLayer.getContext('2d')!.putImageData(wet, 0, 0)
  return { w, surfaces, terrain, waterLayer, extent, radius, plan, marks, lots, lines, blocks, airports }
}

function details(t: Town) {
  const society = civilisation(planet)
  el('country').textContent = [
    society.countries[t.country].name,
    t.capital ? 'Capital' : '',
    t.port ? 'Port' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  el('population').textContent = number(t.population)
  const graph = el('growth').querySelectorAll('path')
  const points = Array.from(
    t.history.subarray(t.founded),
    (pop, i) => (i * 240) / Math.max(1, generations - t.founded) + ',' + (43 - (pop * 41) / t.peak),
  )
  graph[0].setAttribute('d', 'M0,44L' + points.join(' ') + 'L240,44Z')
  graph[1].setAttribute('d', 'M' + points.join(' '))
  el('founded').textContent = 'Founded G' + t.founded
  el('generation').textContent = 'G' + generations
  const routes = society.routes.filter((r) => society.towns[r.from] === t || society.towns[r.to] === t)
  const roads = routes.filter((r) => !r.sea).length
  el('facts').innerHTML = `
    <div>Trade routes<b>${roads} land · ${routes.length - roads} sea</b></div>
    <div>Freight volume<b>${number(t.traffic)}</b></div>
    <div>Steel output<b>${number(t.industry)}</b></div>
    ${t.mine ? `<div>Mine<b>${minerals[t.mine]}</b></div>` : ''}
    <div>Site fertility<b>${Math.round(society.fertility[t.cell] * 100)}%</b></div>
    ${view.plan.fronts.length ? `<div>Promenade<b>${number(Math.round(view.plan.fronts.reduce((sum, f) => sum + 2 * f.half, 0)))} m</b></div>` : ''}
    <div>City blocks<b>${number(view.plan.blocks.length)}</b></div>`
  legend()
}

function legend() {
  const key = el('key')
  key.replaceChildren()
  for (const id of ['roads', 'buildings']) input(id).parentElement!.hidden = mode === streets
  modes.forEach((b, i) => b.setAttribute('aria-pressed', String(i === mode)))
  if (mode === districts)
    for (const zone of zones) {
      const button = document.createElement('button')
      const blocks = view.plan.blocks.filter((b) => b.zone === zone)
      button.innerHTML = `<i style="background:${colors[zone]}"></i>${zone}<span>${number(blocks.length)}</span>`
      button.setAttribute('aria-pressed', String(focus === zone))
      button.onclick = () => {
        focus = focus === zone ? undefined : zone
        legend()
        draw()
      }
      key.append(button)
    }
  function swatch(color: string, label: string) {
    const row = document.createElement('div')
    row.innerHTML = `<i style="background:${color}"></i>${label}`
    key.append(row)
  }
  if (mode === streets) {
    for (const [, meters, color, label] of strokes) swatch(color, label + ' · ' + meters + ' m')
    swatch('#ffede0', 'Bridge')
    const nodes = view.plan.junctions
    const counts = [...nodes].map((j) => j.links.length)
    for (const [degree, label] of [
      [4, 'Four or more exits'],
      [3, 'Three exits'],
      [1, 'Dead ends'],
    ] as const) {
      const row = document.createElement('div')
      row.innerHTML = `${label}<b>${number(counts.filter((n) => Math.min(n, 4) === degree).length)}</b>`
      key.append(row)
    }
  }
  if (mode === heights)
    heightColors.forEach((c, i) =>
      swatch(c, ['Under 10 m', '10 to 19 m', '20 to 39 m', '40 to 79 m', '80 m and above'][i]),
    )
  if (mode === ground)
    key.textContent = 'Finished terrain with 20 m contours. Select a block to read its terrace level.'
}
const strokes = [
  ['walk', 5, '#d6c196', 'Footpath'],
  ['local', 6.4, '#89938f', 'Local street'],
  ['track', 4, '#998973', 'Farm lane'],
  ['road', 9, '#e5e3d6', 'Regional road'],
  ['avenue', 16, '#f7d087', 'Avenue'],
  ['rail', 5, '#111619', 'Rail'],
] as const

function roof(style: number, height: number) {
  if (style === 11) return '#f2d4a0'
  if (style === 12) return '#c79b70'
  if (style >= 9) return '#ffede0'
  if (style >= 7) return '#ffc656'
  if (style >= 6) return ['#ca613d', '#799fbb', '#f9b644'][Math.floor(style * 10) % 3]
  if (style >= 5) return '#b8b2a1'
  if (mode === heights)
    return heightColors[height < 10 ? 0 : height < 20 ? 1 : height < 40 ? 2 : height < 80 ? 3 : 4]
  if (mode === ground) return '#b7b9ac8a'
  if (style === 4.75) return '#e7e4d7'
  if (style > 4.24 && style < 4.3)
    return ['#ca613d', '#799fbb', '#f9b644', '#669e88'][Math.round((style - 4.25) * 100)]
  if (style > 4.3 && style < 4.7)
    return ['#ef8b5a', '#53c7bf', '#ffd16b', '#d76b52'][Math.round((style - 4.35) * 10)]
  if (style >= 4.9) return '#ff6673'
  return ['#d6cbb9', '#f5c29e', '#dcc7ff', '#d9b670', '#dbc29e'][Math.floor(style)]
}

function path(points: Point[]) {
  ctx.beginPath()
  for (const p of points) ctx.lineTo(p.x, p.z)
  ctx.closePath()
}
const surfaceNames = [
  '',
  'Lawn',
  'Paved court',
  'Walkway',
  'Back garden',
  'Kitchen garden',
  'Patio',
  'Play court',
  'Crossing',
  'Loading yard',
  'Lorry bays',
]
function landscaping(lots: Float32Array[], visible: (x: number, z: number, margin?: number) => boolean) {
  function circle(x: number, z: number, r: number, color: string) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, z, r, 0, Math.PI * 2)
    ctx.fill()
  }
  for (const { points, material } of view.surfaces) {
    const [p, q, , r] = points
    if (material === crossing || !visible(p.x, p.z, 250)) continue
    path(points)
    ctx.fillStyle = [
      '',
      '#5c784a',
      '#958d7e',
      '#cbbda3',
      '#799751',
      '#86a457',
      '#80a155',
      '#ad6647',
      '',
      '#696968',
      '#51575b',
    ][material]
    ctx.fill()
    if (material === parking) {
      ctx.save()
      ctx.translate(p.x, p.z)
      ctx.rotate(Math.atan2(q.z - p.z, q.x - p.x))
      ctx.fillStyle = '#efe4b9'
      for (let x = 0; x <= 20; x += 5) ctx.fillRect(x, 0, 0.35, 18)
      ctx.restore()
      continue
    }
    if (material < garden || material === loading || scale < 0.55) continue
    ctx.save()
    ctx.translate(p.x, p.z)
    ctx.rotate(Math.atan2(q.z - p.z, q.x - p.x))
    const w = Math.hypot(q.x - p.x, q.z - p.z),
      d = Math.hypot(r.x - p.x, r.z - p.z)
    ctx.fillStyle = '#d2c4a5'
    ctx.fillRect(w / 2 - 0.85, 0, 1.7, d)
    if (material === patio) ctx.fillRect(0, 0, w, 0.47 * d)
    if (material === vegetables) {
      ctx.fillStyle = '#8c613c'
      for (let j = 1; j < 5; j++)
        for (const u of [1, w / 2 + 1.3]) ctx.fillRect(u, (d * j) / 5, w / 2 - 2.3, d / 11)
    }
    if (material === play) {
      ctx.strokeStyle = '#f0d0a6'
      ctx.lineWidth = 0.25
      ctx.strokeRect(1, 1, w - 2, d - 2)
      ctx.beginPath()
      ctx.arc(w / 2, d / 2, 2.8, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.restore()
  }
  if (scale > 0.34)
    for (const arr of lots)
      for (let j = 0; j < arr.length; j += stride) {
        const x = arr[j],
          z = arr[j + 1],
          style = arr[j + 7]
        if (style >= 3 || !visible(x, z)) continue
        const a = arr[j + 2],
          b = arr[j + 3],
          c = arr[j + 4],
          s = arr[j + 5]
        ctx.save()
        ctx.transform(c, s, -s, c, x, z)
        ctx.fillStyle = '#cabda3'
        ctx.fillRect(-a - 1, -b - 1, 2 * (a + 1), 2 * b + 1)
        ctx.fillRect(-1, -b - 5.8, 2, 6)
        ctx.restore()
      }
  for (const arr of view.w.districts.details)
    if (arr)
      for (let j = 0; j < arr.length; j += stride) {
        const x = arr[j],
          z = arr[j + 1],
          style = arr[j + 7]
        if (!visible(x, z) || (style >= counter && style < trailer)) continue
        const a = arr[j + 2],
          b = arr[j + 3]
        ctx.save()
        ctx.transform(arr[j + 4], arr[j + 5], -arr[j + 5], arr[j + 4], x, z)
        ctx.fillStyle = '#28342565'
        ctx.fillRect(0.7 - a, 0.6 - b, 2 * a, 2 * b)
        ctx.fillStyle =
          style === hedge
            ? '#31542e'
            : style === shed
              ? '#4a5051'
              : style === bench
                ? '#835235'
                : style === planter
                  ? '#526e3e'
                  : style === fountain
                    ? '#589caa'
                    : ['#e87248', '#58a18e', '#eeb951', '#6e93bf'][Math.round((style % 1) * 4)]
        if (style >= trailer)
          ctx.fillStyle = ['#b54725', '#356682', '#dfdcd0', '#dfdcd0'][Math.round((style % 1) * 4)]
        ctx.fillRect(-a, -b, 2 * a, 2 * b)
        if (style >= stall && style < counter) {
          ctx.strokeStyle = '#f5ecd0'
          ctx.lineWidth = 0.44
          ctx.strokeRect(-a, -b, 2 * a, 2 * b)
          if (style !== fountain) {
            ctx.fillStyle = ctx.strokeStyle
            for (let k = -a; k < a; k += 0.85) ctx.fillRect(k, -b, 0.36, 2 * b)
          }
        }
        ctx.restore()
      }
  for (const trees of view.w.districts.gardens)
    if (trees)
      for (let j = 0; j < trees.length; j += 4) {
        const x = trees[j],
          z = trees[j + 1],
          r = trees[j + 2] * 0.38
        if (!visible(x, z)) continue
        circle(x + 1.6, z + 1.5, r, '#172a21a6')
        circle(x, z, r, trees[j + 3] > 1.5 ? '#327045' : '#427338')
        if (scale > 1) circle(x - 0.6, z - 0.6, r * 0.67, '#8fb15188')
      }
}

function draw() {
  if (!view) return
  const width = canvas.clientWidth,
    height = canvas.clientHeight,
    ratio = canvas.width / width
  if (!width || !height) return
  const { terrain, extent, lines, blocks, lots, marks, airports } = view
  scale = clamp(scale, Math.max(width, height) / (extent * 2 - 2 * cell), 5)
  const rx = Math.max(0, extent - width / (2 * scale) - cell),
    rz = Math.max(0, extent - height / (2 * scale) - cell)
  cx = clamp(cx, -rx, rx)
  cz = clamp(cz, -rz, rz)
  const left = cx - width / (2 * scale),
    top = cz - height / (2 * scale)
  const visible = (x: number, z: number, margin = 135) =>
    x >= left - margin &&
    x <= left + width / scale + margin &&
    z >= top - margin &&
    z <= top + height / scale + margin
  ctx.setTransform(ratio * scale, 0, 0, ratio * scale, -left * ratio * scale, -top * ratio * scale)
  const layer = (image: HTMLCanvasElement) =>
    ctx.drawImage(image, -extent - cell / 4, -extent - cell / 4, 2 * extent, 2 * extent)
  layer(terrain)
  if (mode === districts) {
    for (const b of blocks) {
      if (!visible(b.x, b.z)) continue
      path(b.corners)
      ctx.fillStyle = colors[b.zone]
      ctx.globalAlpha = focus
        ? focus === b.zone
          ? 0.96
          : 0.045
        : b.zone === 'Park' || b.zone === 'Waterfront'
          ? 0.65
          : 0.33
      ctx.fill()
    }
    ctx.globalAlpha = 1

    ctx.fillStyle = focus === 'Waterfront' ? '#59bcb3' : '#907f69'
    for (const plan of view.w.districts.plans.values())
      for (const f of plan.fronts) {
        if (!visible(f.x, f.z)) continue
        ctx.save()
        ctx.translate(f.x, f.z)
        ctx.rotate(Math.atan2(f.s, f.c))
        ctx.fillRect(-f.half - 3, 0, f.half * 2 + 6, 39)
        ctx.restore()
      }
    if (!focus && scale > 0.18) landscaping(lots, visible)
    layer(view.waterLayer)
  }
  for (const port of view.w.districts.works) {
    if (!port.quay || !visible(port.x, port.z, port.radius)) continue
    ctx.save()
    ctx.translate(port.x, port.z)
    ctx.rotate(Math.atan2(port.s, port.c))
    ctx.fillStyle = '#817e70'
    const yard = port.yard + 24
    ctx.fillRect(-yard, -port.quay, yard + 24, 2 * port.quay)
    ctx.fillStyle = '#444b4c'
    ctx.fillRect(-35, -port.quay, 12, 2 * port.quay)
    ctx.fillRect(-yard, -6, yard - 35, 12)
    ctx.restore()
  }
  for (const a of airports) {
    ctx.save()
    ctx.translate(a.x, a.z)
    ctx.rotate(a.heading)
    ctx.fillStyle = '#252b30'
    for (const d of [0, a.parallel])
      if (d !== undefined) ctx.fillRect(d - a.halfWidth, -a.halfLength, 2 * a.halfWidth, 2 * a.halfLength)
    ctx.restore()
  }
  if (mode === streets || input('roads').checked) {
    ctx.lineCap = 'round'
    if (mode === districts && !focus && scale > 0.28) {
      ctx.strokeStyle = '#c4b8a2'
      for (const kind of ['local', 'avenue']) {
        ctx.beginPath()
        for (const l of lines) {
          if (!visible(l.x, l.z) || l.street !== kind) continue
          ctx.moveTo(l.x, l.z)
          ctx.lineTo(l.x + l.dx, l.z + l.dz)
        }
        ctx.lineWidth = (kind === 'local' ? 6.4 : 16) + 4.8
        ctx.stroke()
      }
    }
    for (const [kind, meters, color] of strokes) {
      ctx.beginPath()
      for (const l of lines) {
        if (!visible(l.x, l.z) || kind !== (l.street ?? (l.rail ? 'rail' : l.track ? 'track' : 'road')))
          continue
        ctx.moveTo(l.x, l.z)
        ctx.lineTo(l.x + l.dx, l.z + l.dz)
      }
      const size = Math.max(
        (kind === 'rail' || kind === 'local' ? (mode === streets ? 1 : 0.55) : mode === streets ? 2 : 1.2) /
          scale,
        meters,
      )
      ctx.lineWidth =
        size +
        (mode === districts && scale > 0.28 && (kind === 'local' || kind === 'avenue')
          ? 1
          : Math.max(3, 0.8 / scale))
      ctx.strokeStyle = '#1d2629'
      ctx.stroke()
      ctx.lineWidth = size
      ctx.strokeStyle = color
      ctx.stroke()
      if (kind === 'rail') {
        ctx.setLineDash([9, 11])
        ctx.lineWidth = Math.max(0.65 / scale, 2)
        ctx.strokeStyle = '#e3ded2'
        ctx.stroke()
        ctx.setLineDash([])
      }
    }
  }
  if (mode === districts && input('roads').checked && scale > 0.65) {
    ctx.fillStyle = '#fffae5'
    for (const { points, material } of view.surfaces) {
      const [p, q, , r] = points
      if (material !== crossing || !visible(p.x, p.z)) continue
      ctx.save()
      ctx.translate(p.x, p.z)
      ctx.rotate(Math.atan2(q.z - p.z, q.x - p.x))
      const step = Math.hypot(r.x - p.x, r.z - p.z) / 9
      for (let j = 0; j < 9; j++) ctx.fillRect(0, (j + 0.5) * step, 3.5, step * 0.5)
      ctx.restore()
    }
  }
  const buildings = mode !== streets && input('buildings').checked,
    roads = mode === streets || input('roads').checked
  for (let pass = 0; pass < 2; pass++)
    for (const arr of lots)
      for (let j = 0; j < arr.length; j += stride) {
        const x = arr[j],
          z = arr[j + 1],
          style = arr[j + 7],
          h = arr[j + 6]
        if (!visible(x, z) || (style >= 9 ? !roads : !buildings && (style < 5 || style >= 6))) continue
        const a = arr[j + 2],
          b = arr[j + 3],
          c = arr[j + 4],
          s = arr[j + 5]
        const cast = pass || style >= 5 ? 0 : Math.min(50, h * 0.46)
        const unit = ratio * scale
        ctx.setTransform(
          unit * c,
          unit * s,
          -unit * s,
          unit * c,
          unit * (x + cast - left),
          unit * (z + cast * 0.65 - top),
        )
        ctx.fillStyle = pass ? roof(style, h) : '#0c1419a6'
        ctx.globalAlpha =
          focus && mode === districts && style < 5 && !(focus === 'Waterfront' && style > 4.3 && style < 4.7)
            ? 0.23
            : 1
        if (style === 4.75) {
          ctx.beginPath()
          ctx.arc(0, 0, a, 0, 2 * Math.PI)
          ctx.fill()
          if (pass) {
            ctx.fillStyle = '#b75838'
            ctx.beginPath()
            ctx.arc(0, 0, 2.7, 0, 2 * Math.PI)
            ctx.fill()
          }
          continue
        }
        ctx.fillRect(-a, -b, 2 * a, 2 * b)
        if (pass && style === 11) {
          ctx.fillStyle = '#896747'
          ctx.fillRect(-a, -b, 2 * a, 1.3)
        }
        if (pass && scale > 0.5 && style < 5) {
          ctx.fillStyle = '#ffffff50'
          ctx.fillRect(-a, -b, 2 * a, 1.3)
          ctx.fillStyle = '#21273145'
          ctx.fillRect(-a, b - 2, 2 * a, 2)
          if (style > 4.3 && style < 4.7) {
            ctx.fillStyle = '#fff0cc'
            for (let u = -a; u < a; u += 4) ctx.fillRect(u, -b, 2, 3)
          } else if (style >= 3 && style < 4) {
            for (let u = -a + 2; u < a; u += 6) ctx.fillRect(u, 1 - b, 2, 2 * b - 3)
          } else if (style > 1 && style < 3) ctx.fillRect(-a / 2, -b / 2, a * 0.8, b * 0.7)
        }
      }
  ctx.globalAlpha = 1
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  if (input('labels').checked) {
    const written: number[][] = []
    ctx.font = '600 12px system-ui'
    ctx.textAlign = 'center'
    ctx.lineJoin = 'round'
    for (const m of marks) {
      const x = (m.x - left) * scale,
        z = (m.z - top) * scale
      if (
        x < 40 ||
        x > width - 40 ||
        z < 30 ||
        z > height - 36 ||
        written.some(([a, b]) => Math.abs(a - x) < 100 && Math.abs(b - z) < 56)
      )
        continue
      written.push([x, z])
      ctx.fillStyle =
        m.name === 'Hospital' ? '#ff8992' : m.name.toLowerCase().includes('harbour') ? '#8ff5ff' : '#fff'
      ctx.strokeStyle = '#10171c'
      ctx.lineWidth = 4
      ctx.strokeText(m.name, x, z - 10)
      ctx.fillText(m.name, x, z - 10)
      ctx.beginPath()
      ctx.arc(x, z, 3.4, 0, Math.PI * 2)
      ctx.stroke()
      ctx.fill()
    }
  }
  const length = [10, 20, 50, 100, 200, 500, 1000, 2000].filter((n) => n * scale <= 110).at(-1) ?? 10
  el('scale').textContent = length >= 1000 ? length / 1000 + ' km' : length + ' m'
  el('scale').style.width = length * scale + 'px'
}

function fit() {
  if (!view) return
  const xs = [-125, 125],
    zs = [-125, 125]
  for (const { x, z } of view.plan.blocks) {
    xs.push(x)
    zs.push(z)
  }
  for (const m of view.marks)
    if ((m.name === 'Harbour' || m.name === 'Cargo harbour') && Math.hypot(m.x, m.z) < view.radius + 650) {
      xs.push(m.x - 260, m.x + 260)
      zs.push(m.z - 260, m.z + 260)
    }
  cx = (Math.max(...xs) + Math.min(...xs)) / 2
  cz = (Math.max(...zs) + Math.min(...zs)) / 2
  scale =
    0.9 *
    Math.min(
      canvas.clientWidth / (Math.max(...xs) - Math.min(...xs) + 220),
      canvas.clientHeight / (Math.max(...zs) - Math.min(...zs) + 220),
    )
  el('readout').textContent = 'Drag to pan · Scroll or pinch to zoom'
  draw()
}
function zoom(factor: number, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
  if (!view) return
  const next = clamp(
    scale * factor,
    Math.max(canvas.clientWidth, canvas.clientHeight) / (2 * view.extent - 2 * cell),
    5,
  )
  cx += (x - canvas.clientWidth / 2) * (1 / scale - 1 / next)
  cz += (y - canvas.clientHeight / 2) * (1 / scale - 1 / next)
  scale = next
  draw()
}
const structures: Record<number, string> = {
  5: 'Quay',
  6: 'Cargo containers',
  7: 'Crane',
  8: 'Crane',
  9: 'Bridge',
  10: 'Rail bridge',
  11: 'Promenade',
  12: 'Public pier',
}
function inspect(u: number, v: number) {
  const x = cx + (u - canvas.clientWidth / 2) / scale,
    z = cz + (v - canvas.clientHeight / 2) / scale
  const b = view.blocks.find((b) => Math.abs(b.x - x) < 135 && Math.abs(b.z - z) < 135 && contains(b, x, z))
  const h = surfaceHeight(view.w, x, z),
    water = sample(view.w.water, x, z)
  const buildings = mode !== streets && input('buildings').checked
  const roads = mode === streets || input('roads').checked
  if (buildings || roads) {
    for (const arr of view.lots)
      for (let j = 0; j < arr.length; j += stride) {
        const dx = x - arr[j],
          dz = z - arr[j + 1]
        const style = arr[j + 7]
        if (Math.abs(dx) > 18 || Math.abs(dz) > 18 || (style >= 9 ? !roads : !buildings)) continue
        const c = arr[j + 4],
          s = arr[j + 5]
        const along = dx * c + dz * s
        if (Math.abs(along) <= arr[j + 2] && Math.abs(dz * c - dx * s) <= arr[j + 3]) {
          const beam = style > 11 && style < 12
          const top = (style >= 9 && style < 11) || beam ? deckTop(arr[j + 6], style, along) : arr[j + 6]
          const kind = beam ? 'Bridge truss' : style === 12.5 ? 'Bridge pier' :
            structures[Math.floor(style)] ??
            (style === 4.75
              ? 'Storage tank'
              : style > 4.24 && style < 4.3
                ? 'Cargo containers'
                : style > 4.3 && style < 4.7
                  ? 'Waterfront shop'
                  : (b?.zone ?? 'Building'))
          el('readout').textContent =
            style >= 5
              ? kind + ' · ' + Math.round(top) + ' m elevation'
              : `${kind} · ${Math.round(arr[j + 6])} m tall · Ground ${Math.round(h)} m`
          return
        }
      }
  }
  if (b && mode === districts && h >= water && scale > 0.18) {
    for (let i = view.surfaces.length - 1; i >= 0; i--) {
      const found = view.surfaces[i],
        points = found.points
      if (!(
        Math.abs(points[0].x - x) < 250 &&
        Math.abs(points[0].z - z) < 250 &&
        contains({ corners: points }, x, z)
      ))
        continue
      if (found.material >= 3) {
        el('readout').textContent =
          surfaceNames[found.material] + ' · ' + b.zone + ' · ' + Math.round(h) + ' m elevation'
        return
      }
    }
  }
  el('readout').textContent =
    h < water
      ? 'Water · ' + Math.round(water - h) + ' m deep'
      : (b ? b.zone + ' · ' : '') +
        Math.round(h) +
        ' m elevation' +
        (b && b.zone !== 'Park' ? ' · Terrace ' + b.level.toFixed(0) + ' m' : '')
}
new ResizeObserver(() => {
  const dpr = Math.min(devicePixelRatio, 2)
  canvas.width = canvas.clientWidth * dpr
  canvas.height = canvas.clientHeight * dpr
  draw()
}).observe(canvas)
canvas.onwheel = (e) => {
  e.preventDefault()
  zoom(Math.exp(-e.deltaY * 0.002), e.offsetX, e.offsetY)
}
const pointers = new Map<number, Point>()
canvas.onpointerdown = (e) => {
  canvas.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId, { x: e.offsetX, z: e.offsetY })
}
canvas.onpointermove = (e) => {
  if (!view) return
  const p = pointers.get(e.pointerId),
    x = e.offsetX,
    z = e.offsetY
  if (!p) {
    inspect(x, z)
    return
  }
  const other = [...pointers.values()].find((a) => a !== p)
  if (other)
    zoom(
      Math.hypot(other.x - x, other.z - z) / Math.max(1, Math.hypot(other.x - p.x, other.z - p.z)),
      (other.x + x) / 2,
      (other.z + z) / 2,
    )
  else {
    cx -= (x - p.x) / scale
    cz -= (z - p.z) / scale
    draw()
  }
  pointers.set(e.pointerId, { x, z })
}
canvas.onlostpointercapture = (e) => pointers.delete(e.pointerId)
canvas.onclick = (e) => {
  if (view) inspect(e.offsetX, e.offsetY)
}
el('fit').onclick = fit
el('plus').onclick = () => zoom(1.5)
el('minus').onclick = () => zoom(1 / 1.5)
el('toggle').onclick = () => {
  const open = document.querySelector('aside')!.classList.toggle('open')
  el('toggle').setAttribute('aria-expanded', String(open))
}
modes.forEach(
  (b, i) =>
    (b.onclick = () => {
      mode = i
      focus = undefined
      legend()
      draw()
    }),
)
for (const id of ['roads', 'labels', 'buildings']) input(id).onchange = draw
picker.onchange = () => load(planet.seed, Number(picker.value))
for (const [id, d] of [
  ['prev', -1],
  ['next', 1],
] as const)
  el(id).onclick = () => {
    if (towns) load(planet.seed, towns[(picker.selectedIndex + d + towns.length) % towns.length].cell)
  }
el('go').onclick = () => {
  const seed = input('seed')
  if (seed.reportValidity() && seed.value) load(seed.valueAsNumber)
}
input('seed').onkeydown = (e) => {
  if (e.key === 'Enter') el('go').click()
}
load(458, Number(new URLSearchParams(location.search).get('city') ?? NaN))
