import { lots, type Block } from './cityPlan.ts'
import { onStreet, streetLamps, stride } from './districts.ts'
import { cityGlow } from './skyglow.ts'
import type { World } from './terrain.ts'

type Districts = NonNullable<World['districts']>
type Batch = 'blocks' | 'lamps' | 'glow'
type Region<T> = { x: number; z: number } & Record<Batch, T>
const charts = new WeakMap<Districts, Region<Float32Array>[]>()

export function appendBlock(blocks: number[], b: Block, population: number, nearby: Districts['nearby']) {
  const streets = b.zone === 'High-rise' ? nearby(b.x, b.z, 160) : undefined
  let area = 0,
    xSum = 0,
    zSum = 0,
    height = 0,
    largest = 0,
    paint = 0,
    cos = 0,
    sin = 0
  lots(b, population, (x, z, a, d, c, s, h, style) => {
    if (streets) {
      if (!onStreet(streets, x, z, a, d, c, s)) blocks.push(x, z, a, d, c, s, h, style)
      return
    }
    // One footprint with the same roof area and enclosed volume.
    const weight = a * d
    area += weight
    xSum += x * weight
    zSum += z * weight
    height += h * weight
    if (weight > largest) {
      largest = weight
      paint = style
      cos = c
      sin = s
    }
  })
  if (area) {
    const half = Math.sqrt(area)
    blocks.push(xSum / area, zSum / area, half, half, cos, sin, height / area, paint)
  }
}

// Use the same planned streets and industrial sites beyond the detailed pages.
// A distant residential block occupies only a few pixels. Keep the individual
// footprints and heights where a tower can still break the skyline.
export function* prepareSettlements(city: Districts) {
  const regions = new Map<number, Region<number[]>>()
  function region(x: number, z: number) {
    const i = Math.round(x / 4000),
      j = Math.round(z / 4000)
    const key = i * 65536 + j
    let r = regions.get(key)
    if (!r) {
      r = { x: i * 4000, z: j * 4000, blocks: [], lamps: [], glow: [] }
      regions.set(key, r)
    }
    return r
  }
  let work = 0
  for (const site of city.places) {
    const { town } = site
    const plan = city.plans.get(town.cell)
    if (!plan) continue
    const glow = cityGlow(site)
    for (const b of plan.blocks) {
      if (++work >= 64) {
        yield
        work = 0
      }
      if (b.zone === 'Park') continue
      const { blocks } = region(b.x, b.z)
      const start = blocks.length
      appendBlock(blocks, b, town.population, city.nearby)
      if (blocks.length > start) glow.add(b)
    }
    glow.emit((x, z, level, strength) => region(x, z).glow.push(x, z, level, strength))
  }
  for (const site of city.works) {
    if (++work >= 64) {
      yield
      work = 0
    }
    const { blocks, lamps } = region(site.x, site.z)
    const a = site.lots
    for (let i = 0; i < a.length; i += stride) {
      const style = a[i + 7]
      if (style >= 6 && style < 7) continue
      blocks.push(...a.slice(i, i + stride))
      if (style === 7 || (style >= 3 && style < 4)) lamps.push(a[i], a[i + 1], a[i + 6] + 1, 2)
    }
  }
  for (const l of city.lines) {
    if (++work >= 1024) {
      yield
      work = 0
    }
    if (l.track || l.street === 'walk') continue
    const { blocks, lamps } = region(l.x, l.z)
    const length = Math.hypot(l.dx, l.dz)
    const c = l.dx / length,
      s = l.dz / length
    if (l.suspension) {
      blocks.push(l.x + l.dx / 2, l.z + l.dz / 2, length / 2, l.rail ? 4 : 5.5, c, s,
        l.y + l.dy / 2, -3 + l.dy / length)
      continue
    }
    if (!l.street) blocks.push(l.x + l.dx / 2, l.z + l.dz / 2, length / 2, l.rail ? 3 : 5, c, s, 0, -1)
    streetLamps(l, length, (x, z, h, kind) => lamps.push(x, z, h, kind))
  }
  const data: Region<Float32Array>[] = []
  for (const { x, z, blocks, lamps, glow } of regions.values()) {
    if (++work >= 32) {
      yield
      work = 0
    }
    data.push({
      x, z,
      blocks: Float32Array.from(blocks),
      lamps: Float32Array.from(lamps),
      glow: Float32Array.from(glow),
    })
  }
  charts.set(city, data)
  return data
}

// New games load synchronously. In flight nextChart prepares the same
// batches incrementally before switching the renderer to the new chart.
function settlementView(city: Districts, east: number, south: number) {
  let data = charts.get(city)
  if (!data) {
    const job = prepareSettlements(city)
    let step = job.next()
    while (!step.done) step = job.next()
    data = step.value
  }
  // Includes the region diagonal, site extent and 2.5 km of travel.
  const visible = data.filter((r) => (r.x - east) ** 2 + (r.z - south) ** 2 < 34000 ** 2)
  function join(key: Batch) {
    const out = new Float32Array(visible.reduce((n, r) => n + r[key].length, 0))
    let start = 0
    for (const r of visible) {
      out.set(r[key], start)
      start += r[key].length
    }
    return out
  }
  return { blocks: join('blocks'), lamps: join('lamps'), glow: join('glow') }
}

export function settlements(gl: WebGL2RenderingContext) {
  const faces = new Uint8Array([
    0, 1, 4, 1, 5, 4, 1, 3, 5, 3, 7, 5, 3, 2, 7, 2, 6, 7, 2, 0, 6, 0, 4, 6, 4, 5, 6, 5, 7, 6,
  ])
  function batch(kind: Batch) {
    const vao = gl.createVertexArray()
    const buffer = gl.createBuffer()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    const width = kind === 'blocks' ? stride : 4
    for (let i = 0; i < width / 4; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, width * 4, i * 16)
      if (kind !== 'lamps') gl.vertexAttribDivisor(i, 1)
    }
    if (kind === 'blocks') {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, faces, gl.STATIC_DRAW)
    }
    gl.bindVertexArray(null)
    let count = 0
    return {
      upload(data: Float32Array) {
        count = data.length / width
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
      },
      draw() {
        gl.bindVertexArray(vao)
        if (kind === 'blocks') gl.drawElementsInstanced(gl.TRIANGLES, faces.length, gl.UNSIGNED_BYTE, 0, count)
        else if (kind === 'glow') gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count)
        else gl.drawArrays(gl.POINTS, 0, count)
      },
    }
  }
  const fixed = batch('lamps'),
    traffic = batch('lamps'),
    glow = batch('glow'),
    buildings = batch('blocks')
  let previous: Districts | undefined,
    east = 0,
    south = 0
  const moving: number[] = []
  return {
    moving,
    draw(city: Districts, x: number, z: number) {
      if (previous !== city || (x - east) ** 2 + (z - south) ** 2 > 2500 ** 2) {
        const data = settlementView(city, x, z)
        buildings.upload(data.blocks)
        fixed.upload(data.lamps)
        glow.upload(data.glow)
        previous = city
        east = x
        south = z
      }
      buildings.draw()
    },
    lights(useGlow: () => void) {
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE)
      gl.depthMask(false)
      fixed.draw()
      traffic.upload(Float32Array.from(moving))
      traffic.draw()
      useGlow()
      glow.draw()
      gl.depthMask(true)
      gl.disable(gl.BLEND)
    },
  }
}
