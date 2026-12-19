import { reserved } from './airports.ts'
import { siteNames } from './infrastructure.ts'
import { convergence, direction, project, radiusM, type Atlas } from './chart.ts'
import { civilisation } from './civilisation.ts'
import { lots, type Block } from './cityPlan.ts'
import { latitudeCooling } from './climate.ts'
import { districtPlan, onPromenade, onStreet, stride } from './districts.ts'
import type { Planet, Vector } from './geology.ts'
import { smooth } from './noise.ts'
import { perspective } from './planetCamera.ts'
import { cellAt } from './sphere.ts'
import { airfields, planetAirports } from './planetSites.ts'

export type Chart = { frame: number[]; plan: ReturnType<typeof districtPlan> }
type Landmark = { unit: Vector; name: string; height: number }

// At wider scales the route graph is drawn directly on the globe.
export const regionalSpan = 85000

export function mapChart(atlas: Atlas): Chart {
  const fields = planetAirports(atlas).nearby(0, 0, 35000)
  return { frame: atlas.frame, plan: districtPlan(atlas, fields, 25000) }
}

function roofColour(style: number) {
  if (style >= 7) return '#ffc455'
  if (style >= 6) return '#b8623d'
  if (style >= 5) return '#bcb29d'
  if (style >= 4.9) return '#e98472'
  if (style >= 4.3) return '#d69856'
  if (style >= 3) return '#929ca0'
  if (style >= 2) return '#c9dbe3'
  return style % 1 < 0.47 ? '#c47b56' : '#e7d2ab'
}

const blocks = {
  Houses: '#8a9875',
  Apartments: '#bdab94',
  'High-rise': '#9daab2',
  Industry: '#918c84',
  Park: '#54804c',
  Hospital: '#d3bcb0',
  Waterfront: '#b3ad93',
}

// A north-up sheet in chart metres. The terrain shader drapes it over
// the same mesh that handles picking, so roads cannot float above a ridge.
export function surfaceMap() {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const size = 2048
  canvas.width = canvas.height = size
  let remote: Chart | undefined, previous: Chart['plan'] | undefined
  let rootX = 0,
    rootZ = 0,
    width = 0,
    axes: number[] = []
  // A block belongs to one immutable survey. Reuse its eligible lots as
  // the camera crosses texture scales, and release them with the chart.
  const parcels = new WeakMap<Block, number[]>()
  let shadowX = 0, shadowZ = 0
  const buildings: number[] = []
  const places: Landmark[] = []
  function paint(atlas: Atlas, chart?: Chart) {
    const { planet } = atlas
    const px = size / width
    ctx.setTransform(px, 0, 0, px, size / 2 - rootX * px, size / 2 - rootZ * px)
    ctx.clearRect(rootX - width, rootZ - width, 2 * width, 2 * width)
    ctx.lineCap = ctx.lineJoin = 'round'
    buildings.length = places.length = 0
    const visible = (x: number, z: number, r = 0) =>
      Math.max(Math.abs(x - rootX), Math.abs(z - rootZ)) < width / 2 + r
    const roads = [new Path2D(), new Path2D(), new Path2D(), new Path2D()]
    const fields = planetAirports(atlas).nearby(rootX, rootZ, width + 3000)
    if (!chart) {
      const { grid: g } = planet,
        s = civilisation(planet)
      const point = (i: number) => project(atlas.frame, [g.x[i], g.y[i], g.z[i]])
      for (const r of s.routes) {
        if (r.sea) continue
        const line = roads[r.rail ? 3 : 2]
        let draw = false
        for (const i of r.path) {
          const { x, z } = point(i)
          if (!visible(x, z, 5000)) {
            draw = false
            continue
          }
          if (draw) line.lineTo(x, z)
          else line.moveTo(x, z)
          draw = true
        }
      }
    } else {
      const { plan } = chart
      const mark = (x: number, z: number, name: string, height: number) =>
        places.push({ unit: direction(chart.frame, x, z), name, height })
      const lines = plan.nearby(rootX, rootZ, width * 0.72 + 180)
      for (const l of lines) {
        if (!visible(l.x, l.z, 140)) continue
        const line = roads[l.rail ? 3 : l.track || l.street === 'walk' ? 0 : l.street === 'local' ? 1 : 2]
        line.moveTo(l.x, l.z)
        line.lineTo(l.x + l.dx, l.z + l.dz)
      }
      function box(
        x: number,
        z: number,
        a: number,
        d: number,
        c: number,
        s: number,
        h: number,
        style: number,
      ) {
        if (!visible(x, z, 30)) return
        ctx.save()
        ctx.transform(c, s, -s, c, x, z)
        if (style < 5) {
          ctx.globalAlpha = 1 - smooth(8000, 42000, width)
          buildings.push(x - rootX, z - rootZ, a, d, c, s, h, style)
        }
        ctx.fillStyle = roofColour(style)
        ctx.fillRect(-a, -d, 2 * a, 2 * d)
        ctx.restore()
      }
      function drawLots(a: number[]) {
        for (let i = 0; i < a.length; i += stride)
          box(a[i], a[i + 1], a[i + 2], a[i + 3], a[i + 4], a[i + 5], a[i + 6], a[i + 7])
      }
      for (const [id, town] of plan.plans) {
        const site = plan.places.find((p) => p.town.cell === id)!
        if (!visible(site.x, site.z, site.radius * 1.3 + 300)) continue
        const cooling = latitudeCooling(planet.grid.y[id])
        const works = plan.works.filter(
          (p) => Math.hypot(p.x - site.x, p.z - site.z) < site.radius * 1.3 + p.radius + 300,
        )
        for (const b of town.blocks) {
          if (!visible(b.x, b.z, 160)) continue
          ctx.beginPath()
          for (const p of b.corners) ctx.lineTo(p.x, p.z)
          if (b.zone === 'Hospital') mark(b.x, b.z, 'Hospital', b.level)
          // Match the flight view's lawn fade, leaving roads and roofs visible.
          ctx.globalAlpha = 1 - smooth(2550, 2920, b.level + cooling)
          ctx.fillStyle = blocks[b.zone] + 'da'
          ctx.fill()
          ctx.globalAlpha = 1
          if (width > 42000) continue
          let cached = parcels.get(b)
          if (!cached) {
            const accepted: number[] = []
            const local = plan.nearby(b.x, b.z, 160)
            const coast = town.fronts.filter((f) => Math.abs(f.x - b.x) < 240 && Math.abs(f.z - b.z) < 240)
            lots(b, site.town.population, (x, z, a, d, c, s, h, style) => {
              if (
                works.some((p) => plan.occupies(p, x, z)) ||
                fields.some((p) => reserved(p, x, z)) ||
                onPromenade(coast, x, z) ||
                onStreet(local, x, z, a, d, c, s)
              )
                return
              accepted.push(x, z, a, d, c, s, h, style)
            })
            parcels.set(b, accepted)
            cached = accepted
          }
          drawLots(cached)
        }
        for (const f of town.fronts) {
          if (!visible(f.x, f.z, 120)) continue
          box(f.x, f.z, f.half + 2, 7, f.c, f.s, 0, 5)
          if (f.pier) box(f.x + f.s * 32, f.z - f.c * 32, 4, 32, f.c, f.s, 0, 5)
          if (f.shop) box(f.shop.x, f.shop.z, 8, 7, f.c, f.s, f.shop.height, 4.35)
          if (f.terrace)
            box(f.terrace.x, f.terrace.z, 8, 7, f.c, f.s, 10 + (f.roll % 11), 1 + (f.roll % 64) / 100)
        }
      }
      for (const p of plan.works) {
        if (!visible(p.x, p.z, p.radius)) continue
        if (p.quay) mark(p.x, p.z, p.yard > 115 ? 'Cargo harbour' : 'Harbour', 3)
        if (p.kind) mark(p.x, p.z, siteNames[p.kind], p.level)
        else if (p.mine || p.radius === 76)
          mark(
            p.x,
            p.z,
            p.mine ? 'Mine' : 'Fort',
            planet.height[cellAt(planet.grid.size, ...direction(chart.frame, p.x, p.z))],
          )
        if (p.quay)
          box(p.x - (p.c * p.yard) / 2, p.z - (p.s * p.yard) / 2, p.yard / 2 + 17, p.quay, p.c, p.s, 0, 5)
        drawLots(p.lots)
      }
    }
    // Project shadows onto the chart before stroking the routes so the
    // street network remains legible even at low sun.
    if (shadowX || shadowZ) {
      ctx.fillStyle = '#18243155'
      ctx.globalAlpha = 1 - smooth(6000, 24000, width)
      for (let i = 0; i < buildings.length; i += stride) {
        const c = buildings[i+4], s = buildings[i+5], h = buildings[i+6]
        if (h * px < 1) continue
        const u = h * (shadowX * c + shadowZ * s), v = h * (shadowZ * c - shadowX * s)
        const a = buildings[i+2] * (u < 0 ? -1 : 1), d = buildings[i+3] * (v < 0 ? -1 : 1)
        ctx.save()
        ctx.transform(c, s, -s, c, buildings[i] + rootX, buildings[i+1] + rootZ)
        ctx.beginPath()
        ctx.moveTo(-a, -d)
        ctx.lineTo(a, -d)
        ctx.lineTo(a + u, -d + v)
        ctx.lineTo(a + u, d + v)
        ctx.lineTo(-a + u, d + v)
        ctx.lineTo(-a, d)
        ctx.fill()
        ctx.restore()
      }
      ctx.globalAlpha = 1
    }
    for (const outline of [true, false])
      roads.forEach((road, i) => {
        ctx.globalAlpha = i === 0 ? 1 - smooth(8000, 20000, width)
          : i === 1 ? 1 - smooth(22000, 54000, width) : 1
        ctx.strokeStyle = outline ? '#292e31ce' : ['#dacbb8', '#dedacf', '#ffd27a', '#593f38'][i]
        ctx.lineWidth = Math.max([4, 8, 15, 5][i], [.85, 1.2, 2.2, 1.35][i] / px) + (outline ? 1.2 / px : 0)
        ctx.stroke(road)
        ctx.globalAlpha = 1
      })
    for (const a of fields) {
      ctx.save()
      ctx.translate(a.x, a.z)
      ctx.rotate(a.heading)
      const h = a.halfLength,
        w = Math.max(a.halfWidth, 1.75 / px)
      for (const u of a.parallel ? [0, a.parallel] : [0]) {
        ctx.fillStyle = '#ece5d1'
        ctx.fillRect(u - w - 5, -h - 5, 2 * w + 10, 2 * h + 10)
        ctx.fillStyle = a.dirt ? '#b68956' : '#29353c'
        ctx.fillRect(u - w, -h, 2 * w, 2 * h)
        if (a.dirt) continue
        ctx.fillStyle = 'white'
        for (let i = 40 - h; i < h - 30; i += 60) ctx.fillRect(u - 1.6, i, 3.2, 30)
      }
      ctx.restore()
    }
  }
  return (planet: Planet, frame: number[], span: number, tilt: number, moving: boolean, local?: Chart, sun: Vector = [-.622, .466, .629]) => {
    const focus = frame.slice(6)
    const close = (chart: Chart | undefined, r: number) => {
      if (!chart) return
      const { x, z } = project(chart.frame, focus)
      if (Math.hypot(x, z) < r) return chart
    }
    let chart = close(local, 20000) ?? (span < 33000 ? close(remote, 8000) : undefined)
    if (!chart && span < 33000 && !moving) {
      chart = remote = mapChart({ planet, frame })
    }
    const next = Math.max(750, span * (1.35 + 1.1 * smooth(0, 1, tilt)))
    const same = previous === chart?.plan && axes.length > 0
    if (!same) axes = chart?.frame ?? frame
    let at = project(axes, focus)
    const angle = convergence(axes, at.x, at.z)
    let c = Math.cos(angle), s = Math.sin(angle)
    const length = smooth(0, .24, sun[2]) / Math.max(.75, sun[2])
    const dx = (s * sun[1] - c * sun[0]) * length, dz = (s * sun[0] + c * sun[1]) * length
    const repaint =
      !same ||
      (!!chart && Math.hypot(dx - shadowX, dz - shadowZ) > .05) ||
      (width > 42000) !== (next > 42000) ||
      Math.max(Math.abs(at.x - rootX), Math.abs(at.z - rootZ)) > width * 0.13 ||
      next > width * 1.12 ||
      next < width * 0.72
    if (repaint) {
      if (!chart) {
        axes = frame
        at = { x: 0, z: 0 }
        c = 1
        s = 0
      }
      previous = chart?.plan
      rootX = at.x
      rootZ = at.z
      width = next
      shadowX = dx
      shadowZ = dz
      paint({ planet, frame: axes }, chart)
    }
    return {
      canvas,
      buildings,
      places,
      repaint,
      width,
      transform: [at.x - rootX, at.z - rootZ, c, -s],
    }
  }
}

// Points are placed in CSS pixels. In perspective the camera orbits the
// selected terrain sample. Suppress distant pins above the local horizon.
export function surfacePins(
  ctx: CanvasRenderingContext2D,
  planet: Planet,
  frame: number[],
  scale: number,
  width: number,
  height: number,
  selected: number,
  tilt: number,
  bearing: number,
  places?: Landmark[],
) {
  const { grid: g } = planet,
    society = civilisation(planet)
  const span = (Math.max(width, height) * radiusM) / scale
  const hits: { x: number; y: number; w: number; target: number | Vector }[] = []
  const focus = Math.max(0, planet.height[cellAt(g.size, frame[6], frame[7], frame[8])])
  const s = Math.sin(bearing),
    c = Math.cos(bearing)
  function projectPin(a: number, b: number, d: number, elevation: number) {
    const dot = (k: number) => frame[k] * a + frame[k + 1] * b + frame[k + 2] * d
    const up = dot(6)
    if (up < 0.04) return
    let x = dot(0) * scale,
      y = dot(3) * scale
    if (tilt) {
      const north = x * s + y * c
      const z = (((elevation + radiusM) * up - radiusM - focus) * scale) / radiusM
      const distance = 0.86 * Math.max(width, height)
      const depth = distance + perspective(tilt) * (north * Math.sin(tilt) - z * Math.cos(tilt))
      if (depth < distance * 0.2 || depth > distance * 2.35 || span < 350) return
      x = ((x * c - y * s) * distance) / depth
      y = ((north * Math.cos(tilt) + z * Math.sin(tilt)) * distance) / depth
    }
    return { x: width / 2 + x, y: height / 2 - y }
  }
  ctx.save()
  ctx.lineJoin = ctx.lineCap = 'round'
  if (span > regionalSpan && span < 420000) {
    ctx.beginPath()
    for (const route of society.routes) {
      if (route.sea) continue
      let connected = false
      for (const i of route.path) {
        const p = projectPin(g.x[i], g.y[i], g.z[i], 0)
        if (!p) {
          connected = false
          continue
        }
        if (connected) ctx.lineTo(p.x, p.y)
        else ctx.moveTo(p.x, p.y)
        connected = true
      }
    }
    ctx.lineWidth = 2.6
    ctx.strokeStyle = '#19212880'
    ctx.stroke()
    ctx.lineWidth = 1.1
    ctx.strokeStyle = '#ffd994c9'
    ctx.stroke()
  }
  const visible: {
    x: number
    y: number
    target: number | Vector
    name: string
    priority: number
    airport?: boolean
    capital?: boolean
  }[] = []
  function add(cell: number, name: string, priority: number, airport = false, capital = false) {
    const p = projectPin(g.x[cell], g.y[cell], g.z[cell], planet.height[cell])
    if (!p || p.x < 6 || p.y < 6 || p.x > width - 6 || p.y > height - 6) return
    visible.push({
      ...p,
      target: cell,
      name,
      priority: cell === selected ? Infinity : priority,
      airport,
      capital,
    })
  }
  for (const t of society.towns) {
    if (!t.population || (span > 140000 && t.population < (span - 140000) * 0.25 && !t.capital)) continue
    if (span > 700000 && t.population < 100000) continue
    const major = t.capital || t.population > 50000
    const name = span < 110000 || t.population > span * 0.24 || (major && span < 450000) ? t.name : ''
    add(t.cell, name, t.population + (t.capital ? 300000 : 0), false, t.capital)
  }
  if (places && span < 20000)
    for (const place of places) {
      const p = projectPin(...place.unit, place.height)
      if (p && p.x > 6 && p.x < width - 6 && p.y > 6 && p.y < height - 6)
        visible.push({ ...p, target: place.unit, name: place.name, priority: 0 })
    }
  if (span < 380000)
    for (const a of airfields(planet)) {
      if (span > 145000 && !a.parallel) continue
      const served = span < 105000 && a.town !== undefined && society.towns[society.market[a.town]]?.name
      add(
        cellAt(g.size, ...a.unit),
        served ? served + ' Airport · ' + a.name : a.name,
        a.parallel ? 180000 : 22000,
        true,
      )
    }
  visible.sort((a, b) => b.priority - a.priority)
  const used: { x: number; y: number; w: number }[] = []
  for (const { target, name, x, y, airport, capital, priority } of visible) {
    const active = target === selected
    const r = airport ? 6 : span > 420000 ? 2 : capital ? 4.8 : priority > 25000 ? 3.6 : 2.6
    const gap = span > 420000 ? 16 : 6
    if (!active && used.some((p) => Math.abs(p.y - y) < gap + 5 && x >= p.x - gap && x < p.x + p.w + gap)) continue
    ctx.fillStyle = airport
      ? '#81ddff'
      : typeof target !== 'number'
        ? '#9df3dd'
        : capital
          ? '#ffd36a'
          : '#fff3d4'
    ctx.strokeStyle = '#111b24'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    if (airport) {
      ctx.beginPath()
      ctx.moveTo(x - 1.6, y + 3)
      ctx.lineTo(x + 1.6, y - 3)
      ctx.lineWidth = 2.5
      ctx.stroke()
    }
    used.push({ x: x - r, y, w: 2 * r })
    hits.push({ x: x - 8, y, w: 16, target })
    if (!name || y < 50 || y > height - 30) continue
    ctx.font = (active || capital ? 'bold 14' : '600 12') + 'px system-ui'
    const offset = active || Math.hypot(x - width / 2, y - height / 2) < 20 ? 23 : r + 5
    const label =
      airport && ctx.measureText(name).width + offset + 8 > Math.max(x, width - x)
        ? name.split(' · ').at(-1)!
        : name
    const w = ctx.measureText(label).width
    for (const left of [x + offset, x - w - offset]) {
      if (
        left < 6 ||
        left + w > width - 8 ||
        used.some((p) => Math.abs(p.y - y) < 18 && left < p.x + p.w + 4 && left + w + 4 > p.x)
      )
        continue
      used.push({ x: left, y, w })
      hits.push({ x: left, y, w, target })
      ctx.lineWidth = 3.5
      ctx.strokeText(label, left, y + 4)
      ctx.fillText(label, left, y + 4)
      break
    }
  }
  ctx.restore()
  return (x: number, y: number) =>
    hits.find((p) => Math.abs(p.y - y) < 9 && x >= p.x && x <= p.x + p.w)?.target
}
