import { agriculture, civilisation, generations, goods, industry, minerals, sailing, type Town, type Society } from './civilisation.ts'
import type { Planet } from './geology.ts'
import { airfields } from './planetSites.ts'
import { cellAt, radius } from './sphere.ts'

export const countries = 11, trade = 12, migration = 13, cultures = 14, farms = 15, resources = 16, aviation = 17
export const societyLayers = ['Countries', 'Trade', 'Migration', 'Cultures', 'Fertility', 'Minerals', 'Aviation']
const townKey = [['#ffca44', 'Capital'], ['#fff', 'Settlement'], ['#7df4ef', 'Port']]
export const societyKeys = [
  townKey,
  [['#eecc94', 'Road'], ['#ff7848', 'Rail'], ['#57d8ff', 'Sea lane'], ['#ffe766', 'Selected route']],
  [['#ffca44', 'Origin'], ['#ffeda1', 'Frontier'], ['#56bdaa', 'Earlier arrival'], ['#fff', 'Settlement']],
  [['#ffca44', 'Cultural origin'], ['#fff', 'Settlement']],
  [['#865843', 'Poor'], ['#d4c880', 'Moderate'], ['#4cb676', 'Fertile']],
  [['#ec865a', minerals[1]], ['#b2a1ed', minerals[2]], ['#47deca', minerals[3]], ['#fff', 'Working mine']],
  [['#ffca44', 'Parallel runways'], ['#fff', 'Single runway']],
]

const count = (n: number) => Math.round(n).toLocaleString('en-US')
function residents(town: Town, generation: number) {
  if (generation === generations) return town.population
  if (generation < town.founded) return 0
  const i = Math.floor(generation / 10), t = generation / 10 - i
  return Math.round(town.history[i] * (1 - t) + town.history[i+1] * t)
}

function age(generation: number) {
  return generation < agriculture ? 'Foraging' : generation < sailing ? 'Farming'
    : generation < industry ? 'Sailing' : 'Industry'
}

export function destinations(planet: Planet) {
  const { origins, towns } = civilisation(planet)
  const group = document.createElement('optgroup')
  group.label = 'Civilisation'
  function add(label: string, cell: number, layer: number) {
    const option = new Option(label, String(cell))
    option.dataset.layer = String(layer)
    group.append(option)
  }
  origins.forEach((cell, i) => add('Human origin ' + (i+1), cell, migration))
  const order = [...towns].sort((a,b) => b.population - a.population)
  function feature(label: string, layer: number, town?: Town) {
    if (town) add(label + ' · ' + town.name, town.cell, layer)
  }
  feature('Largest city', countries, order[0])
  feature('Trading port', trade, order.find(t => t.port && t.traffic))
  feature('Mining town', resources, order.find(t => t.mine))
  feature('Former centre', migration, order.find(t => t.peak > 2 * t.population))
  const hub = airfields(planet).find(a => a.parallel)
  if (hub) add('Airport hub · ' + hub.name, cellAt(planet.grid.size, ...hub.unit), aviation)
  for (const t of order) if (t.capital) add(t.name + ' · Capital', t.cell, countries)
  return group
}

function consignments(s: Society, town: number) {
  return s.shipments.filter(v => v.from === town || v.to === town).sort((a,b) => b.volume - a.volume)
}

export function readSociety(planet: Planet, layer: number, i: number, generation = generations) {
  const s = civilisation(planet)
  const values: string[][] = []
  const past = layer === migration
  const country = s.countries[s.owner[i]]
  const field = i >= 0 && layer === aviation ? airfields(planet).find(a => cellAt(planet.grid.size, ...a.unit) === i) : undefined
  const town = i >= 0 ? s.towns.find(t => t.cell === (field?.town ?? i)) : undefined
  const route = i >= 0 && layer === trade && !town ? s.routes.find(r => r.path.includes(i)) : undefined
  const culture = s.cultures[s.culture[i] - 1]
  const arrived = s.arrival[i] && s.arrival[i] <= generation
  const water = planet.ocean[i] || planet.lakeDepth[i]
  let title = country?.name ?? (water ? 'Water' : 'Unclaimed land')
  let story = ''
  if (i < 0) {
    title = past ? age(generation) : 'Civilisation'
    const population = s.towns.reduce((n,t) => n + residents(t, generation), 0)
    values.push(['Origins', String(s.origins.length)], ['Settlements', count(s.towns.filter(t => t.founded <= generation).length)],
      ['Town residents', count(population)])
    if (!past) values.push(['Countries', count(s.countries.length)], ['Working mines', count(s.towns.filter(t => t.mine).length)],
      ['Rail links', count(s.routes.filter(r => r.rail).length)], ['Airports', count(airfields(planet).length)])
  } else if (past) {
    title = s.origins.includes(i) ? 'Human origin ' + (s.origins.indexOf(i)+1)
      : town && town.founded <= generation ? town.name : water ? 'Water' : arrived ? 'Reached' : 'Unreached'
    if (arrived) values.push(['First arrival', 'Gen ' + s.arrival[i]])
    if (town && town.founded <= generation) {
      values.push(['Founded', 'Gen ' + town.founded], ['Residents', count(residents(town, generation))])
      if (generation === generations) values.push(['Peak', count(town.peak)])
    }
  } else if (route) {
    title = route.sea ? 'Sea lane' : route.rail ? 'Railway' : 'Road'
    values.push(['Connects', s.towns[route.from].name], ['With', s.towns[route.to].name])
    route.cargo.forEach((v, k) => { if (v) values.push([goods[k], count(v)]) })
    story = 'Freight carried in both directions between ' + s.towns[route.from].name + ' and ' + s.towns[route.to].name + '.'
  } else if (!water) {
    if (town) {
      title = town.name
      const role = [town.capital && 'Capital', town.port && 'Port', town.fort && 'Fort',
        town.mine && minerals[town.mine] + ' mine', town.industry && 'Industry'].filter(Boolean).join(' · ')
      values.push(['Country', country?.name ?? 'Independent'], ['Population', count(town.population)], ['Founded', 'Gen ' + town.founded])
      if (town.peak > town.population) values.push(['Peak', count(town.peak)])
      if (role) values.push(['Sites', role])
      const airport = field ?? airfields(planet).find(a => a.town === i)
      if (field) story = field.name + ' serves ' + town.name + '. The population shown is for the town.'
      if (airport) values.push([airport.name, (airport.parallel ? '2 × ' : '') + count(airport.halfLength * 2) + ' m'])
      if (layer === trade) {
        const id = s.towns.indexOf(town)
        const shipments = consignments(s, id)
        for (const { from, to, good, volume } of shipments.slice(0, 4)) {
          values.push([goods[good] + ' ' + count(volume), from === id ? '→ ' + s.towns[to].name : '← ' + s.towns[from].name])
        }
        const top = shipments[0]
        if (top) {
          const via = top.legs.length > 1 ? ' via ' + (top.legs.length - 1) + (top.legs.length === 2 ? ' stop' : ' stops') : ''
          story = 'Gold traces ' + goods[top.good].toLowerCase() + ' from ' + s.towns[top.from].name +
            ' to ' + s.towns[top.to].name + via + '.'
        }
      }
    } else {
      if (country) values.push(['Capital', s.towns[country.capital].name], ['Population', count(country.population)],
        ['Exports', count(country.exports)], ['Imports', count(country.imports)])
      if (country && layer === countries) {
        const partner = new Map<number, number>()
        for (const shipment of s.shipments) {
          const a = s.towns[shipment.from].country, b = s.towns[shipment.to].country
          if (a !== b && b === s.owner[i]) partner.set(a, (partner.get(a) ?? 0) + shipment.volume)
        }
        const largest = [...partner.entries()].sort((a,b) => b[1] - a[1])[0]
        if (largest) story = s.countries[largest[0]].name + ' supplies ' +
          count(largest[1] * 100 / country.imports) + '% of ' + country.name + '’s imports by volume.'
      }
      const market = s.towns[s.market[i]]
      if (market) values.push(['Market', market.name])
    }
    if (culture) {
      values.push(['Culture', culture.name])
      if (layer === cultures) {
        const parent = s.cultures[culture.parent - 1]
        values.push(['Origin', 'Gen ' + culture.born], ['Parent', parent?.name ?? 'Founder'])
      }
    }
    if (arrived) values.push(['First arrival', 'Gen ' + s.arrival[i]])
    values.push(['Fertility', count(s.fertility[i]*100) + '%'])
    if (s.mineral[i]) values.push([minerals[s.mineral[i]], count(s.grade[i]*100) + '% grade index'])
  }
  return { title, values, story }
}

type Marker = { x: number, y: number, cell: number }

// Only diagnostic maps have a linear projection. Keep the actual cell
// behind each marker so a tap on a symbol selects the same place at any zoom.
export function drawSociety(ctx: CanvasRenderingContext2D, planet: Planet, frame: number[], scale: number,
  width: number, height: number, layer: number, selected: number, generation = generations) {
  const { grid: { x, y, z } } = planet
  const s = civilisation(planet)
  const span = Math.max(width, height) * radius / scale
  const dot = (i: number, k: number) => frame[k]*x[i] + frame[k+1]*y[i] + frame[k+2]*z[i]
  const markers: Marker[] = []
  const labels: { x: number, y: number, end: number }[] = []
  ctx.save()
  ctx.translate(width/2, height/2)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  if (layer === trade || (layer === countries && span < 210)) {
    const active = s.towns.findIndex(t => t.cell === selected)
    const shipment = active >= 0 && layer === trade ? consignments(s, active)[0] : undefined
    const inspected = active < 0 && layer === trade ? s.routes.find(r => r.path.includes(selected)) : undefined
    const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D()]
    for (const link of s.routes) {
      const { from, to, path, rail, sea } = link
      const connected = shipment ? shipment.legs.includes(link) : active === from || active === to || inspected === link
      if (span > 450 && !connected && !(rail || sea)) continue
      const route = paths[connected ? 3 : sea ? 2 : rail ? 1 : 0]
      let draw = false, prevX = 0, prevY = 0
      for (const i of path) {
        if (dot(i, 6) < .02) { draw = false; continue }
        const u = dot(i,0)*scale, v = -dot(i,3)*scale
        if (draw) route.quadraticCurveTo(prevX, prevY, (prevX + u) / 2, (prevY + v) / 2)
        else route.moveTo(u,v)
        prevX = u
        prevY = v
        draw = true
      }
      if (draw) route.lineTo(prevX, prevY)
    }
    paths.forEach((path, i) => {
      ctx.lineWidth = i === 3 ? 2.8 : i === 1 ? 1.65 : 1
      ctx.strokeStyle = societyKeys[1][i][0]
      ctx.globalAlpha = i === 3 ? 1 : layer === countries ? .37 : i === 0 ? .66 : .9
      if (i === 2) ctx.setLineDash([4,4])
      ctx.stroke(path)
      ctx.setLineDash([])
    })
    ctx.globalAlpha = 1
  }

  function marker(cell: number, u: number, v: number, name: string, r: number, color: string) {
    if (Math.abs(u) > width/2 || Math.abs(v) > height/2) return
    markers.push({ cell, x: u + width/2, y: v + height/2 })
    ctx.beginPath()
    ctx.arc(u, v, r, 0, Math.PI*2)
    ctx.fillStyle = color
    ctx.strokeStyle = '#0b1520'
    ctx.lineWidth = 1.3
    ctx.fill()
    ctx.stroke()
    if (!name || v > height/2 - 60 || v < 60-height/2 ||
        (v < 120-height/2 && u < 355-width/2)) return
    ctx.font = (cell === selected || r > 3 ? '650 13' : '550 12') + 'px system-ui'
    const x = u + (cell === selected ? 21 : r + 5), end = x + ctx.measureText(name).width
    if (end > width/2 || labels.some(label => Math.abs(label.y - v) < 17 && label.x - 6 < end && label.end + 6 > x)) return
    labels.push({ x, y: v, end })
    ctx.strokeStyle = '#09111ef5'
    ctx.lineWidth = 3.2
    ctx.strokeText(name, x, v+4)
    ctx.fillText(name, x, v+4)
  }
  if (layer === aviation) {
    const airports = airfields(planet)
    for (const a of airports) {
      const dot = (k: number) => a.unit[0]*frame[k] + a.unit[1]*frame[k+1] + a.unit[2]*frame[k+2]
      if (dot(6) <= .04 || (span > 500 && !a.parallel)) continue
      const u = scale*dot(0), v = -scale*dot(3)
      const cell = cellAt(planet.grid.size, ...a.unit)
      if (span > 60) marker(cell, u, v, span < 250 ? a.name : '', a.parallel ? 4 : 2, a.parallel ? '#ffca44' : '#fff')
      else {
        ctx.save()
        ctx.translate(u,v)
        ctx.rotate(a.trueHeading)
        const px = scale / (radius*1000)
        ctx.fillStyle = a.parallel ? '#ffca44' : '#fff'
        for (const offset of a.parallel ? [0,a.parallel] : [0]) {
          const w = Math.max(a.halfWidth*px, 1)
          ctx.fillRect(offset*px-w,-a.halfLength*px, 2*w, a.halfLength*2*px)
        }
        ctx.restore()
        ctx.fillStyle = '#fff'
        ctx.font = '650 12px system-ui'
        const dy = Math.abs(Math.cos(a.trueHeading)) > .45 ? 0 : -24 - (a.parallel ?? 0)*px
        const dx = dy ? 0 : 22 + (a.parallel ?? 0)*px
        ctx.strokeStyle = '#09111ef5'
        ctx.lineWidth = 3
        ctx.strokeText(a.name, u+dx, v+dy)
        ctx.fillText(a.name, u+dx, v+dy)
      }
    }
  }
  if (layer === migration || layer === cultures) {
    const origins = layer === migration ? s.origins : s.cultures.map(c => c.cell)
    origins.forEach((i,j) => {
      if (dot(i,6) <= .04 || (layer === cultures && span > 450 && s.cultures[j].parent)) return
      marker(i, dot(i,0)*scale, -dot(i,3)*scale,
        layer === migration ? 'Origin ' + (j+1) : s.cultures[j].name, 4.5, '#ffca44')
    })
  }
  const visible = []
  for (const t of s.towns) {
    if (dot(t.cell,6) <= .04 || generation < t.founded) continue
    const u = dot(t.cell,0)*scale, v = -dot(t.cell,3)*scale
    if (Math.abs(u) > width/2 || Math.abs(v) > height/2) continue
    const pop = residents(t, generation)
    const capital = layer === countries && t.capital
    if (layer === resources && !t.mine) continue
    if (layer === aviation && (span > 120 || pop < 10000)) continue
    if (t.cell !== selected && !capital && layer !== resources && pop < Math.max(0, span-95)*100) continue
    visible.push({ t, u, v, capital, pop, priority: t.cell === selected ? Infinity : capital ? pop+1e6 : pop })
  }
  visible.sort((a,b) => b.priority - a.priority)
  for (const { t, u, v, capital, pop } of visible) {
    const label = span < 185 || capital || t.cell === selected || pop > span*280
    const name = span > 400 && capital ? s.countries[t.country].name : t.name
    marker(t.cell, u, v, label ? name : '', capital ? 4 : Math.min(3.8, 1.4 + Math.sqrt(pop/23000)),
      capital ? '#ffca44' : (layer === trade || layer === countries) && t.port ? '#7df4ef' : '#fff')
  }
  ctx.restore()
  return (x: number, y: number) => {
    let best = 100, result: number | undefined
    for (const m of markers) {
      const distance = (m.x-x)**2 + (m.y-y)**2
      if (distance < best && m.cell >= 0) { result = m.cell; best = distance }
    }
    return result
  }
}
