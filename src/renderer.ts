import { compileProgram, geometry } from './mesh.ts'
import { trafficMesh, trafficVert } from './trafficMesh.ts'
import { freight, vehicleVert, vehicleFrag } from './freight.ts'
import { runwayNumber } from './airports.ts'
import { airportBuildings } from './airportBuildings.ts'
import { direction, radiusM, transport, type Atlas } from './chart.ts'
import { localSun, type Sky } from './solar.ts'
import { settlements } from './settlements.ts'
import { glowVert, glowFrag } from './skyglow.ts'
import { buildingBatch } from './buildings.ts'
import { planetFields } from './planetTerrain.ts'
import { makeStone, resolution } from './material.ts'
import { FlightCamera, pilotSeat, type CameraMode } from './camera.ts'
import { layers, palette } from './overlays.ts'
import { mat3, mat4, quat, vec3 } from 'gl-matrix'
import { aircraft, cockpit, spinPropeller } from './aircraft.ts'
import type { Flight } from './flight.ts'
import { WingtipTrails } from './trails.ts'
import * as shader from './shaders.ts'
import { blockSize, blockIndex, shadeSize, treesPerCell, distantTrees } from './forest.ts'
import { leafLayers, leafSize, treeMesh, standRange, silhouetteRange } from './canopy.ts'
import {
  cell,
  N,
  random,
  sample,
  size,
  tile,
  pageIndex,
  wrap,
  type Page,
  type Region,
  type World,
} from './terrain.ts'

// Widen only the 24, 48 and 96 m rings to cover the regional cache.
// Each ring's inner edge must still meet the previous ring's outer edge.
function terrainGrid(gl: WebGL2RenderingContext, factor: number) {
  const edge = 24 / factor
  const finest = (cell * factor) / 64,
    coarsest = cell * 64 * factor
  const mesh = gl.createVertexArray()
  gl.bindVertexArray(mesh)
  const indices = new Uint16Array(6 * edge * edge)
  const vertices = new Uint8Array(2 * (edge + 1) ** 2)
  let n = 0
  for (let z = 0; z <= edge; z++)
    for (let x = 0; x <= edge; x++) {
      const i = z * (edge + 1) + x
      vertices[2 * i] = x
      vertices[2 * i + 1] = z
      if (x === edge || z === edge) continue
      indices[n++] = i
      indices[n++] = i + edge + 1
      indices[n++] = i + edge + 2
      indices[n++] = i
      indices[n++] = i + edge + 2
      indices[n++] = i + 1
    }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.UNSIGNED_BYTE, false, 0, 0)
  const rings = 1 + Math.log2(coarsest / finest)
  const patches = new Float32Array(3 * rings * ((2 * 192) / (factor * edge)) ** 2)
  const instances = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, instances)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0)
  gl.vertexAttribDivisor(1, 1)
  // Extend the frustum bounds by the maximum drop of the globe under a
  // patch, plus the horizontal shift from elevation and arc foreshortening.
  const planes = new Float64Array(20)
  function visible(x: number, z: number, half: number, eye: vec3, reach: number) {
    const distance = Math.sqrt((x - eye[0]) ** 2 + (z - eye[2]) ** 2)
    if (distance - Math.SQRT2 * half > reach) return false
    const far = distance + Math.SQRT2 * half
    const drop = (far * far) / (2 * radiusM)
    const margin = half + (far * Math.max(8100, drop / 3)) / radiusM
    for (let i = 0; i < 20; i += 5)
      if (planes[i] * x + planes[i + 1] * z + planes[i + 2] + planes[i + 3] * margin + planes[i + 4] * drop < 0) return false
    return true
  }
  return (altitude: number, eye: vec3, vp: mat4, innerRadius: number, reach: number) => {
    const radius = (spacing: number) => {
      if (spacing < cell * factor) return innerRadius / factor
      return (spacing <= cell * 4 * factor ? 192 : 144) / factor
    }
    for (let k = 0; k < 4; k++) {
      const row = k % 2,
        sign = k < 2 ? 1 : -1
      const x = vp[3] + sign * vp[row],
        y = vp[7] + sign * vp[row + 4],
        z = vp[11] + sign * vp[row + 8]
      planes[5 * k] = x
      planes[5 * k + 1] = z
      planes[5 * k + 2] = vp[15] + sign * vp[row + 12] + Math.max(0, 8100 * y)
      planes[5 * k + 3] = Math.abs(x) + Math.abs(z)
      planes[5 * k + 4] = Math.max(0, -y)
    }
    let step = finest,
      count = 0
    while (step * radius(step) <= altitude && step < coarsest) step *= 2
    for (let spacing = step; spacing <= coarsest; spacing *= 2) {
      const cx = Math.floor(eye[0] / spacing),
        cz = Math.floor(eye[2] / spacing)
      const half = edge * 0.5 * spacing
      const outer = radius(spacing),
        inner = spacing > step ? radius(spacing / 2) / 2 : 0
      for (let j = -outer; j < outer; j += edge)
        for (let i = -outer; i < outer; i += edge) {
          if (Math.max(Math.abs(i + edge / 2), Math.abs(j + edge / 2)) < inner) continue
          const x = (cx + i) * spacing,
            z = (cz + j) * spacing
          // Edge vertices can move one cell onto the parent grid.
          if (!visible(x + half, z + half, half + spacing, eye, reach)) continue
          patches[count++] = x
          patches[count++] = z
          patches[count++] = spacing
        }
    }
    gl.bindVertexArray(mesh)
    gl.bindBuffer(gl.ARRAY_BUFFER, instances)
    gl.bufferData(gl.ARRAY_BUFFER, patches, gl.STREAM_DRAW, 0, count)
    gl.drawElementsInstanced(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0, count / 3)
  }
}

export function renderer(gl: WebGL2RenderingContext) {
  function program(vertex: string, fragment: string) {
    const p = compileProgram(gl, vertex, fragment)
    gl.useProgram(p)
    gl.uniform1i(gl.getUniformLocation(p, 'districtMap'), 16)
    return {
      p,
      vp: gl.getUniformLocation(p, 'vp'),
      eye: gl.getUniformLocation(p, 'eye'),
      altitude: gl.getUniformLocation(p, 'altitude'),
      gridScale: gl.getUniformLocation(p, 'gridScale'),
      origin: gl.getUniformLocation(p, 'origin'),
      sun: gl.getUniformLocation(p, 'sun'),
      wind: gl.getUniformLocation(p, 'wind'),
      spin: gl.getUniformLocation(p, 'spin'),
      time: gl.getUniformLocation(p, 'time'),
      inverse: gl.getUniformLocation(p, 'inverseView'),
      wheels: gl.getUniformLocation(p, 'wheels'),
      power: gl.getUniformLocation(p, 'power'),
      jet: gl.getUniformLocation(p, 'jet'),
      model: gl.getUniformLocation(p, 'model'),
      viewport: gl.getUniformLocation(p, 'viewport'),
      grain: gl.getUniformLocation(p, 'grain'),
      distant: gl.getUniformLocation(p, 'distant'),
      horizon: gl.getUniformLocation(p, 'horizon'),
      planetFrame: gl.getUniformLocation(p, 'planetFrame'),
      chartFrame: gl.getUniformLocation(p, 'chartFrame'),
      planetTerrain: gl.getUniformLocation(p, 'planetTerrain'),
      planetGrain: gl.getUniformLocation(p, 'planetGrain'),
      farWater: gl.getUniformLocation(p, 'farWater'),
      flow: gl.getUniformLocation(p, 'runoff'),
      climate: gl.getUniformLocation(p, 'climateMap'),
      hydrology: gl.getUniformLocation(p, 'hydrology'),
      geography: gl.getUniformLocation(p, 'geography'),
      seed: gl.getUniformLocation(p, 'terrainSeed'),
      stone: gl.getUniformLocation(p, 'stoneMap'),
      shadows: gl.getUniformLocation(p, 'shadows'),
      aircraftPos: gl.getUniformLocation(p, 'aircraftPos'),
      fields: gl.getUniformLocation(p, 'fields[0]'),
      nearTree: gl.getUniformLocation(p, 'nearTree'),
      reflectedTree: gl.getUniformLocation(p, 'reflectedTree'),
      treeRange: gl.getUniformLocation(p, 'treeRange'),
      elapsed: gl.getUniformLocation(p, 'elapsed'),
      projectionScale: gl.getUniformLocation(p, 'projectionScale'),
      splash: gl.getUniformLocation(p, 'splash'),
      reflection: gl.getUniformLocation(p, 'reflection'),
      mirrorLevel: gl.getUniformLocation(p, 'mirrorLevel'),
    }
  }
  const sky = program(shader.skyVert, shader.skyFrag)
  const mirrorSky = gl.getUniformLocation(sky.p, 'mirror')
  const rain = program(shader.rainVert, shader.rainFrag)
  const velocity = gl.getUniformLocation(rain.p, 'velocity')
  const bank = program(shader.skyVert, shader.cloudFrag)
  const scatter = program(shader.presentVert, shader.scatterFrag)
  for (const pass of [bank, scatter]) {
    gl.useProgram(pass.p)
    gl.uniform1i(gl.getUniformLocation(pass.p, 'sceneDepth'), 10)
  }
  gl.uniform1i(scatter.reflection, 2)
  const rotation = quat.create(), wind = mat3.create()
  const lights = program(shader.skyVert, shader.lightsFrag)
  // The reflection has one third the linear resolution. Keep each patch's
  // world extent and morph range but shade only one ninth of its triangles.
  const mirrorFactor = 3
  // Even an inactive branch inside the road loop slows the daytime pass.
  // Compile both variants up front so sunset doesn't stall a flight.
  const ground = [false, true].map((lit) => {
    const pass = program(shader.groundVert, shader.groundFrag(lit))
    gl.uniform1i(gl.getUniformLocation(pass.p, 'numbers'), 15)
    return {
      ...pass,
      index: gl.getUniformLocation(pass.p, 'overlayIndex'),
      opacity: gl.getUniformLocation(pass.p, 'opacity'),
      map: gl.getUniformLocation(pass.p, 'overlayMap'),
      colors: gl.getUniformLocation(pass.p, 'ramp[0]'),
      stops: gl.getUniformLocation(pass.p, 'stops'),
      discrete: gl.getUniformLocation(pass.p, 'discrete'),
      cells: gl.getUniformLocation(pass.p, 'cellCentered'),
    }
  })
  const mirrorLand = program(shader.groundVert, shader.reflectedFrag)
  const fir = program(shader.firVert, shader.firFrag)
  const houses = program(shader.houseVert, shader.houseFrag)
  const vehicles = program(vehicleVert, vehicleFrag)
  const drawFreight = freight(gl, vehicles.p)
  const buildings = buildingBatch(gl)
  const towns = settlements(gl)
  const blocks = program(shader.blockVert, shader.blockFrag)
  const lamps = program(shader.lampVert, shader.lampFrag)
  const glow = program(glowVert, glowFrag)
  let changed = true
  let detailPage = -1
  function drawDistricts(world: World, x: number, z: number) {
    if (!world.districts) return
    const i = Math.floor(x / (tile * cell)), j = Math.floor(z / (tile * cell))
    if (changed || detailPage !== pageIndex(i, j)) {
      // Only upload small garden structures and furniture near the aircraft.
      detailPage = pageIndex(i, j)
      const blocks = world.districts.blocks.slice()
      for (let u = i - 1; u <= i + 1; u++)
        for (let v = j - 1; v <= j + 1; v++)
          blocks.push(world.districts.details[pageIndex(u, v)])
      const instances = new Float32Array(blocks.reduce((sum, b) => sum + (b?.length ?? 0), 0))
      let offset = 0
      for (const b of blocks) {
        if (!b) continue
        instances.set(b, offset)
        offset += b.length
      }
      buildings.upload(instances)
      changed = false
    }
    buildings.draw()
  }
  const rocks = program(shader.rockVert, shader.rockFrag)
  const cover = program(shader.groundCoverVert, shader.groundCoverFrag)
  const blast = program(shader.blastVert, shader.blastFrag)
  const exhaust = program(shader.exhaustVert, shader.exhaustFrag)
  const trails = new WingtipTrails()
  const vapor = program(shader.trailVert, shader.trailFrag)
  const trailPoints = gl.getUniformLocation(vapor.p, 'points[0]')
  const lastPoint = gl.getUniformLocation(vapor.p, 'lastPoint')
  const plane = program(shader.planeVert, shader.planeFrag)
  const gauges = gl.getUniformLocation(plane.p, 'gauges')
  const propSpin = gl.getUniformLocation(plane.p, 'propSpin')
  let bladeAngle = 0,
    lastTime = 0
  const drawAirports = airportBuildings(gl, program)
  const traffic = program(trafficVert, vehicleFrag)
  const drawTraffic = trafficMesh(gl, traffic.model, traffic.wheels)
  // Projected airfields no longer fall neatly into square sectors.
  const fields = new Float32Array(16 * 8)
  function prepareFields(world: World, x: number, z: number, ox: number, oz: number) {
    const sites = world.airports.nearby(x, z, size / 2 - tile * cell)
    fields.fill(0)
    for (const [slot, a] of sites.entries()) {
      fields.set(
        [
          a.x - ox,
          a.z - oz,
          a.cos,
          a.sin,
          a.halfWidth,
          a.halfLength,
          runwayNumber(a),
          a.parallel ?? 0,
        ],
        8 * slot,
      )
    }
    return sites
  }
  const drawLand = terrainGrid(gl, 1)
  const drawCoarse = terrainGrid(gl, mirrorFactor)
  function airframe(kind: Flight['kind']) {
    const { vertices, hinges, firstBlade } = aircraft(kind)
    const bladeVertices = vertices.length / 9 - firstBlade
    const drawBody = geometry(gl, vertices)
    const parts = hinges.map(({ pivot, axis, surface, vertices }) => ({
      draw: geometry(gl, vertices),
      pivot,
      axis,
      surface,
      offset: vec3.negate(vec3.create(), pivot),
    }))
    const joint = mat4.create()
    const lo = vec3.fromValues(Infinity, Infinity, Infinity),
      hi = vec3.fromValues(-Infinity, -Infinity, -Infinity)
    for (const mesh of [vertices, ...hinges.map((h) => h.vertices)])
      for (let i = 0; i < mesh.length; i += 9)
        for (let j = 0; j < 3; j++) {
          lo[j] = Math.min(lo[j], mesh[i + j])
          hi[j] = Math.max(hi[j], mesh[i + j])
        }
    // Include the Spirit's full heat trail in the high-resolution viewport.
    if (kind === 'spirit') hi[2] = 14.5
    // A canted fin sweeps upward at full rudder (about 0.13 m on the Blackbird).
    hi[1] += 0.2
    const corners = Array.from({ length: 8 }, (_, i) =>
      vec3.fromValues(i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]),
    )
    function draw(f: Flight, pilot = false) {
      gl.uniform1f(plane.wheels, f.gearExtension)
      gl.uniformMatrix4fv(plane.model, false, model)
      // From the seat, blend a short sweep of the blades to soften windshield flicker.
      const samples = pilot && bladeVertices ? 21 : 1
      if (bladeVertices) gl.uniform2f(propSpin, bladeAngle, spinPropeller(0, f.power, 0.025 / samples))
      if (samples > 1) {
        drawBody(0, firstBlade)
        gl.enable(gl.BLEND)
        gl.blendColor(0, 0, 0, 1 / samples)
        gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA)
        gl.depthMask(false)
        drawBody(firstBlade, bladeVertices, samples)
        gl.depthMask(true)
        gl.disable(gl.BLEND)
      } else drawBody()
      for (const part of parts) {
        mat4.translate(joint, model, part.pivot)
        mat4.rotate(joint, joint, f.surfaces[part.surface], part.axis)
        mat4.translate(joint, joint, part.offset)
        gl.uniformMatrix4fv(plane.model, false, joint)
        part.draw()
      }
    }
    return {
      draw,
      corners,
      fromSeat: vec3.negate(vec3.create(), pilotSeat[kind]),
      drawCockpit: geometry(gl, cockpit(kind)),
    }
  }
  const jetId = { cub: 0, raptor: 1, blackbird: 2, spirit: 3 }
  const planes = {
    cub: airframe('cub'),
    raptor: airframe('raptor'),
    blackbird: airframe('blackbird'),
    spirit: airframe('spirit'),
  }
  // Share the two hexagonal rings and cap across all faces of a rock.
  const rockMesh = gl.createVertexArray()
  gl.bindVertexArray(rockMesh)
  const faces = []
  for (let i = 0; i < 6; i++) {
    const next = (i + 1) % 6
    faces.push(i, next, i + 6, i + 6, next, next + 6, i + 6, next + 6, 12)
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array(faces), gl.STATIC_DRAW)
  const grassMesh = gl.createVertexArray()
  gl.bindVertexArray(grassMesh)
  const blades = []
  for (let i = 0; i < 35; i += 5) blades.push(i, i + 1, i + 2, i + 1, i + 3, i + 2, i + 2, i + 3, i + 4)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array(blades), gl.STATIC_DRAW)
  const tree = treeMesh()
  gl.useProgram(fir.p)
  gl.uniform1i(gl.getUniformLocation(fir.p, 'canopy'), 15)
  gl.activeTexture(gl.TEXTURE15)
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture())
  gl.texImage3D(
    gl.TEXTURE_2D_ARRAY,
    0,
    gl.RG8,
    leafSize,
    leafSize,
    leafLayers,
    0,
    gl.RG,
    gl.UNSIGNED_BYTE,
    tree.pixels,
  )
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  const trees = gl.createVertexArray()
  gl.bindVertexArray(trees)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, tree.vertices, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tree.indices, gl.STATIC_DRAW)
  for (let i = 0; i < 3; i++) {
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12)
  }
  const instances = gl.createBuffer()
  const nearby = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, instances)
  gl.enableVertexAttribArray(3)
  gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 16, 0)
  gl.vertexAttribDivisor(3, 1)
  let forest: Float32Array[] = []
  let lastBlock = -1,
    lastNear = -1,
    nearCount = 0
  // Bound the nearest drawable terrain, including the displacement in
  // relief.ts. Recheck block heights only as the cache or camera moves.
  const peaks = new Float32Array(49)
  let peakBlock = -1
  function clearance(world: World) {
    const x = Math.floor(eye[0] / blockSize),
      z = Math.floor(eye[2] / blockSize)
    const key = blockIndex(x, z)
    let nearest = 1100
    for (let j = -3; j <= 3; j++)
      for (let i = -3; i <= 3; i++) {
        const k = (j + 3) * 7 + i + 3
        if (key !== peakBlock) {
          let high = 0
          // Include the spline's outer taps and the local water surface.
          for (let b = (z + j) * 16 - 1; b <= (z + j + 1) * 16 + 1; b++)
            for (let a = (x + i) * 16 - 1; a <= (x + i + 1) * 16 + 1; a++) {
              const index = (b & (N - 1)) * N + (a & (N - 1))
              high = Math.max(high, world.initial[index], world.h[index], world.water[index])
            }
          peaks[k] = high + 80
        }
        const dx = Math.abs(eye[0] - (x + i + 0.5) * blockSize) - blockSize * 0.5
        const dz = Math.abs(eye[2] - (z + j + 0.5) * blockSize) - blockSize * 0.5
        nearest = Math.min(nearest, Math.max(dx, dz, eye[1] - peaks[k], 0))
      }
    peakBlock = key
    return nearest
  }
  let data = new Float32Array(0)
  const groves: { x: number; z: number; low: number; high: number; distant: boolean; end: number }[] = []
  // Reject whole forest blocks before their individual trees sample the
  // terrain. Draw adjacent visible batches together from the same buffer.
  function drawGroves(mirror: boolean) {
    const half = blockSize * .5 + 60
    let start = 0, end = 0
    function flush() {
      if (end > start) {
        gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 16, start * 16)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, end - start)
      }
    }
    for (const grove of groves) {
      let visible = !(mirror && grove.distant)
      for (let k = 0; visible && k < 4; k++) {
        const row = k % 2, sign = k < 2 ? 1 : -1
        const a = vp[3] + sign * vp[row]
        const b = vp[7] + sign * vp[row + 4]
        const c = vp[11] + sign * vp[row + 8]
        const d = vp[15] + sign * vp[row + 12]
        if (a * grove.x + c * grove.z + d + (Math.abs(a) + Math.abs(c)) * half +
            b * (b > 0 ? grove.high : grove.low) < 0) {
          visible = false
          break
        }
      }
      if (!visible) {
        flush()
        start = grove.end
      }
      end = grove.end
    }
    flush()
  }
  // Group the full meshes around 96 m squares. Each square needs all trees
  // within the last LOD transition (280 m) plus its 68 m half-diagonal.
  const nearStep = blockSize / 4
  const padding = Math.ceil(nearStep * Math.SQRT1_2)
  const nearRadius = 280 + padding
  const nearData = new Float32Array(4 * treesPerCell * (Math.ceil((4 * nearRadius) / cell) + 2) ** 2)
  function drawTrees(world: World, distance: number, mirror: boolean, treeRange: number) {
    gl.uniform1f(fir.treeRange, treeRange)
    gl.uniform1i(fir.reflectedTree, Number(mirror))
    const x = Math.floor(eye[0] / blockSize),
      z = Math.floor(eye[2] / blockSize)
    if (lastBlock !== blockIndex(x, z)) {
      lastBlock = blockIndex(x, z)
      const batches: Float32Array[] = []
      groves.length = 0
      let total = 0
      const radius = Math.ceil(silhouetteRange / blockSize)
      for (let j = -radius; j <= radius; j++)
        for (let i = -radius; i <= radius; i++) {
          // Minimum distance between the two blocks, including the full
          // range of camera positions until the next buffer update.
          const d = blockSize * Math.hypot(Math.max(0, Math.abs(i) - 1), Math.max(0, Math.abs(j) - 1))
          if (d > silhouetteRange) continue
          const patch = forest[blockIndex(x + i, z + j)]
          const batch = d > standRange ? distantTrees(patch) : patch
          if (batch.length) {
            batches.push(batch)
            total += batch.length
            const bx = x + i, bz = z + j
            let low = Infinity, high = -Infinity
            for (let row = bz * 16 - 1; row <= bz * 16 + 17; row++)
              for (let col = bx * 16 - 1; col <= bx * 16 + 17; col++) {
                const k = (col & (N - 1)) + (row & (N - 1)) * N
                low = Math.min(low, world.initial[k], world.h[k])
                high = Math.max(high, world.initial[k], world.h[k])
              }
            groves.push({ x: (bx + .5) * blockSize, z: (bz + .5) * blockSize,
              low: low - 100, high: high + 120, distant: d > standRange, end: total / 4 })
          }
        }
      if (data.length < total) data = new Float32Array(Math.ceil(total * 1.25))
      let cursor = 0
      for (const batch of batches) {
        data.set(batch, cursor)
        cursor += batch.length
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, instances)
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, total), gl.DYNAMIC_DRAW)
    }
    gl.bindVertexArray(trees)
    if (!mirror && distance < 280 * treeRange) {
      const cx = (Math.floor(eye[0] / nearStep) + 0.5) * nearStep
      const cz = (Math.floor(eye[2] / nearStep) + 0.5) * nearStep
      const radius = 280 * treeRange + padding
      const key = cx + cz * 1024 + treeRange
      gl.bindBuffer(gl.ARRAY_BUFFER, nearby)
      if (lastNear !== key) {
        let n = 0
        for (let j = z - 1; j <= z + 1; j++)
          for (let i = x - 1; i <= x + 1; i++) {
            const batch = forest[blockIndex(i, j)]
            for (let k = 0; k < batch.length; k += 4) {
              const dx = wrap(batch[k] - cx)
              const dz = wrap(batch[k + 1] - cz)
              if (dx * dx + dz * dz > radius * radius) continue
              for (let a = 0; a < 4; a++) nearData[n++] = batch[k + a]
            }
          }
        gl.bufferData(gl.ARRAY_BUFFER, nearData.subarray(0, n), gl.DYNAMIC_DRAW)
        nearCount = n / 4
        lastNear = key
      }
      gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 16, 0)
      gl.uniform1i(fir.nearTree, 1)
      gl.drawElementsInstanced(gl.TRIANGLES, tree.indices.length, gl.UNSIGNED_SHORT, 0, nearCount)
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, instances)
    gl.uniform1i(fir.nearTree, 0)
    drawGroves(mirror)
  }
  function texture(unit: number, filter: number = gl.LINEAR) {
    const tex = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    return tex
  }
  // The number atlas is generated once and mipmapped like the terrain materials.
  const atlas = document.createElement('canvas')
  atlas.width = atlas.height = 6 * 128
  const ink = atlas.getContext('2d')!
  ink.font = 'bold 134px Arial, sans-serif'
  ink.textAlign = 'center'
  for (let i = 0; i < 36; i++)
    ink.fillText(String(i + 1).padStart(2, '0'), (i % 6) * 128 + 64, Math.floor(i / 6) * 128 + 111, 111)
  texture(15)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas)
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  texture(6)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, null)
  let activeRegion = new Map<number, WebGLTexture>()
  // The regional chart rolls with the aircraft. The six outer faces only
  // change on regeneration, so retain them across chart changes.
  const globe = gl.createTexture()
  const grain = gl.createTexture()
  let uploaded: Atlas['planet'] | undefined
  function uploadGlobe({ planet }: Atlas) {
    if (uploaded === planet) return
    const { grid, height, relief, moisture } = planet
    const { depth, grain: bytes } = planetFields(planet)
    const n = grid.size
    const pixels = new Float32Array(4 * n * n)
    gl.activeTexture(gl.TEXTURE13)
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, globe)
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    for (let face = 0; face < 6; face++) {
      for (let i = 0; i < n * n; i++) {
        const k = face * n * n + i
        pixels[4 * i] = height[k]
        pixels[4 * i + 1] = depth[k]
        pixels[4 * i + 2] = relief[k]
        pixels[4 * i + 3] = moisture[k]
      }
      gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, gl.RGBA16F, n, n, 0, gl.RGBA, gl.FLOAT, pixels)
    }
    gl.activeTexture(gl.TEXTURE9)
    gl.bindTexture(gl.TEXTURE_3D, grain)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 64, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
    uploaded = planet
  }
  function material(unit: number, pixels: Uint8ClampedArray) {
    texture(unit)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      resolution,
      resolution,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      pixels,
    )
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  }
  material(4, makeStone())
  texture(1)
  const rng = random(129)
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.R8,
    256,
    256,
    0,
    gl.RED,
    gl.UNSIGNED_BYTE,
    Uint8Array.from({ length: 65536 }, () => rng() * 256),
  )
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  // Only the scenery follows adaptive resolution. Reconstruct the colour
  // and depth behind the aircraft in a small multisampled viewport.
  const screen = program(shader.presentVert, shader.presentFrag(false))
  gl.useProgram(screen.p)
  gl.uniform1i(gl.getUniformLocation(screen.p, 'scenery'), 9)
  const present = program(shader.presentVert, shader.presentFrag(true))
  gl.useProgram(present.p)
  gl.uniform1i(gl.getUniformLocation(present.p, 'scenery'), 9)
  gl.uniform1i(gl.getUniformLocation(present.p, 'sceneDepth'), 10)
  const scenery = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, scenery)
  function attachment(unit: number, point: number, filter: number) {
    const tex = texture(unit, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, point, gl.TEXTURE_2D, tex, 0)
    return tex
  }
  const sceneColor = attachment(9, gl.COLOR_ATTACHMENT0, gl.LINEAR)
  attachment(10, gl.DEPTH_ATTACHMENT, gl.NEAREST)
  // Sample the depth texture while blending into its companion colour buffer.
  const air = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, air)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneColor, 0)
  let w = 0,
    h = 0
  const detail = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, detail)
  function buffer(point: number) {
    const rb = gl.createRenderbuffer()
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, point, gl.RENDERBUFFER, rb)
    return rb
  }
  const detailColor = buffer(gl.COLOR_ATTACHMENT0),
    detailDepth = buffer(gl.DEPTH_ATTACHMENT)
  // MSAA resolve requires matching source and destination rectangles.
  const resolved = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, resolved)
  // The Spirit reads this image back in its heat-distortion pass.
  attachment(17, gl.COLOR_ATTACHMENT0, gl.LINEAR)
  gl.useProgram(exhaust.p)
  gl.uniform1i(gl.getUniformLocation(exhaust.p, 'behind'), 17)
  let capacityX = 0,
    capacityY = 0
  const mvp = mat4.create(),
    corner = vec3.create()
  // Only terrain and trees depend on the mirror elevation. Keep the sky
  // available to water at other heights without using another sampler.
  const reflected = gl.createTexture()
  gl.activeTexture(gl.TEXTURE2)
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, reflected)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  function reflectionLayer(layer: number) {
    const target = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, reflected, 0, layer)
    return target
  }
  const cloudTarget = reflectionLayer(0)
  const bankTarget = reflectionLayer(2)
  const landTarget = reflectionLayer(1)
  const depth = buffer(gl.DEPTH_ATTACHMENT)
  const camera = new FlightCamera()
  const { eye, matrix: view } = camera
  const projection = mat4.create(),
    vp = mat4.create()
  const inverse = mat4.create(),
    forwardSky = mat4.create(),
    model = mat4.create()
  // Enclose both heat volumes at full power, in airframe coordinates.
  const wake = Array.from({ length: 8 }, (_, i) =>
    vec3.fromValues(i & 1 ? 5.82 : -5.82, i & 2 ? 1.77 : -0.47, i & 4 ? 14.43 : 3.43),
  )
  function aircraftBounds(corners: vec3[]) {
    const width = gl.drawingBufferWidth,
      height = gl.drawingBufferHeight
    // Project the mesh bounds so looking around, rolling and switching
    // aircraft never clips the tips of the wings.
    mat4.multiply(mvp, vp, model)
    let x0 = width,
      y0 = height,
      x1 = 0,
      y1 = 0
    for (const point of corners) {
      vec3.transformMat4(corner, point, mvp)
      const x = (corner[0] + 1) * width * 0.5,
        y = (corner[1] + 1) * height * 0.5
      x0 = Math.min(x0, Math.floor(x) - 3)
      y0 = Math.min(y0, Math.floor(y) - 3)
      x1 = Math.max(x1, Math.ceil(x) + 3)
      y1 = Math.max(y1, Math.ceil(y) + 3)
    }
    x0 = Math.max(0, x0)
    y0 = Math.max(0, y0)
    x1 = Math.min(width, x1)
    y1 = Math.min(height, y1)
    const dx = x1 - x0,
      dy = y1 - y0
    return { x0, y0, x1, y1, dx, dy }
  }
  type ScreenRect = ReturnType<typeof aircraftBounds>
  function beginAircraft({ x0, y0, dx, dy }: ScreenRect) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, detail)
    // Grow in blocks so a camera turn does not reallocate on every frame.
    if (dx > capacityX || dy > capacityY) {
      capacityX = Math.max(capacityX, Math.ceil(dx / 256) * 256)
      capacityY = Math.max(capacityY, Math.ceil(dy / 256) * 256)
      gl.bindRenderbuffer(gl.RENDERBUFFER, detailColor)
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.RGBA8, capacityX, capacityY)
      gl.bindRenderbuffer(gl.RENDERBUFFER, detailDepth)
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.DEPTH_COMPONENT24, capacityX, capacityY)
      gl.activeTexture(gl.TEXTURE0 + 17)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, capacityX, capacityY, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    }
    gl.enable(gl.SCISSOR_TEST)
    gl.scissor(0, 0, dx, dy)
    gl.viewport(-x0, -y0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    gl.depthFunc(gl.ALWAYS)
    gl.useProgram(present.p)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.depthFunc(gl.LEQUAL)
  }
  function resolveAircraft(x0: number, y0: number, x1: number, y1: number) {
    gl.disable(gl.SCISSOR_TEST)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolved)
    gl.blitFramebuffer(x0, y0, x1, y1, x0, y0, x1, y1, gl.COLOR_BUFFER_BIT, gl.NEAREST)
  }
  let rw = 0,
    rh = 0
  // Only the first three mip levels are sampled by the canopy shader.
  // Box-filter the incoming tile in place instead of regenerating the
  // entire 4096-square shadow map when a row of terrain finishes loading.
  const shadowLevels = 3
  const shadeTile = new Uint8Array((tile * 2) ** 2)
  function shadowMips(shade: Uint8Array, area: Region) {
    let source = shade,
      stride = shadeSize,
      offset = (area.z * stride + area.x) * 4
    for (let level = 1; level <= shadowLevels; level++) {
      const factor = 4 / (1 << level)
      const width = tile * factor
      for (let z = 0; z < width; z++)
        for (let x = 0; x < width; x++) {
          const i = offset + 2 * (x + z * stride)
          shadeTile[z * width + x] =
            (source[i] + source[i + 1] + source[i + stride] + source[i + stride + 1] + 2) >> 2
        }
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        level,
        area.x * factor,
        area.z * factor,
        width,
        width,
        gl.RED,
        gl.UNSIGNED_BYTE,
        shadeTile,
      )
      source = shadeTile
      stride = width
      offset = 0
    }
  }
  let layerPixels: Uint8Array | undefined
  function patch(unit: number, data: Uint8Array | Uint32Array, area: Region, n: number, format: number, factor = 1) {
    const x = area.x * factor,
      z = area.z * factor
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, n)
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      x,
      z,
      area.width * factor,
      area.height * factor,
      format,
      data instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_BYTE,
      data,
      (x + z * n) * (format === gl.RGBA || format === gl.RGBA_INTEGER ? 4 : format === gl.RG ? 2 : 1),
    )
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0)
  }
  let marker: WebGLSync | null = null
  gl.enable(gl.DEPTH_TEST)
  gl.depthFunc(gl.LEQUAL)
  return {
    camera,
    trails,
    vp,
    // Check an older frame without ever waiting on the GPU. Animation
    // callbacks can stay at 60 Hz while the command queue grows behind them.
    gpuBehind() {
      const late = marker !== null && gl.clientWaitSync(marker, 0, 0) === gl.TIMEOUT_EXPIRED
      if (marker) gl.deleteSync(marker)
      marker = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
      return late
    },
    overlay(index: number, world: World) {
      const layer = layers[index - 1]
      layerPixels = undefined
      for (const overlay of ground) {
        gl.useProgram(overlay.p)
        gl.uniform1i(overlay.index, index)
        gl.uniform1i(overlay.map, 6)
        if (!layer) continue
        gl.uniform3fv(overlay.colors, palette(layer))
        gl.uniform1i(overlay.stops, layer.colors.length)
        gl.uniform1i(overlay.discrete, Number(!!layer.categories))
        gl.uniform1i(overlay.cells, Number(!!layer.cells))
      }
      if (!layer?.data) return
      const pixels = layer.data(world)
      layerPixels = pixels
      const n = Math.sqrt(pixels.length)
      gl.activeTexture(gl.TEXTURE6)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, n, n, 0, gl.RED, gl.UNSIGNED_BYTE, pixels)
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MAG_FILTER,
        layer.categories || layer.cells ? gl.NEAREST : gl.LINEAR,
      )
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MIN_FILTER,
        layer.categories ? gl.NEAREST : gl.LINEAR_MIPMAP_LINEAR,
      )
      if (!layer.categories) gl.generateMipmap(gl.TEXTURE_2D)
    },
    opacity(amount: number) {
      for (const overlay of ground) {
        gl.useProgram(overlay.p)
        gl.uniform1f(overlay.opacity, amount)
      }
    },
    // Upload into a separate set, restoring the live bindings before
    // every yield so draws and rolling tile patches keep using one chart.
    *region(world: World, ready = () => true) {
      const next = new Map<number, WebGLTexture>()
      function* stage(unit: number, data: Uint8Array | Uint32Array, width: number, format: number, storage: number) {
        const integer = data instanceof Uint32Array
        const levels = unit === 5 ? shadowLevels + 1 : 1
        const stride = width * (format === gl.RED ? 1 : format === gl.RG ? 2 : 4)
        const height = data.length / stride
        const tex = texture(unit, integer ? gl.NEAREST : gl.LINEAR)
        next.set(unit, tex)
        gl.texStorage2D(gl.TEXTURE_2D, levels, storage, width, height)
        // Keep transfers at or below 1 MiB, including the 64 MiB lot atlas.
        const rows = Math.floor(1048576 / (stride * data.BYTES_PER_ELEMENT))
        for (let y = 0; y < height; y += rows) {
          gl.activeTexture(gl.TEXTURE0 + unit)
          gl.bindTexture(gl.TEXTURE_2D, tex)
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, width, Math.min(rows, height - y), format,
            integer ? gl.UNSIGNED_INT : gl.UNSIGNED_BYTE, data, y * stride)
          if (levels > 1 && y + rows >= height) {
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, shadowLevels)
            gl.generateMipmap(gl.TEXTURE_2D)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
          }
          gl.bindTexture(gl.TEXTURE_2D, activeRegion.get(unit) ?? null)
          yield
        }
      }
      try {
        yield* stage(7, world.far, 512, gl.RGBA, gl.RGBA8)
        yield* stage(12, world.farWater, 512, gl.RG, gl.RG8)
        yield* stage(14, world.hydrology, N, gl.RGBA, gl.RGBA8)
        yield* stage(11, world.geography, N, gl.RGBA, gl.RGBA8)
        yield* stage(8, world.landUse, N, gl.RGBA, gl.RGBA8)
        if (world.districts) yield* stage(16, world.districts.pixels, N, gl.RGBA_INTEGER, gl.RGBA32UI)
        yield* stage(3, world.climate, N, gl.RGBA, gl.RGBA8)
        yield* stage(5, world.shade, shadeSize, gl.RED, gl.R8)
        yield* stage(0, world.pixels, N, gl.RGBA, gl.RGBA8)
        if (!ready()) return false
        if (world.atlas) uploadGlobe(world.atlas)
        for (const [unit, tex] of next) {
          gl.activeTexture(gl.TEXTURE0 + unit)
          gl.bindTexture(gl.TEXTURE_2D, tex)
        }
        for (const tex of activeRegion.values()) gl.deleteTexture(tex)
        activeRegion = next
        changed = true
        forest = world.forest
        peakBlock = lastBlock = lastNear = -1
        return true
      } finally {
        // A restart or a long low approach can invalidate the incoming chart.
        if (next !== activeRegion) for (const tex of next.values()) gl.deleteTexture(tex)
      }
    },
    horizon(world: World, page: Page) {
      const area = { x: (page.x * tile) & 511, z: (page.z * tile) & 511, width: tile, height: tile }
      patch(7, world.far, area, 512, gl.RGBA)
      patch(12, world.farWater, area, 512, gl.RG)
    },
    page(world: World, area: Region) {
      patch(14, world.hydrology, area, N, gl.RGBA)
      patch(11, world.geography, area, N, gl.RGBA)
      patch(8, world.landUse, area, N, gl.RGBA)
      if (world.districts) {
        for (let layer = 0; layer < 4; layer++)
          patch(16, world.districts.pixels, { ...area, z: area.z + layer * N }, N, gl.RGBA_INTEGER)
      }
      changed = true
      patch(3, world.climate, area, N, gl.RGBA)
      patch(5, world.shade, area, shadeSize, gl.RED, 4)
      shadowMips(world.shade, area)
    },
    surface(world: World, area: Region) {
      // Split the lighting apron only at a wrapped texture boundary.
      for (let j = 0; j < area.height;) {
        const z = (area.z + j) & (N - 1)
        const height = Math.min(N - z, area.height - j)
        for (let i = 0; i < area.width;) {
          const x = (area.x + i) & (N - 1)
          const width = Math.min(N - x, area.width - i)
          patch(0, world.pixels, { x, z, width, height }, N, gl.RGBA)
          i += width
        }
        j += height
      }
    },
    updateLayer(index: number, world: World, area: Region) {
      const layer = layers[index - 1]
      if (!layer?.data) return
      const factor = layer.cells ? 2 : 1
      const pixels = layer.data(world, area, layerPixels)
      patch(6, pixels, area, N * factor, gl.RED, factor)
      if (!layer.categories) gl.generateMipmap(gl.TEXTURE_2D)
    },
    resize(width: number, height: number) {
      if (width === w && height === h) return
      w = width
      h = height
      gl.activeTexture(gl.TEXTURE9)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.activeTexture(gl.TEXTURE10)
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.DEPTH_COMPONENT24,
        w,
        h,
        0,
        gl.DEPTH_COMPONENT,
        gl.UNSIGNED_INT,
        null,
      )
      if (rw !== Math.ceil(w / 3) || rh !== Math.ceil(h / 3)) {
        rw = Math.ceil(w / 3)
        rh = Math.ceil(h / 3)
        gl.activeTexture(gl.TEXTURE2)
        gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, rw, rh, 3, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
        gl.bindRenderbuffer(gl.RENDERBUFFER, depth)
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, rw, rh)
      }
    },
    draw(
      f: Flight,
      mode: CameraMode,
      time: number,
      skyState: Sky,
      world: World,
      impactTime: number,
      economy = false,
    ) {
      const aspect = gl.drawingBufferWidth / gl.drawingBufferHeight
      const speed = Math.min(1, f.speed / f.profile.top)
      const jet = jetId[f.kind]
      mat4.fromRotationTranslation(model, f.orientation, [f.x, f.y, f.z])
      const crash = f.impact
      const splash = crash?.effect === 'splash'
      if (!jet && !crash) bladeAngle = spinPropeller(bladeAngle, f.power, Math.max(0, time - lastTime))
      lastTime = time
      if (crash) mode = 'chase'
      // A seated pilot should see the same instruments at idle and full speed.
      const lens = mode === 'pilot' ? (jet ? 1.15 : 1.04) : 0.94 + speed * (jet ? 0.32 : 0.12)
      const fov = Math.max(lens, 2 * Math.atan(0.65 / aspect))
      camera.update(f, mode, time, world, impactTime)
      mat4.perspective(
        projection,
        mode === 'cinematic'
          ? 2 * Math.atan(Math.tan(camera.flybyFov / 2) / Math.min(1, aspect))
          : fov,
        aspect,
        1.1,
        240000,
      )
      const { originX, originZ } = f
      const x = eye[0] + originX, z = eye[2] + originZ
      const sites = prepareFields(world, x, z, originX, originZ)
      if (!world.atlas) throw Error('Missing planet frame')
      const { frame } = world.atlas
      const planetFrame = transport(frame, direction(frame, x, z))
      const [east, north, up] = localSun(planetFrame, skyState.sun)
      const sun = [east, up, -north]
      // Roughly 10 m/s at the equator. Tilt the rotation axis so the
      // weather keeps moving across both geographic poles.
      quat.setAxisAngle(rotation, [0, .96, .28], -skyState.days * 2.7)
      mat3.fromQuat(wind, rotation)
      // The visible sea horizon is tangent to the sphere. Allow the peaks
      // beyond that arc to rise into view before fading them into haze.
      const dip = Math.acos(radiusM / (radiusM + Math.max(0, eye[1])))
      const reach = Math.min(205000, 43000 + radiusM * dip)
      function use(program: typeof sky) {
        gl.useProgram(program.p)
        gl.uniformMatrix4fv(program.vp, false, vp)
        gl.uniform3fv(program.eye, eye)
        gl.uniform2f(program.origin, originX, originZ)
        gl.uniform1f(program.time, time)
        if (program.sun) gl.uniform3fv(program.sun, sun)
        if (program.wind) gl.uniformMatrix3fv(program.wind, false, wind)
        if (program.spin) gl.uniform2fv(program.spin, skyState.spin)
        gl.uniform1i(program.grain, 1)
        gl.uniform1i(program.distant, 7)
        if (program.planetFrame) {
          gl.uniformMatrix3fv(program.planetFrame, false, planetFrame)
          gl.uniform1i(program.planetTerrain, 13)
          gl.uniform1i(program.planetGrain, 9)
        }
        gl.uniform2f(program.horizon, Math.sin(dip), program === mirrorLand ? 24576 : reach)
        gl.uniform1i(program.farWater, 12)
        if (program.chartFrame) gl.uniformMatrix3fv(program.chartFrame, false, frame)
        gl.uniform1i(program.flow, 8)
        gl.uniform1i(program.climate, 3)
        gl.uniform1i(program.geography, 11)
        gl.uniform1i(program.hydrology, 14)
        gl.uniform1ui(program.seed, world.seed)
        gl.uniform1i(program.stone, 4)
        gl.uniform1i(program.shadows, 5)
        if (program.fields) gl.uniform4fv(program.fields, fields)
        gl.uniform1f(program.power, f.power)
        gl.uniform1f(program.jet, jet)
        const center = crash ?? f
        gl.uniform4f(program.aircraftPos, center.x, center.y, center.z, f.heading)
      }
      const distance = clearance(world)
      // Above three metres of travel per frame, concentrate fine triangles
      // closer to the jet. The outer mountain rings keep their full density.
      const fast = f.speed >= 180
      const treeRange = economy ? 0.4 : fast ? 0.5 : 1
      // Skip sub-metre rings that would pass under the jet in one frame.
      // Ease back into them near the ground or when slowing for landing.
      const motion = Math.min(360, 1.5 * f.agl, (f.speed - 110) * 0.85)
      // Allow for a lower sun at the far edge of the visible towns.
      const night = up < 0.12 && !!world.districts
      const land = ground[Number(night)]
      const mirrorLevel = sample(world.water, eye[0], eye[2])
      function landscape(mirror: boolean) {
        gl.clear(gl.DEPTH_BUFFER_BIT | (mirror ? gl.COLOR_BUFFER_BIT : 0))
        mat4.multiply(vp, projection, view)
        if (mirror) {
          mat4.translate(vp, vp, [0, 2 * mirrorLevel, 0])
          mat4.scale(vp, vp, [1, -1, 1])
        }
        const surface = mirror ? mirrorLand : land
        use(surface)
        if (!mirror) {
          gl.uniform1f(land.elapsed, crash ? impactTime : -1)
          gl.uniform1i(land.splash, Number(splash))
          gl.uniform2f(land.viewport, w, h)
          gl.uniform1i(land.reflection, 2)
          gl.uniform1f(land.mirrorLevel, mirrorLevel)
        }
        const altitude = mirror
          ? Math.max(360, 3 * (eye[1] - mirrorLevel))
          : Math.max(distance * 0.55, motion)
        gl.uniform1f(surface.altitude, altitude)
        // Reuse the reflection grid only at the lowest moving quality.
        const coarse = mirror || economy
        const innerRadius = fast && !coarse ? 96 : 144
        gl.uniform2f(surface.gridScale, coarse ? mirrorFactor : 1, 144 / innerRadius)
        const draw = coarse ? drawCoarse : drawLand
        if (!mirror) gl.enable(gl.CULL_FACE)
        draw(altitude, eye, vp, innerRadius, mirror ? 24576 : reach)
        if (!mirror) gl.disable(gl.CULL_FACE)
      }
      function drawSky(mirror: boolean) {
        gl.bindVertexArray(null)
        // Invert the rotation only so the sky stays infinitely far away.
        mat4.copy(inverse, view)
        inverse[12] = inverse[13] = inverse[14] = 0
        mat4.multiply(inverse, projection, inverse)
        if (mirror) mat4.scale(inverse, inverse, [1, -1, 1])
        mat4.invert(inverse, inverse)
        use(sky)
        gl.uniform1i(mirrorSky, Number(mirror))
        gl.uniformMatrix4fv(sky.inverse, false, inverse)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, cloudTarget)
      gl.viewport(0, 0, rw, rh)
      drawSky(false)
      mat4.copy(forwardSky, inverse)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, scenery)
      gl.blitFramebuffer(0, 0, rw, rh, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.LINEAR)
      gl.viewport(0, 0, w, h)
      gl.disable(gl.DEPTH_TEST)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE)
      use(lights)
      gl.uniformMatrix4fv(lights.inverse, false, inverse)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.disable(gl.BLEND)
      gl.enable(gl.DEPTH_TEST)
      gl.viewport(0, 0, rw, rh)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, cloudTarget)
      drawSky(true)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, landTarget)
      landscape(true)
      // The reduced reflection target only needs tree silhouettes.
      if (eye[1] - mirrorLevel < 360 * treeRange) {
        use(fir)
        drawTrees(world, distance, true, treeRange)
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, scenery)
      gl.viewport(0, 0, w, h)
      landscape(false)
      drawAirports(sites, originX, originZ, vp, eye, sun)
      if (world.districts) {
        use(blocks)
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
        towns.draw(world.districts, x, z)
        gl.disable(gl.BLEND)
      }
      use(traffic)
      drawTraffic(world.atlas, time, x, z, originX, originZ)
      use(houses)
      drawDistricts(world, x, z)
      use(vehicles)
      towns.moving.length = 0
      drawFreight(world, time, x, z, night ? towns.moving : undefined)
      if (eye[1] < silhouetteRange + 3200) {
        use(fir)
        drawTrees(world, distance, false, treeRange)
      }
      // The ground can be far below while the camera skims a cliff.
      if (distance < 345) {
        use(rocks)
        gl.bindVertexArray(rockMesh)
        gl.drawElementsInstanced(gl.TRIANGLES, faces.length, gl.UNSIGNED_BYTE, 0, 128 * 128)
      }
      if (f.agl < 64) {
        use(cover)
        gl.bindVertexArray(grassMesh)
        gl.drawElementsInstanced(gl.TRIANGLES, blades.length, gl.UNSIGNED_BYTE, 0, 128 * 128 * 2)
      }
      if (night) {
        use(lamps)
        gl.uniform2f(lamps.viewport, w, h)
        towns.lights(() => use(glow))
      }
      const width = gl.drawingBufferWidth,
        height = gl.drawingBufferHeight
      // March only as far as the visible landscape, before drawing the
      // nearby airframe or clearing depth for the pilot's interior.
      gl.bindVertexArray(null)
      gl.disable(gl.DEPTH_TEST)
      gl.bindFramebuffer(gl.FRAMEBUFFER, bankTarget)
      gl.viewport(0, 0, rw, rh)
      use(bank)
      gl.uniform2f(bank.viewport, rw, rh)
      gl.uniformMatrix4fv(bank.inverse, false, forwardSky)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindFramebuffer(gl.FRAMEBUFFER, air)
      gl.viewport(0, 0, w, h)
      gl.useProgram(scatter.p)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindFramebuffer(gl.FRAMEBUFFER, scenery)
      gl.enable(gl.DEPTH_TEST)
      if (eye[1] < 3800) {
        use(rain)
        const speed = mode === 'cinematic' ? 0 : f.speed
        gl.uniform3f(velocity, f.track[0] * speed, f.track[1] * speed, f.track[2] * speed)
        gl.uniform2f(rain.viewport, w, h)
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
        gl.depthMask(false)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 8192)
        gl.depthMask(true)
      }
      gl.disable(gl.BLEND)
      function effects() {
        if (jet && !crash) {
          gl.enable(gl.BLEND)
          gl.depthMask(false)
          if (f.kind !== 'spirit') {
            use(exhaust)
            gl.uniformMatrix4fv(exhaust.model, false, model)
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 14, 2)
          }
          if (trails.count > 1) {
            use(vapor)
            gl.uniform4fv(trailPoints, trails.points, 0, trails.count * 12)
            gl.uniform1i(lastPoint, trails.count - 1)
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, trails.count * 2, 2)
          }
          gl.depthMask(true)
          gl.disable(gl.BLEND)
        }
      }
      function background() {
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
        gl.viewport(0, 0, width, height)
        gl.useProgram(screen.p)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
      if (crash) {
        use(blast)
        gl.uniform1f(blast.elapsed, impactTime)
        gl.uniform1i(blast.splash, Number(splash))
        gl.uniform2f(blast.projectionScale, projection[0], projection[5])
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
        gl.depthMask(false)
        // Fire and sparks, then either spray and droplets or solid debris.
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 224 + (splash ? 128 + 512 : 32))
        gl.depthMask(true)
        gl.disable(gl.BLEND)
      }
      const aircraft = planes[f.kind]
      if (mode === 'pilot') {
        // A separate depth range keeps the nearby cabin and the distant terrain precise.
        gl.clear(gl.DEPTH_BUFFER_BIT)
        mat4.copy(mvp, view)
        mvp[12] = mvp[13] = mvp[14] = 0
        mat4.perspective(projection, fov, aspect, 0.05, 40)
        mat4.multiply(mvp, projection, mvp)
        use(plane)
        gl.uniformMatrix4fv(plane.vp, false, mvp)
        gl.uniform3f(plane.eye, 0, 0, 0)
        // Cull the back of the aircraft skin so we see out through the windows.
        gl.enable(gl.CULL_FACE)
        mat4.fromQuat(model, f.orientation)
        mat4.translate(model, model, aircraft.fromSeat)
        aircraft.draw(f, true)
        gl.disable(gl.CULL_FACE)
        // The interior replaces the exterior cabin, even where their surfaces overlap.
        gl.clear(gl.DEPTH_BUFFER_BIT)
        model[12] = model[13] = model[14] = 0
        gl.uniformMatrix4fv(plane.model, false, model)
        gl.uniform1f(plane.jet, -1)
        gl.uniform4f(gauges, speed, f.y / 1000, f.climb, f.trueHeading)
        aircraft.drawCockpit()
      }
      if (crash || mode === 'pilot') {
        background()
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
        return
      }
      const rect = aircraftBounds(aircraft.corners)
      beginAircraft(rect)
      use(plane)
      aircraft.draw(f)

      effects()
      resolveAircraft(0, 0, rect.dx, rect.dy)
      if (f.kind === 'spirit' && f.power > 0.01) {
        // Keep the original depth test so the wing hides the far wake.
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, detail)
        use(exhaust)
        gl.uniformMatrix4fv(exhaust.model, false, model)
        gl.uniform2f(exhaust.viewport, rect.dx, rect.dy)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 14, 2)
        // Only pixels inside the projected wake changed since the first resolve.
        const area = aircraftBounds(wake)
        resolveAircraft(area.x0 - rect.x0, area.y0 - rect.y0, area.x1 - rect.x0, area.y1 - rect.y0)
      }
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT])
      // Trails can extend beyond the airframe.
      gl.bindFramebuffer(gl.FRAMEBUFFER, scenery)
      gl.viewport(0, 0, w, h)
      effects()
      background()
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, resolved)
      gl.blitFramebuffer(
        0,
        0,
        rect.dx,
        rect.dy,
        rect.x0,
        rect.y0,
        rect.x1,
        rect.y1,
        gl.COLOR_BUFFER_BIT,
        gl.NEAREST,
      )
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    },
  }
}
