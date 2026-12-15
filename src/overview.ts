import { sector, sectorSize } from './airports.ts'
import { direction } from './chart.ts'
import { iceCover } from './ice.ts'
import type { MapCamera } from './map.ts'
import { clamp, mix, smooth } from './noise.ts'
import { survey, type World } from './terrain.ts'

const pixels = 32
// Sample absolute positions, independent of the wrapping flight textures.
// Keep a one-sample apron for the same northwest light on both sides of a tile.
function relief(w: World, x: number, z: number, step: number) {
  const tile = document.createElement('canvas')
  tile.width = tile.height = pixels
  const ctx = tile.getContext('2d')!
  const image = ctx.createImageData(pixels, pixels)
  const stride = pixels + 2
  const samples = []
  for (let j = -1; j <= pixels; j++)
    for (let i = -1; i <= pixels; i++)
      samples.push(survey(w, x + (i + 0.5) * step, z + (j + 0.5) * step))

  for (let j = 0; j < pixels; j++) {
    for (let i = 0; i < pixels; i++) {
      const k = (j + 1) * stride + i + 1
      const { h, water, temp, wet, dry, riverBank } = samples[k]
      const p = 4 * (j * pixels + i)
      const rgb = image.data
      rgb[p + 3] = 255
      const dx = (samples[k + 1].h - samples[k - 1].h) / (2 * step)
      const dz = (samples[k + stride].h - samples[k - stride].h) / (2 * step)
      const sun = (0.65 + 0.8 * dx + 0.7 * dz) / Math.sqrt(1 + dx * dx + dz * dz)
      const light = clamp(0.52 + 0.72 * sun, 0.4, 1.24)
      const green = smooth(0.26, 0.74, wet) * smooth(0.14, 0.34, temp)
      const ridge = smooth(360, 1350, h)
      const snow = Math.max(1 - smooth(0.04, 0.13, temp), smooth(1250, 1810, h - 610 * temp))
      const tint = (low: number, forest: number, sand: number, rock: number, ice: number) =>
        light * mix(mix(mix(mix(low, forest, green), sand, dry), rock, ridge), ice, snow)
      rgb[p] = tint(143, 49, 214, 174, 232)
      rgb[p + 1] = tint(161, 106, 175, 158, 241)
      rgb[p + 2] = tint(103, 83, 113, 127, 245)
      // Narrow tributaries can pass between adjacent sample centres.
      // Filter the signed bank distance over a pixel to keep them connected.
      const depth = water - h
      const channel = water > 0 ? 1 - smooth(0, step * 0.86, riverBank) : 0
      const edge = Math.max(1, step * 0.04)
      const coverage = Math.max(channel, smooth(-edge, edge, depth))
      const shallow = 1 - smooth(0, 40, depth)
      const deep = smooth(32, 190, depth)
      const ice = coverage && w.atlas && iceCover(
        ...direction(w.atlas.frame, x + (i + 0.5) * step, z + (j + 0.5) * step), water, w.seed,
      ) >= 0.5
      rgb[p] = mix(rgb[p], ice ? 158 : 13 + 42 * shallow - 4 * deep, coverage)
      rgb[p + 1] = mix(rgb[p + 1], ice ? 211 : 77 + 90 * shallow - 32 * deep, coverage)
      rgb[p + 2] = mix(rgb[p + 2], ice ? 235 : 115 + 71 * shallow - 34 * deep, coverage)
    }
  }
  ctx.putImageData(image, 0, 0)
  return tile
}

// Only the open map owns these tiles. Reproject cached tiles immediately
// on pan, then fill the gaps at coarse and fine resolution, centre first.
export class Overview {
  private tiles = new Map<string, HTMLCanvasElement>();

  *draw(view: MapCamera, w: World, canvas: HTMLCanvasElement) {
    const { x, z, width, height, metresPerPixel, span } = view
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#1b272b'
    ctx.fillRect(0, 0, width, height)
    const halfW = (width * metresPerPixel) / 2,
      halfH = (height * metresPerPixel) / 2
    const left = x - halfW,
      top = z - halfH
    const step = span > 64000 ? 160 : span > 32000 ? 96 : 48
    for (const resolution of [step * 4, step]) {
      const tasks = []
      const side = resolution * pixels
      for (let j = Math.floor(top / side); j * side < z + halfH; j++) {
        for (let i = Math.floor(left / side); i * side < x + halfW; i++) {
          const key = resolution + '/' + i + '/' + j
          const px = (n: number) => Math.round((n * side - left) / metresPerPixel)
          const py = (n: number) => Math.round((n * side - top) / metresPerPixel)
          const paint = (tile: HTMLCanvasElement) =>
            ctx.drawImage(tile, px(i), py(j), px(i + 1) - px(i), py(j + 1) - py(j))
          const old = this.tiles.get(key)
          if (old) {
            paint(old)
            this.tiles.delete(key)
            this.tiles.set(key, old)
          } else {
            const distance = Math.hypot((i + 0.5) * side - x, (j + 0.5) * side - z)
            tasks.push({ key, distance, paint, x: i * side, z: j * side })
          }
        }
      }
      tasks.sort((a, b) => a.distance - b.distance)
      for (const task of tasks) {
        const tile = relief(w, task.x, task.z, resolution)
        if (this.tiles.size >= 640) this.tiles.delete(this.tiles.keys().next().value!)
        this.tiles.set(task.key, tile)
        task.paint(tile)
        yield
      }
    }
    for (let j = sector(top); j <= sector(z + halfH); j++)
      for (let i = sector(left); i <= sector(x + halfW); i++)
        yield* w.airports.prepare(i * sectorSize, j * sectorSize)
  }
}
