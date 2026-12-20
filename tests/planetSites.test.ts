import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approachStart, fieldMargin, gradeSite, localPoint, runwayPair } from '../src/airports.ts'
import { aircraftAt, services } from '../src/airTraffic.ts'
import { hitsBuilding } from '../src/airportBuildings.ts'
import { cargoPaint, carriers } from '../src/boats.ts'
import { basePower, civilisation, generations, goods, industry } from '../src/civilisation.ts'
import { countries, migration, readSociety } from '../src/societyMap.ts'
import { deckHeight, hitsHouse, stride } from '../src/districts.ts'
import { convergence, direction, frameAt, project, radiusM } from '../src/chart.ts'
import { departure, Flight, input, minimumRunway } from '../src/flight.ts'
import { plant } from '../src/forest.ts'
import { contact, generatePlanet, rock, type Planet } from '../src/geology.ts'
import { glaciers, iceCover } from '../src/ice.ts'
import { glacier, ice, icebergs, lake, landmarks, plain, steppe, volcano } from '../src/landmarks.ts'
import { cityLights } from '../src/mapLights.ts'
import { planetFields, planetSample } from '../src/planetTerrain.ts'
import { schedule, trainAt } from '../src/freight.ts'
import { hash } from '../src/noise.ts'
import { alignment } from '../src/roads.ts'
import { mainTributaries } from '../src/riverSurface.ts'
import { airfields, planetAirports, startingFrame, valleyCourse } from '../src/planetSites.ts'
import { mapChart } from '../src/surfaceMap.ts'
import { cellAt, reachLength, sphere } from '../src/sphere.ts'
import { biome, cell, N, createWorld, frozenWater, generatePage, ground, pageIndex, pages, sample, tile, wrap } from '../src/terrain.ts'

const planet = generatePlanet(458, sphere(80))

const world = generatePlanet(458)
const sites = landmarks(world, mainTributaries(world))

test('menu lights grow with recorded population and stay on dry land at coastal ports', () => {
  const { locate, bed, depth, water } = planetFields(world)
  const lights = cityLights(world)
  const { towns } = civilisation(world)
  const port = towns.findIndex(t => t.port && t.population > 100000)
  assert.ok(lights[port].points.length > 1)
  for (const { points } of lights) {
    let last = -1
    for (const { unit, threshold } of points) {
      locate(...unit)
      assert.ok(bed(world.height, water) > 0 && bed(depth, water) <= 0)
      assert.ok(threshold > last)
      last = threshold
    }
  }
})

function siteFrame(site: number) {
  const { x, y, z } = world.grid
  const i = sites[site]
  assert.ok(i >= 0)
  return frameAt([x[i], y[i], z[i]])
}

test('forest roots stay off a cliff even when the planting cell starts on level ground', () => {
  const w = createWorld(planet.seed, 0, { planet, frame: frameAt([0, 0, 1]) })
  const sample = w.shape(0, 0)
  // The foot of the rounded wall reaches back onto the previous page.
  const edge = (tile + 1) * cell
  w.shape = x => ({ ...sample, h: x < edge ? 140 : 500, temp: 0.65, dry: 0, wet: 0.8, water: 0, dune: 0 })
  for (const x of [0, 1]) {
    const page = { x, z: 0 }
    generatePage(w, page)
    plant(w, page)
  }
  let trees = 0
  w.forest.forEach(patch => {
    for (let k = 0; k < patch.length; k += 4) {
      const x = patch[k], z = patch[k + 1]
      if (Math.abs(x - edge) > 120 || z < 100 || z > tile * cell - 100) continue
      assert.ok(Math.abs(ground(w, x + 3, z) - ground(w, x - 3, z)) < 6)
      trees++
    }
  })
  assert.ok(trees > 100)
})

test('lake shortcuts agree with the water surface sampled for flight', () => {
  for (const site of [ice, lake]) {
    const frame = siteFrame(site)
    const { h, water } = planetSample({ planet: world, frame }, 0, 0)
    assert.ok(h < water && water > 0)
    assert.equal(iceCover(...direction(frame, 0, 0), water, world.seed) >= 0.5, site === ice)
  }
})

test('a glacier collects snow upstream, melts downslope and ends at a lake', () => {
  const grid = sphere(2)
  grid.area.fill(1)
  grid.y.fill(0)
  const height = Float32Array.of(3800, 3600, 3050, 1500)
  const rain = Float32Array.of(1, 1, 0, 0)
  const lake = new Float32Array(4)
  const receiver = Int32Array.of(1, 2, 3, -1), order = Int32Array.of(3, 2, 1, 0)
  const flow = () => glaciers(grid, height, rain, lake, receiver, order)
  const [head, trunk, tongue, bare] = flow()
  assert.ok(head > 0 && trunk > head && tongue > 0 && tongue < trunk)
  assert.equal(bare, 0)
  lake[1] = 50
  assert.deepEqual([...flow()], [head, 0, 0, 0])
})

test('polar landmarks lead to raised glacier ice and an iceberg surrounded by navigable sea', () => {
  const sheet = planetSample({ planet: world, frame: siteFrame(glacier) }, 0, 0)
  assert.ok(sheet.glacier > 40 && sheet.h > sheet.water)
  const frame = siteFrame(icebergs)
  const w = createWorld(world.seed, 0, { planet: world, frame })
  generatePage(w, { x: 0, z: 0 })
  const top = sample(w.water, 0, 0)
  assert.ok(top > 10 && ground(w, 0, 0) < -60)
  assert.ok(iceCover(...direction(frame, 0, 0), 0, w.seed) < 0.5)
  assert.ok(frozenWater(w, 0, 0, top))
  assert.equal(biome(w, 0, 0), 'Frozen water')
  assert.ok(Array.from({ length: tile }, (_, i) => biome(w, i * cell, 0)).includes('Ocean'))
})

test('polar settlement needs a fishing coast or an industrial prospect and leaves thick ice clear', () => {
  const { grid, glacier, seed } = world
  const society = civilisation(world)
  const towns = society.towns.filter(t => Math.abs(grid.y[t.cell]) > 0.9175)
  assert.ok(towns.some(t => t.port && t.traffic && t.population > 1000))
  let snowy = 0
  for (const t of towns) {
    const i = t.cell
    const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
    const site = planetSample({ planet: world, frame }, 0, 0)
    assert.ok(glacier[i] < 20 && site.glacier < 5 && site.h > site.water + 3)
    if (t.port) {
      assert.ok(grid.neighbors.subarray(8 * i, 8 * i + 4).some(j =>
        world.ocean[j] && iceCover(grid.x[j], grid.y[j], grid.z[j], 0, seed) < 0.5))
    } else {
      assert.ok(t.founded >= industry && society.grade[i] > 0.65)
      if (site.temp < 0.107) snowy++
    }
  }
  assert.ok(snowy > 0 && snowy < towns.length)
})

test('the freezing line follows elevation and the absolute chart across a cache wrap', () => {
  const lat = Math.PI / 3
  const frame = frameAt([0, Math.sin(lat), -Math.cos(lat)])
  const w = createWorld(world.seed, 0, { planet: world, frame })
  assert.equal(frozenWater(w, 0, 0, 0), false)
  assert.equal(frozenWater(w, 0, 0, 1800), true)
  // The same texture address, now holding a page 49 km farther north.
  w.slots[0] = { x: 0, z: -2 * pages }
  assert.equal(frozenWater(w, 0, 0, 0), true)
})

test('volcanoes originate at opening rifts or converging arcs and the featured vent has a crater', () => {
  for (let i = 0; i < world.vents.length; i++) {
    if (!world.vents[i]) continue
    const kind = world.kind[i]
    if (kind === contact.rift) assert.ok(world.opening[i] > 0)
    else assert.ok((kind === contact.subduction || kind === contact.arc) && world.opening[i] < 0)
    assert.ok(world.volcanism[i] > 0 && world.bedrock[i] === rock.volcanic)
  }
  const atlas = { planet: world, frame: siteFrame(volcano) }
  const floor = planetSample(atlas, 0, 0)
  assert.ok(floor.crater > 0.9 && floor.h > 0)
  for (const sign of [-1, 1]) {
    let rim = -Infinity
    for (let x = 120; x <= 1500; x += 60) rim = Math.max(rim, planetSample(atlas, sign * x, 0).h)
    assert.ok(rim > floor.h + 100)
  }
})

test('the open plains, steppe and runway shortcuts face distant high ground', () => {
  const rad = Math.PI / 180
  const frame = startingFrame(world, 'runway')
  const home = planetAirports({ planet: world, frame }).nearest(0, 0)
  const runway = frameAt(frame.slice(6), home.heading)
  for (const view of [siteFrame(plain), siteFrame(steppe), runway]) {
    const cell = (x: number, z: number) => cellAt(world.grid.size, ...direction(view, x, z))
    const origin = cell(0, 0)
    if (view !== runway) assert.ok(world.relief[origin] < 60 && world.height[origin] > 0 && !world.lakeDepth[origin])
    const eye = radiusM + world.height[origin] + 145
    let highest = -Infinity
    for (let ray = -5; ray <= 5; ray++) {
      for (let d = 6000; d <= 24000; d += 1000) {
        const x = ray * d / 10
        const r = radiusM + world.height[cell(x, -d)]
        const angle = Math.hypot(x, d) / radiusM
        highest = Math.max(highest, Math.atan2(r * Math.cos(angle) - eye, r * Math.sin(angle)))
      }
    }
    assert.ok(highest > 3 * rad, `highest terrain ahead is ${highest / rad}° above horizontal`)
  }
})

test('moving and rotating a chart preserves the runway and its practice approach', () => {
  const fields = airfields(planet)
  assert.equal(new Set(fields.map((a) => a.name)).size, fields.length)
  const origin = startingFrame(planet, 'runway')
  const home = planetAirports({ planet, frame: origin }).nearest(0, 0, 1600)
  assert.ok(home.halfLength >= 800 && Math.hypot(home.x, home.z) < 1e-6)

  const frame = frameAt(direction(origin, 18000, 25000), 2.4)
  const airports = planetAirports({ planet, frame })
  const { x, z } = project(frame, direction(origin, home.x, home.z))
  const a = airports.nearest(x, z)
  assert.equal(a.name, home.name)
  assert.equal(a.y, home.y)
  assert.equal(runwayPair(a), runwayPair(home))
  assert.ok(Math.abs(a.heading + convergence(frame, x, z) - home.heading) < 1e-9)
  const final = approachStart(a)
  assert.equal(airports.at(final.x, final.z), a)
  assert.ok(airports.nearby(final.x, final.z, 3000).includes(a))
})

test('a local dirt strip serves the Cub while jets route to a suitable paved runway', () => {
  const fields = airfields(world)
  const strip = fields.find(f => f.dirt)!
  const frame = frameAt(strip.unit)
  const airports = planetAirports({ planet: world, frame })
  const local = airports.nearest(0, 0, minimumRunway('cub'))
  assert.equal(local.name, strip.name)
  assert.ok(hitsBuilding(local, 70, 0, 3))
  assert.ok(!hitsBuilding(local, 0, 0, 3))
  for (const kind of ['raptor', 'blackbird', 'spirit'] as const) {
    const field = airports.nearest(0, 0, minimumRunway(kind))
    assert.ok(field.halfLength * 2 >= (kind === 'raptor' ? 1200 : 1600))
  }
})

test('shuttles roll on the assigned runway, cross charts and land at the other airport', () => {
  const lines = services(world)
  assert.ok(lines.every(l => !l.from.field.military && !l.to.field.military))
  const frame = startingFrame(world, 'runway')
  const home = planetAirports({ planet: world, frame }).nearest(0, 0)
  const jet = lines.find(l => l.jet && l.from.offset && l.from.field.name === home.name)!
  assert.ok(jet, 'the starting hub on seed 458 should have a parallel departure')
  const bush = lines.find(l => l.from.field.dirt || l.to.field.dirt)!
  assert.ok(!bush.jet)
  for (const line of [jet, bush]) {
    const { from, to, phase, leg, wait } = line
    const base = 2 * (leg + wait) - phase
    for (const [end, t] of [[from, 1], [to, leg - 1]] as const) {
      const frame = frameAt(end.field.unit)
      const runway = planetAirports({ planet: world, frame }).nearest(0, 0)
      const plane = aircraftAt(line, base + t, frame)!
      const point = localPoint(runway, plane.x, plane.z)
      assert.ok(Math.abs(point.across - end.offset) < runway.halfWidth)
      assert.ok(Math.abs(point.aft) < runway.halfLength)
      assert.equal(plane.y, runway.y)
      assert.equal(plane.gear, 1)
    }
    const t = base + leg / 2
    const moved = frameAt(direction(line.frame, 14000, 17000), 2.4)
    const a = aircraftAt(line, t, line.frame)!, b = aircraftAt(line, t, moved)!
    const expected = project(moved, direction(line.frame, a.x, a.z))
    assert.ok(Math.hypot(b.x - expected.x, b.z - expected.z) < 0.01)
    assert.equal(a.y, b.y)
    assert.ok(a.y > Math.max(from.field.y, to.field.y))
    const opposite = aircraftAt(line, t + leg + wait, line.frame)!
    assert.ok(Math.cos(opposite.heading - a.heading) < -0.999)
  }
})

test('airports serve domestic settlements and the hub grades both runways around its terminal', () => {
  const { towns, owner } = civilisation(world)
  const fields = airfields(world)
  for (const field of fields) {
    const town = towns.find(t => t.cell === field.town)
    assert.ok(town && town.population > 0)
    assert.equal(owner[cellAt(world.grid.size, ...field.unit)], town.country)
  }
  const himeles = fields.find(f => f.town === 559813)!
  assert.ok(himeles.halfLength >= 1100)
  assert.ok(reachLength(world.grid, 559813, cellAt(world.grid.size, ...himeles.unit)) < 12)
  const hub = fields.find(f => f.parallel)
  assert.ok(hub)
  const airport = planetAirports({ planet: world, frame: frameAt(hub.unit) }).nearest(0, 0)
  assert.ok(airport.parallel)
  assert.match(runwayPair(airport), /^\d\dL\/\d\dR$/)
  assert.match(runwayPair(airport, true), /^\d\dR\/\d\dL$/)
  for (const across of [0, airport.parallel]) {
    const unit = direction(frameAt(hub.unit, hub.trueHeading), across, 0)
    const w = createWorld(world.seed, 0, { planet: world, frame: frameAt(unit) })
    const start = departure(w, 'runway', 'cub')
    const runway = w.airports.nearest(0, 0)
    assert.ok(Math.abs(localPoint(runway, start.x, start.z).across - across) < 0.1)
    assert.ok(!hitsBuilding(airport, across, 0, 1))
    for (const aft of [-airport.halfLength, 0, airport.halfLength]) {
      const x = airport.x + across * airport.cos - aft * airport.sin
      const z = airport.z + across * airport.sin + aft * airport.cos
      assert.equal(gradeSite(airport, x, z, airport.y + 12, 0).height, airport.y)
      assert.ok(fieldMargin(airport, across, aft) < 0)
    }
  }
  assert.ok(hitsBuilding(airport, airport.parallel / 2, 0, 10))
  assert.ok(!hitsBuilding(airport, airport.parallel / 2, 300, 1))
})

test('the valley departure points along a connected downstream course', () => {
  const frame = startingFrame(planet, 'valley')
  const route = valleyCourse({ planet, frame })
  assert.ok(route.length >= 2 && route[0].z < 0 && Math.abs(route[0].x) < 1e-6)
  const cell = (x: number, z: number) => cellAt(planet.grid.size, ...direction(frame, x, z))
  let previous = cell(0, 0)
  for (const { x, z } of route) {
    const next = cell(x, z)
    assert.equal(next, planet.receiver[previous])
    previous = next
  }
})

function checkRunway(planet: Planet, frame: number[]) {
  const world = createWorld(planet.seed, 220000, { planet, frame })
  // Load just the runway and approaches, with the usual trees and erosion.
  for (let z = -2; z < 2; z++) {
    for (let x = -2; x < 2; x++) {
      generatePage(world, { x, z })
      plant(world, { x, z })
    }
  }
  const site = world.airports.nearest(0, 0)
  const power = { ...input, throttle: 1 }
  const rotate = { ...power, pitch: 1 }
  for (const kind of ['cub', 'raptor', 'blackbird', 'spirit'] as const) {
    const f = new Flight(world, 'runway', kind)
    for (let i = 0; i < 30 * 120 && f.status === 'landed'; i++)
      f.advance(world, 1 / 120, f.speed < f.takeoffSpeed ? power : rotate)
    assert.equal(f.status, 'flying', kind)
    assert.ok(Math.abs(localPoint(site, f.x, f.z).aft) < site.halfLength)

    const approach = new Flight(world, 'approach', kind)
    for (let i = 0; i < 25 * 120 && approach.status === 'flying'; i++) approach.advance(world, 1 / 120)
    assert.equal(approach.status, 'landed', kind)
    const { across, aft } = localPoint(site, approach.x, approach.z)
    assert.ok(Math.abs(across) < site.halfWidth && Math.abs(aft) < site.halfLength)
  }
  return { world, site }
}

test('all aircraft can take off and land on the graded planetary runway', () => {
  checkRunway(planet, startingFrame(planet, 'runway'))
})

test('air bases have a clear jet runway, working approaches and a separate hangar apron', () => {
  const fields = airfields(world).filter(f => f.military)
  assert.ok(fields.length)
  const field = fields.reduce((a, b) => a.halfLength <= b.halfLength ? a : b)
  const { world: w, site } = checkRunway(world, frameAt(field.unit, field.trueHeading))
  assert.equal(site.name, field.name)
  assert.ok(site.halfLength >= 1200 && site.halfWidth >= 25)
  assert.ok(hitsBuilding(site, 180, 110, 4))
  assert.ok(!w.districts!.sites.some(b => b.base && b.town === field.town))
  for (const patch of w.forest) {
    if (!patch) continue
    for (let k = 0; k < patch.length; k += 4) {
      const { across, aft } = localPoint(site, wrap(patch[k]), wrap(patch[k + 1]))
      assert.ok(fieldMargin(site, across, aft) >= 0)
    }
  }
  for (const lots of w.districts!.blocks) {
    if (!lots) continue
    for (let k = 0; k < lots.length; k += stride) {
      const { across, aft } = localPoint(site, lots[k], lots[k + 1])
      assert.ok(fieldMargin(site, across, aft) >= Math.hypot(lots[k + 2], lots[k + 3]))
    }
  }
})

test('national population and industry increase the budget for a post, with local variation', () => {
  const country = civilisation(world).countries[0]
  const score = basePower(country, 42, world.seed)
  assert.ok(basePower({ ...country, population: country.population * 2 }, 42, world.seed) > score)
  assert.ok(basePower({ ...country, industry: country.industry + 100 }, 42, world.seed) > score)
  assert.notEqual(basePower(country, 43, world.seed), score)
})

test('modern surveys complete the map without backdating remote claims or founding towns', () => {
  const p = world, s = civilisation(p)
  for (let i = 0; i < p.height.length; i++) {
    if (p.height[i] <= 0 || p.lakeDepth[i]) continue
    assert.ok(s.arrival[i] && s.arrival[i] <= generations)
    assert.ok(s.owner[i] >= 0 && s.culture[i])
  }
  const i = s.surveyed.findIndex((g, i) => g > industry && s.arrival[i] === g)
  assert.ok(i >= 0)
  const g = s.surveyed[i]
  assert.equal(readSociety(p, migration, i, g - 1).title, 'Unreached')
  assert.equal(readSociety(p, migration, i, g).title, 'Surveyed')
  assert.equal(readSociety(p, countries, i, g - 1).title, 'Unclaimed land')
  assert.equal(readSociety(p, countries, i).title, s.countries[s.owner[i]].name)
  assert.ok(!s.towns.some(t => t.cell === i))
})

test('road surveys go around a steep hill while keeping both junctions fixed', () => {
  const start = { x: 0, z: 0 }, end = { x: 3600, z: 0 }
  const route = alignment(start, end, (x,z) => ({
    water: 0, h: 30 + 220 * Math.exp(-((x - 1800) ** 2 + z ** 2) / 250000),
  }))
  assert.equal(route[0].x, start.x)
  assert.equal(route[0].z, start.z)
  assert.equal(route.at(-1)!.x, end.x)
  assert.equal(route.at(-1)!.z, end.z)
  assert.ok(Math.max(...route.map(p => Math.abs(p.z))) > 500)
  assert.ok(Math.max(...route.map(p => p.y)) < 60)
})

test('sea freight shows the principal load in its net trade direction through every turn', () => {
  const { routes } = civilisation(world)
  const { grid, seed } = world
  for (const [good, name] of goods.entries()) {
    const route = routes.find(r => r.sea && r.traffic && r.cargo.indexOf(Math.max(...r.cargo)) === good)!
    const i = route.path[0], j = route.path.at(-1)!
    const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
    const lines = schedule({ planet: world, frame }, { paths: new Map(), channels: new Map() })
    const key = hash(i, j, seed)
    const cargo = lines.filter(l => l.key === key && l.paint)
    assert.ok(cargo.length, name)
    for (const l of cargo) {
      assert.equal(l.ship, carriers[good], name)
      assert.equal(l.paint, cargoPaint[good])
      assert.equal(Math.sign(l.speed), Math.sign(route.net[good]) || 1)
    }
  }
})

test('Laziman freight keeps physical wagon spacing through the short approach to Milamir', () => {
  const { towns, routes } = civilisation(world)
  const { grid } = world
  const route = routes.find(r => towns[r.from].name === 'Laziman' && towns[r.to].name === 'Milamir')!
  const i = route.path[0], j = route.path.at(-1)!
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const atlas = { planet: world, frame }
  const { plan } = mapChart(atlas)
  const track = schedule(atlas, plan).filter(l => l.key === hash(i, j, world.seed))
  assert.ok(track.length && track.at(-1)!.length < 150)
  const points = [...plan.paths.get(route)!.values()].flat()
  for (const stop of [points[0], points.at(-1)!]) {
    const end = plan.railEnds.find(e => e.stop === stop)!
    assert.ok(end && plan.nearby(end.gate.x, end.gate.z, 1).some(l => l.street === 'walk'))
    assert.ok(plan.works.some(p => p.lots[7] === 4.8 && Math.hypot(p.x - stop.x, p.z - stop.z) < 16))
  }
  let distance = 0
  for (const l of track) {
    assert.equal(l.start, distance)
    distance += l.length
    assert.ok(Math.abs(l.end - distance) < 1e-6)
  }
  // Both ends stay on the track, including the instant the cabs swap.
  const { phase, speed } = track[0]
  let last, near = 0, far = 0
  for (let t = 0; t < 380; t++) {
    const { head, sign } = trainAt(distance, phase, speed, t)
    const rear = head - sign * 8 * 16
    const low = Math.min(head, rear), high = Math.max(head, rear)
    assert.ok(low >= 11.99 && high <= distance - 11.99)
    if (last !== undefined) assert.ok(Math.abs(low - last) < 24.01)
    if (low < 12.01) near++
    if (high > distance - 12.01) far++
    last = low
  }
  assert.ok(near >= 8 && far >= 8)
})

test('Laziman has a connected depot and an outlying pit on its own mineral seam', () => {
  const { towns, mineral } = civilisation(world)
  const { grid } = world
  const town = towns.find(t => t.name === 'Laziman')!
  const i = town.cell
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const { plan } = mapChart({ planet: world, frame })
  const mine = plan.sites.find(p => p.kind === 'mine' && p.town === i)!
  assert.ok(Math.hypot(mine.x, mine.z) > 2500)
  assert.equal(mineral[cellAt(grid.size, ...direction(frame, mine.x, mine.z))], town.mine)
  assert.ok(plan.nearby(mine.x, mine.z, mine.radius).some(l => !l.rail && !l.track))
  const depot = plan.sites.find(p => p.kind === 'depot' && p.town === i)!
  const yard = plan.nearby(depot.x, depot.z, 65)
  assert.ok(yard.some(l => l.rail) && yard.some(l => !l.rail))
})

test('Meha receives its land routes at separate street junctions and keeps the quay drive local', () => {
  const { grid, seed } = world
  const i = civilisation(world).towns.find(t => t.name === 'Meha')!.cell
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const city = createWorld(seed, 0, { planet: world, frame }).districts!
  const { junctions } = city.plans.get(i)!
  // A distant map lookup should recover the same streets without building flight pages.
  const map = mapChart({ planet: world, frame })
  const streets = (plan: typeof city.chart.plan) => plan.plans.get(i)!.junctions.map(j => [j.x, j.z, j.links.length])
  assert.deepEqual(streets(map.plan), streets(city))
  const gates = new Set()
  for (const [route, legs] of city.paths) {
    const start = route.path[0] === i
    if (!start && route.path.at(-1) !== i) continue
    const points = [...legs.values()].flat()
    const terminal = start ? points[0] : points.at(-1)!
    const entry = route.rail ? city.railEnds.find(end => end.stop === terminal)!.gate : terminal
    const gate = junctions.find(a => Math.hypot(a.x-entry.x, a.z-entry.z) < 1)
    assert.ok(gate && gate.links.some(l => l.avenue))
    assert.ok(Math.hypot(gate.x, gate.z) > 1500)
    gates.add(gate)
  }
  assert.equal(gates.size, 4)
  assert.ok(!city.nearby(0, 0, 50).some(l => !l.street))
  const port = city.works.find(b => b.quay && Math.hypot(b.x,b.z)<500)!
  const drive = city.nearby(port.x, port.z, 450).filter(l => !l.street && !l.track && !l.rail)
  assert.ok(drive.some(l => junctions.some(a => Math.hypot(a.x-l.x-l.dx,a.z-l.z-l.dz)<1)))
})

test('Tifa fits a working harbour and a graded drive below the hillside', () => {
  const { grid, seed } = world
  const i = civilisation(world).towns.find(t => t.name === 'Tifa')!.cell
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const w = createWorld(seed, 0, { planet: world, frame })
  const city = w.districts!
  const port = city.works.find(b => b.quay && Math.hypot(b.x, b.z) < 600)!
  const { x, z, c, s, yard, quay, lots } = port
  const at = (u: number, v: number) => ({ x: x + c * u - s * v, z: z + s * u + c * v })
  const buildings = [0, 0]
  for (let k = 0; k < lots.length; k += stride) {
    if (lots[k + 7] >= 4) continue
    const v = (lots[k + 1] - z) * c - (lots[k] - x) * s
    assert.ok(Math.abs(v) - lots[k + 3] > 10)
    buildings[Number(v > 0)]++
  }
  assert.ok(buildings.every(n => n >= 5))

  // The rotated quay crosses a page boundary. Follow the join between
  // the apron and the wall, including the corners of adjoining panels.
  for (const row of [-1, 0]) generatePage(w, { x: 0, z: row })
  for (let v = -quay; v <= quay; v += 5) {
    const p = at(8, v)
    assert.ok(Math.abs(ground(w, p.x, p.z) - 3) < 0.1)
  }
  const { junctions } = city.plans.get(i)!
  let p = at(-yard - 32, 0)
  let height = 3
  const seen = new Set<(typeof city.lines)[number]>()
  while (!junctions.some(j => Math.hypot(j.x - p.x, j.z - p.z) < 0.1)) {
    const l = city.nearby(p.x, p.z, 1).find(l => Math.hypot(l.x - p.x, l.z - p.z) < 0.1)
    assert.ok(l && !seen.has(l))
    seen.add(l)
    assert.ok(Math.abs(l.y - height) < 0.01)
    assert.ok(Math.abs(l.dy) <= 0.12 * Math.hypot(l.dx, l.dz) + 1e-6)
    p = { x: l.x + l.dx, z: l.z + l.dz }
    height += l.dy
  }
})

test('port earthworks reclaim the apron and dredge the water outside the quay', () => {
  const { grid, seed } = world
  const i = civilisation(world).towns.reduce((a, b) => a.population > b.population ? a : b).cell
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const w = createWorld(seed, 0, { planet: world, frame })
  const port = w.districts!.works.find(b => b.quay && Math.hypot(b.x,b.z)<1500)
  assert.ok(port)
  const { x, z, c, s, lots } = port
  const channel = w.districts!.channels.get(i)!
  assert.equal(channel.length, 2)
  // The bow reaches 42 m from the ship centre and the hull is 16 m wide.
  const bow = Math.hypot(channel[0].x-x,channel[0].z-z)-42
  for (let k = 0; k < lots.length; k += stride) {
    const dx = lots[k]-x, dz = lots[k+1]-z
    if (dx*c+dz*s+lots[k+2] > bow)
      assert.ok(Math.abs(dz*c-dx*s)-lots[k+3] > 8)
  }
  generatePage(w, { x: Math.floor(x/(tile*cell)), z: Math.floor(z/(tile*cell)) })
  for (const u of [-72, -24, 0]) assert.ok(Math.abs(ground(w,x+u*c,z+u*s)-3) < .25)
  assert.ok(ground(w,x+120*c,z+120*s) <= -8)
})

test('the remote Surface map keeps the farmyards and access lanes around Mehis', () => {
  const { grid, seed } = world
  const i = civilisation(world).towns.find(t => t.name === 'Mehis')!.cell
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const atlas = { planet: world, frame }
  const flight = createWorld(seed, 0, atlas).districts!
  const map = mapChart(atlas).plan
  const yards = (plan: typeof map) => plan.works.filter(p => Math.hypot(p.x, p.z) < 8000 &&
    plan.nearby(p.x, p.z, 1).some(l => l.track && Math.hypot(l.x + l.dx - p.x, l.z + l.dz - p.z) < 1))
  const expected = yards(flight)
  assert.ok(expected.length)
  assert.deepEqual(yards(map), expected)
})

test('a rural bend draws both connected approaches and its farm lane reaches the yard', () => {
  const { grid, seed } = world
  const i = civilisation(world).towns.reduce((a, b) => a.population > b.population ? a : b).cell
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const w = createWorld(seed, 0, { planet: world, frame })
  const { lines, works, layout, pavement } = w.districts!
  const drives = lines.filter(l => l.track && Math.hypot(l.x,l.z) < 10000 &&
    works.some(b => Math.hypot(l.x+l.dx-b.x, l.z+l.dz-b.z) < 1))
  assert.ok(drives.length)
  const bend = lines.find((l,k) => {
    const next = lines[k+1]
    return next && !l.track && !l.rail && !next.rail && !next.track &&
      drives.some(d => Math.hypot(l.x-d.x,l.z-d.z) < 600) &&
      Math.hypot(l.x+l.dx-next.x, l.z+l.dz-next.z) < 1 &&
      Math.abs(l.dx*next.dz-l.dz*next.dx) > 40
  })
  assert.ok(bend)
  const col = Math.round((bend.x+bend.dx)/cell), row = Math.round((bend.z+bend.dz)/cell)
  generatePage(w, { x: Math.floor(col/tile), z: Math.floor(row/tile) })
  const k = 4*((col & (N-1)) + (row & (N-1))*N)
  const joint = (Math.round(bend.x+bend.dx)-col*cell+128) | ((Math.round(bend.z+bend.dz)-row*cell+128)<<8)
  const asphalt = pavement.slice(k,k+4).filter((_,j) => ((layout[k+3] >> (2*j)) & 3) === 1)
  assert.ok(asphalt.some(line => (line >>> 16) === joint))
  assert.ok(asphalt.some(line => (line & 65535) === joint))
})

test('a gorge survey spans the dry cliffs and leaves shallow crossings at grade', () => {
  const start = { x: 0, z: 0 }, end = { x: 3100, z: 0 }
  for (const rail of [false, true]) {
    const route = alignment(start, end, x => ({
      h: Math.min(170, 64 + Math.max(0, Math.abs(x - 1550) - 60) * 0.55), water: 65,
    }), rail)
    const deck = route.filter(p => p.span !== undefined)
    assert.ok(deck[0].x <= 1300 && deck.at(-1)!.x >= 1800)
    assert.ok(deck.every(p => p.y >= 170 && p.z === deck[0].z))
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1], b = route[i]
      assert.ok(Math.abs(b.y - a.y) <= 0.075 * Math.hypot(b.x - a.x, b.z - a.z))
    }
  }
  const low = alignment(start, end, x => ({ h: Math.abs(x - 1550) < 60 ? 64 : 69, water: 65 }))
  assert.ok(low.every(p => p.span === undefined))
})

test('a hillside landing stays within road grade after smoothing', () => {
  const route = alignment({ x: 0, z: 0 }, { x: 3100, z: 0 }, x => {
    const d = Math.abs(x - 1550)
    return { h: Math.min(170, 64 + Math.max(0, d - 60) * 0.55) + Math.max(0, d - 310) * 0.1, water: 65 }
  })
  for (const step of [-1, 1]) {
    const i = route.findIndex(p => p.span === (step === -1 ? 0 : 1))
    assert.ok(i > 0)
    const a = route[i], b = route[i + step]
    assert.ok(Math.abs(a.y - b.y) <= 0.075 * Math.hypot(a.x - b.x, a.z - b.z) + 1e-6)
  }
})

test('suspended panels meet across a page seam and leave flight clearance between the towers', () => {
  const w = createWorld(planet.seed, 0, { planet, frame: frameAt([0, 0, 1]) })
  const edge = tile * cell, z = edge / 2
  const site = w.shape(edge, z)
  w.shape = () => ({ ...site, water: 50, h: 48 })
  w.districts!.nearby = () => Array.from({ length: 10 }, (_, i) => ({
    x: edge + (i - 5) * 60, z, dx: 60, dz: 0, y: 120 + i, dy: 1, rail: false, track: false,
    suspension: [i / 10, (i + 1) / 10],
  }))
  for (const x of [1, 0]) generatePage(w, { x, z: 0 })
  for (let d = -299; d < 300; d++) {
    const top = 125 + d / 60
    assert.ok(Math.abs(deckHeight(w, edge + d, z)! - top) < 0.01)
    assert.ok(hitsHouse(w, edge + d, z, top - 0.5))
    assert.ok(!hitsHouse(w, edge + d, z, top - 10))
    assert.ok(!hitsHouse(w, edge + d, z, 52))
  }
  assert.ok(hitsHouse(w, edge - 180, z + 5.5, 170)) // tower
  assert.ok(hitsHouse(w, edge + 60, z - 5.5, 133)) // hanger
  assert.ok(hitsHouse(w, edge, z + 5.5, 130)) // cable at midspan
  assert.ok(!hitsHouse(w, edge, z, 134)) // no low truss
})

test('a steep bridge keeps a continuous deck across terrain pages', () => {
  const w = createWorld(planet.seed, 0, { planet, frame: frameAt([0, 0, 1]) })
  const edge = tile * cell, z = edge / 2
  const site = w.shape(edge, z)
  w.shape = x => {
    const water = 900 + (x - edge) / 4
    return { ...site, water, h: water - 2 }
  }
  w.districts!.nearby = () => [
    { x: edge - 48, z, dx: 96, dz: 0, y: 888, dy: 24, rail: false, track: false },
  ]
  for (const x of [1, 0]) generatePage(w, { x, z: 0 })
  // A crossbeam sits on the seam. The side chord climbs with the deck.
  assert.ok(hitsHouse(w, edge, z, 902.5 + 8.6))
  assert.ok(!hitsHouse(w, edge, z, 902.5 + 7))
  assert.ok(hitsHouse(w, edge + 4, z + 5.1, 903.5 + 8.6))
  assert.ok(!hitsHouse(w, edge + 4, z, 903.5 + 8.6))
  for (let x = edge - 47; x <= edge + 47; x++) {
    const top = 902.5 + (x - edge) / 4
    const actual = deckHeight(w, x, z)
    assert.ok(actual && Math.abs(actual - top) < .01, `at ${x} expected ${top}, got ${actual}`)
    assert.ok(hitsHouse(w, x, z, top - .1))
    assert.ok(!hitsHouse(w, x, z, top + .1))
  }
})

test('Himeles carries the avenue over both quays with continuous truss chords', () => {
  const { grid, seed } = world
  const i = civilisation(world).towns.find(t => t.name === 'Himeles')!.cell
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const w = createWorld(seed, 0, { planet: world, frame })
  generatePage(w, { x: -2, z: -1 })
  const { a, b, length } = w.districts!.plans.get(i)!.streets.find(l =>
    l.bridge && Math.hypot((l.a.x+l.b.x)/2 + 1968, (l.a.z+l.b.z)/2 + 736) < 5
  )!
  const c = (b.x-a.x)/length, s = (b.z-a.z)/length
  // This channel used to have two isolated portals 27 m apart.
  const chord = []
  for (let d = 0; d <= length; d++) {
    const x = a.x+c*d, z = a.z+s*d
    const h = deckHeight(w, x, z)!
    assert.ok(h > sample(w.water, x, z) + 2.65)
    if ([-8.6, 8.6].every(side => hitsHouse(w, x-s*side, z+c*side, h+8.6))) chord.push(d)
  }
  assert.ok(chord.length >= 26)
  assert.equal(chord.length, chord.at(-1)! - chord[0] + 1)
})

test('freight and contact probes share a raised deck across the river west of Himeles', () => {
  const { grid, seed } = world
  const i = civilisation(world).towns.reduce((a, b) => a.population > b.population ? a : b).cell
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const w = createWorld(seed, 0, { planet: world, frame })
  generatePage(w, { x: -2, z: 0 })
  const blocks = w.districts!.blocks[pageIndex(-2, 0)]!
  for (let k = 0; k < blocks.length; k += stride) {
    if (Math.floor(blocks[k + 7]) !== 9) continue
    const x = blocks[k], z = blocks[k + 1]
    const water = sample(w.water, x, z)
    if (ground(w, x, z) >= water) continue
    const top = deckHeight(w, x, z)
    assert.ok(top && top > water + 1)
    assert.ok(hitsHouse(w, x, z, top - 0.5))
    assert.ok(!hitsHouse(w, x, z, top + 0.5))
    assert.ok(!hitsHouse(w, x, z, water))
    return
  }
  assert.fail('Expected a road bridge above open water')
})

test('city collision follows a lot across a rotated terrain chart and clears a reused page', () => {
  const { grid, seed } = world
  const i = civilisation(world).towns.reduce((a, b) => a.population > b.population ? a : b).cell
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const w = createWorld(seed, 0, { planet: world, frame })
  generatePage(w, { x: 0, z: 0 })
  const blocks = w.districts!.blocks[0]!
  let lot = 0
  while (lot < blocks.length && (blocks[lot] < 60 || blocks[lot + 1] < 60)) lot += stride
  assert.ok(lot < blocks.length)
  const x = blocks[lot], z = blocks[lot + 1]
  assert.ok(hitsHouse(w, x, z, ground(w, x, z) + 2))
  assert.ok(!hitsHouse(w, x, z, ground(w, x, z) + 80))
  const rotated = frameAt(direction(frame, -8000, 9000), 1.7)
  const other = createWorld(seed, 0, { planet: world, frame: rotated })
  const p = project(rotated, direction(frame, x, z))
  generatePage(other, { x: Math.floor(p.x / (tile * cell)), z: Math.floor(p.z / (tile * cell)) })
  assert.ok(hitsHouse(other, p.x, p.z, ground(other, p.x, p.z) + 2))
  generatePage(w, { x: pages, z: 0 })
  assert.ok(!hitsHouse(w, x, z, 0))
})

test('Kivo keeps its street plan but plants fewer trees on dry soil and none in permanent snow', () => {
  const { grid, seed } = world
  const i = 536884
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const w = createWorld(seed, 0, { planet: world, frame })
  const city = w.districts!
  const shape = w.shape
  const site = pageIndex(-1, -1)
  function grow(temp: number, wet: number, dry: number) {
    w.shape = (x, z) => ({ ...shape(x, z), temp, wet, dry })
    generatePage(w, { x: -1, z: -1 })
    return city.gardens[site]!
  }
  const lush = grow(0.6, 0.8, 0)
  const buildings = city.blocks[site]
  const desert = grow(0.7, 0.08, 1)
  assert.ok(desert.length > 0 && desert.length < lush.length / 4)
  const cold = grow(0.28, 0.8, 0)
  assert.ok(cold.length > desert.length && cold.length < lush.length)
  for (let k = 3; k < cold.length; k += 4) assert.ok(cold[k] < 1)
  assert.equal(grow(0.06, 0.8, 0).length, 0)
  assert.deepEqual(city.blocks[site], buildings)
  assert.deepEqual(grow(0.7, 0.08, 1), desert)
})

test('Susifan hillside foundations stay level across page boundaries', () => {
  const { grid, seed } = world
  const i = 539430
  const frame = frameAt([grid.x[i], grid.y[i], grid.z[i]])
  const w = createWorld(seed, 0, { planet: world, frame })
  const city = w.districts!
  for (const x of [0, -1]) for (const z of [-1, 0]) generatePage(w, { x, z })
  let sloping = 0, crossing = 0
  for (const lots of city.blocks) {
    if (!lots) continue
    for (let k = 0; k < lots.length; k += stride) {
      const [x, z, a, b, c, s] = lots.subarray(k, k + stride)
      if (lots[k + 7] >= 5 || Math.max(Math.abs(x), Math.abs(z)) > tile * cell - 24) continue
      const floor = ground(w, x, z)
      for (const u of [-a, 0, a]) for (const v of [-b, 0, b]) {
        const px: number = x + u * c - v * s, pz: number = z + u * s + v * c
        assert.equal(ground(w, px, pz), floor)
        if (sample(w.h, px, pz) > floor + 1) sloping++
        if (x * px < 0 || z * pz < 0) crossing++
      }
    }
  }
  assert.ok(sloping && crossing)
  for (const trees of city.gardens) {
    if (!trees) continue
    for (let k = 0; k < trees.length; k += 4)
      assert.ok(!hitsHouse(w, trees[k], trees[k + 1], 0))
  }
})
