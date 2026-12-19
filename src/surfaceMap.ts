import { airportLayout } from './airportBuildings.ts'
import { reserved } from './airports.ts'
import { bases, siteNames } from './infrastructure.ts'
import { convergence, direction, project, radiusM, type Atlas } from './chart.ts'
import { civilisation } from './civilisation.ts'
import { lots, type Block } from './cityPlan.ts'
import { latitudeCooling } from './climate.ts'
import { planDistricts, onPromenade, onStreet, streetLamps, stride } from './districts.ts'
import type { Planet, Vector } from './geology.ts'
import { complete } from './generation.ts'
import { blockDetails, roof } from './mapDetails.ts'
import { smooth } from './noise.ts'
import { perspective } from './planetCamera.ts'
import { cellAt } from './sphere.ts'
import { airfields, planetAirports } from './planetSites.ts'

export type Chart = ReturnType<typeof mapChart>
type Landmark = { unit: Vector; name: string; height: number }

// At wider scales the route graph is drawn directly on the globe.
export const regionalSpan = 85000

export function mapChart(atlas: Atlas) {
  return complete(surveyMap(atlas))
}

export function* surveyMap(atlas: Atlas, range = 25000) {
  const fields = planetAirports(atlas).nearby(0, 0, 35000)
  return { frame: atlas.frame, plan: yield* planDistricts(atlas, fields, range) }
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

// Both the flight planner and the geology viewer use the same lots and routes.
// The viewer supplies its own lighting and 3D buildings.
export function surfaceMap(flat = false) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  let size = 2048
  canvas.width = canvas.height = size
  let remote: Chart | undefined, previous: Chart['plan'] | undefined
  let rootX = 0,
    rootZ = 0,
    width = 0,
    axes: number[] = []
  // A block belongs to one immutable survey. Reuse its eligible lots as
  // the camera crosses texture scales, and release them with the chart.
  const parcels = new WeakMap<Block, number[]>()
  const gardens = new WeakMap<Block, ReturnType<typeof blockDetails>>()
  let extent = 0, displayScale = 1, deferred = false
  let halfX = 0, halfZ = 0
  let shadowX = 0, shadowZ = 0, night = 0
  const buildings: number[] = []
  const places: Landmark[] = []
  function paint(atlas: Atlas, moving: boolean, chart?: Chart) {
    deferred = false
    const { planet } = atlas
    const px = size / width
    ctx.setTransform(px, 0, 0, px, size / 2 - rootX * px, size / 2 - rootZ * px)
    ctx.clearRect(rootX - width, rootZ - width, 2 * width, 2 * width)
    ctx.lineCap = ctx.lineJoin = 'round'
    buildings.length = places.length = 0
    const visible = (x: number, z: number, r = 0) =>
      Math.abs(x - rootX) < halfX + r && Math.abs(z - rootZ) < halfZ + r
    const crossings: Path2D[] = []
    const lamps = new Path2D(), windows = new Path2D()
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
        if (night && extent < 26000) streetLamps(l, Math.hypot(l.dx, l.dz), (x, z, _, kind) => {
          const r = Math.max(kind === 2 ? 2 : 1, (kind === 2 ? 1.5 : .85) / px)
          lamps.moveTo(x + r, z)
          lamps.arc(x, z, r, 0, Math.PI * 2)
        })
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
        if (!visible(x, z, Math.max(30, a + d, h * 1.4))) return
        if (style < 5) buildings.push(x - rootX, z - rootZ, a, d, c, s, h, style)
        if (night && h > 4 && extent < 14000 && (style * 103 + h) % 3 > 1) {
          const r = Math.min(a * .55, Math.max(1.3, .85 / px))
          windows.rect(x + d * s - r, z - d * c - r, 2 * r, 2 * r)
        }
        if (style < 5) return
        ctx.save()
        ctx.transform(c, s, -s, c, x, z)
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
          if (extent >= (flat ? 24000 : 42000)) continue
          let cached = parcels.get(b)
          let detail = gardens.get(b)
          const landscape = flat && extent < 3400
          // Keep the streets and roofs live through a gesture. A fast zoom
          // can pass hundreds of gardens that will never be on screen again.
          if (landscape && !detail && moving) deferred = true
          if (!cached || (landscape && !detail && !moving)) {
            const local = plan.nearby(b.x, b.z, 160)
            const coast = town.fronts.filter((f) => Math.abs(f.x - b.x) < 240 && Math.abs(f.z - b.z) < 240)
            const clear = (x: number, z: number, a: number, d: number, c: number, s: number) =>
              !works.some((p) => plan.occupies(p, x, z)) &&
              !fields.some((p) => reserved(p, x, z)) &&
              !onPromenade(coast, x, z) &&
              !onStreet(local, x, z, a, d, c, s)
            if (!cached) {
              const accepted: number[] = []
              lots(b, site.town.population, (x, z, a, d, c, s, h, style) => {
                if (clear(x, z, a, d, c, s)) accepted.push(x, z, a, d, c, s, h, style)
              })
              parcels.set(b, accepted)
              cached = accepted
            }
            if (landscape && !moving) {
              detail = blockDetails(b, cached, p => clear(p.x, p.z, p.a, p.d, p.c, p.s))
              gardens.set(b, detail)
            }
          }
          if (landscape && detail) {
            for (const [colour, path] of detail.paths) {
              ctx.fillStyle = colour
              ctx.fill(path)
            }
            crossings.push(detail.crossings)
          }
          drawLots(cached)
        }
        for (const f of town.fronts) {
          if (!visible(f.x, f.z, 120)) continue
          ctx.beginPath()
          for (const p of f.walk) ctx.lineTo(p.x, p.z)
          ctx.fillStyle = roofColour(5)
          ctx.fill()
          if (f.pier) box(f.x + f.s * 24, f.z - f.c * 24, 4, 40, f.c, f.s, 0, 5)
          if (f.shop) box(f.shop.x, f.shop.z, 8, 7, f.c, f.s, f.shop.height, f.shop.style)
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
        if (flat && p.kind) {
          ctx.save()
          ctx.transform(p.c, p.s, -p.s, p.c, p.x, p.z)
          ctx.fillStyle = '#ada58e'
          if (p.kind === 'depot') ctx.fillRect(-93, -55, 190, 114)
          if (p.kind === 'mine') {
            ctx.fillRect(-276, -142, 128, 284)
            for (let r = 238; r > 20; r -= 36) {
              ctx.beginPath()
              ctx.ellipse(35, 0, r / 1.21, r, 0, 0, Math.PI * 2)
              ctx.fill()
              ctx.strokeStyle = '#635144'
              ctx.lineWidth = 6
              ctx.stroke()
              ctx.fillStyle = '#49382dab'
            }
          }
          if (p.base) {
            const { u, v } = p.base
            const large = p.base === bases[2]
            ctx.fillStyle = '#93976d'
            ctx.fillRect(-u, -v, 2 * u, 2 * v)
            ctx.strokeStyle = ctx.fillStyle = '#414949'
            ctx.lineWidth = 10
            ctx.strokeRect(10 - u, 10 - v, 2 * u - 20, 2 * v - 20)
            const pads = large ? [-48, 48] : p.base === bases[1] ? [-23] : []
            for (const z of large ? [-94, -48, 0, 48, 94] : pads.length ? [-48, 0, 48] : [0])
              ctx.fillRect(10 - u, z - 5, 2 * u - 20, 10)
            ctx.lineWidth = 4
            ctx.strokeStyle = '#ffe494'
            for (const x of pads) {
              ctx.beginPath()
              ctx.arc(x, 0, 30, 0, Math.PI * 2)
              ctx.moveTo(x - 8, -14)
              ctx.lineTo(x - 8, 14)
              ctx.moveTo(x + 8, -14)
              ctx.lineTo(x + 8, 14)
              ctx.moveTo(x - 8, 0)
              ctx.lineTo(x + 8, 0)
              ctx.fill()
              ctx.stroke()
            }
          }
          ctx.restore()
        }
        drawLots(p.lots)
      }
    }
    // Project shadows onto the chart before stroking the routes so the
    // street network remains legible even at low sun.
    if ((shadowX || shadowZ) && extent < 24000) {
      ctx.fillStyle = '#18243155'
      ctx.globalAlpha = 1 - smooth(6000, 24000, extent)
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
    // Roofs cover their own shadows and any paving beneath them.
    ctx.globalAlpha = 1 - (flat ? smooth(12500, 24000, extent) : smooth(8000, 42000, extent))
    for (let i = 0; i < buildings.length; i += stride) {
      const a = buildings[i+2], d = buildings[i+3], style = buildings[i+7]
      ctx.save()
      ctx.transform(buildings[i+4], buildings[i+5], -buildings[i+5], buildings[i+4],
        buildings[i] + rootX, buildings[i+1] + rootZ)
      ctx.fillStyle = roofColour(style)
      ctx.fillRect(-a, -d, 2 * a, 2 * d)
      if (flat && Math.min(a, d) * px > 1.3) roof(ctx, a, d, buildings[i+6], style, px)
      ctx.restore()
    }
    ctx.globalAlpha = 1
    if (night) {
      ctx.globalCompositeOperation = 'source-atop'
      ctx.globalAlpha = .77 * night
      ctx.fillStyle = '#071428'
      ctx.fillRect(rootX - width, rootZ - width, width * 2, width * 2)
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
    }
    for (const outline of [true, false])
      roads.forEach((road, i) => {
        ctx.globalAlpha = i === 0 ? 1 - smooth(8000, 20000, extent)
          : i === 1 ? 1 - smooth(22000, 54000, extent) : 1
        ctx.strokeStyle = outline ? '#292e31ce' : ['#dacbb8', '#f4ecda', '#ffd27a', '#593f38'][i]
        const weight = flat ? displayScale : px
        ctx.lineWidth = Math.max([4, 8, 15, 5][i], [.85, 1.2, 2.2, 1.35][i] / weight)
        if (outline) ctx.lineWidth += Math.max(flat ? 1.2 : 0, 1.2 / weight)
        ctx.stroke(road)
        if (!outline && night) {
          ctx.globalAlpha *= night
          ctx.strokeStyle = ['#49515d', '#8e694a', '#eca24c', '#958c89'][i]
          ctx.stroke(road)
        }
        ctx.globalAlpha = 1
      })
    if (flat && extent < 3400) {
      ctx.strokeStyle = night > .5 ? '#805126' : '#db9439'
      ctx.setLineDash([5, 6])
      ctx.lineWidth = .55
      ctx.stroke(roads[2])
      ctx.setLineDash([])
      ctx.fillStyle = night > .5 ? '#dbbb80' : '#9d8b72'
      for (const crossing of crossings) ctx.fill(crossing)
    }
    if (night) {
      ctx.globalAlpha = night
      ctx.fillStyle = '#ffc67e'
      ctx.fill(windows)
      ctx.fillStyle = '#fff2ab'
      ctx.fill(lamps)
      ctx.globalAlpha = 1
    }
    for (const a of fields) {
      ctx.save()
      ctx.translate(a.x, a.z)
      ctx.rotate(a.heading)
      if (flat) {
        ctx.fillStyle = night > .5 ? '#293545' : '#979f7c'
        ctx.fillRect(-90, -a.halfLength - 80, (a.parallel ?? 0) + 180, 2 * a.halfLength + 160)
        if (!a.dirt) {
          ctx.fillStyle = night > .5 ? '#5d6066' : '#aaa79d'
          const half = a.parallel ? 348 : 188
          ctx.fillRect(0, -half, a.parallel ?? 240, 2 * half)
        }
        for (const b of airportLayout(a)) {
          ctx.fillStyle = b.admin ? '#d9c7ab' : '#727d85'
          ctx.fillRect(b.x, b.z - b.width / 2, b.depth, b.width)
        }
      }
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
  return (
    planet: Planet, frame: number[], span: number, tilt: number, moving: boolean,
    local?: Chart, sun: Vector = [-.622, .466, .629], viewport?: HTMLCanvasElement,
  ) => {
    const focus = frame.slice(6)
    const close = (chart: Chart | undefined, r: number) => {
      if (!chart) return
      const { x, z } = project(chart.frame, focus)
      if (Math.hypot(x, z) < r) return chart
    }
    let chart = flat ? (span < 42000 ? local : undefined) : close(local, 20000)
    if (!flat && !chart && span < 33000) {
      chart = close(remote, 8000)
      if (!chart && !moving) chart = remote = mapChart({ planet, frame })
    }
    const dark = flat ? smooth(.12, -.12, sun[2]) : 0
    const same = previous === chart?.plan && axes.length > 0
    if (!same) axes = chart?.frame ?? frame
    let at = project(axes, focus)
    const angle = convergence(axes, at.x, at.z)
    let c = Math.cos(angle), s = Math.sin(angle)
    const next = flat ? span * 1.3 * (Math.abs(c) + Math.abs(s))
      : Math.max(750, span * (1.35 + 1.1 * smooth(0, 1, tilt)))
    const length = smooth(0, .24, sun[2]) / Math.max(.75, sun[2])
    const dx = (s * sun[1] - c * sun[0]) * length, dz = (s * sun[0] + c * sun[1]) * length
    const pixels = viewport ? Math.max(viewport.width, viewport.height) : 2048
    // Cull the unused sides of the square texture on wide or tall displays.
    const x = viewport ? viewport.width / pixels : 1, z = viewport ? viewport.height / pixels : 1
    const radiusX = flat && chart ? span * (x * Math.abs(c) + z * Math.abs(s)) / 2 : next / 2
    const radiusZ = flat && chart ? span * (z * Math.abs(c) + x * Math.abs(s)) / 2 : next / 2
    // Include the drag margin and chart rotation in the pixel budget.
    // Quantise allocations so a small turn doesn't resize the canvas.
    const resolution = flat ? Math.min(4096, Math.max(1536, Math.ceil(pixels * next / span / 256) * 256)) : size
    const repaint =
      !same || Math.abs(dark - night) > .035 ||
      (!!chart && Math.hypot(dx - shadowX, dz - shadowZ) > .05) ||
      (flat && !moving && (deferred || resolution !== size || width > next * 1.04)) ||
      (flat ? [3400, 24000].some(limit => (extent < limit) !== (span < limit))
        : (width > 42000) !== (next > 42000)) ||
      (flat && chart ? Math.abs(at.x - rootX) + radiusX > halfX || Math.abs(at.z - rootZ) + radiusZ > halfZ
        : Math.max(Math.abs(at.x - rootX), Math.abs(at.z - rootZ)) > width * (flat ? .05 : .13)) ||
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
      if (size !== resolution && (!moving || size < resolution)) {
        size = resolution
        canvas.width = canvas.height = size
      }
      width = next
      halfX = Math.min(width / 2, radiusX + span * .14)
      halfZ = Math.min(width / 2, radiusZ + span * .14)
      extent = flat ? span : width
      displayScale = pixels / span
      night = dark
      shadowX = dx
      shadowZ = dz
      paint({ planet, frame: axes }, moving, chart)
    }
    return {
      canvas,
      detail: chart ? smooth(flat ? 42000 : 33000, 18500, span) : 0,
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
