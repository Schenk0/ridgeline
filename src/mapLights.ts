import { direction, frameAt } from './chart.ts'
import { planetFields } from './planetTerrain.ts'
import { random, smooth, tau } from './noise.ts'
import type { Planet, Vector } from './geology.ts'
import { civilisation, generations, townRadius } from './civilisation.ts'

// Seed lights in town coordinates so they rotate with the streets. Test
// against the interpolated shoreline, including cells split by an inlet.
export function cityLights(planet: Planet) {
  const { grid, height } = planet
  const { locate, bed, depth, water } = planetFields(planet)
  const rand = random(planet.seed)
  return civilisation(planet).towns.map(({ cell, history, peak }) => {
    const frame = frameAt([grid.x[cell], grid.y[cell], grid.z[cell]])
    const points = []
    for (let i = 0; i < 1 + Math.sqrt(peak) / 18; i++) {
      const threshold = (18 * i) ** 2
      const r = townRadius(threshold) * (.8 + .7 * rand()), a = tau * rand()
      const unit = direction(frame, r * Math.cos(a), r * Math.sin(a))
      locate(...unit)
      if (bed(height, water) > 0 && bed(depth, water) <= 0)
        points.push({ unit, threshold, intensity: .45 + .55 * rand() })
    }
    return { history, points }
  })
}

function lights(planet: Planet) {
  const lamp = document.createElement('canvas')
  lamp.width = lamp.height = 32
  const brush = lamp.getContext('2d')!
  const glow = brush.createRadialGradient(16, 16, 0, 16, 16, 16)
  glow.addColorStop(0, '#fff8d5')
  glow.addColorStop(.24, '#ffd579')
  glow.addColorStop(.48, '#ff982b48')
  glow.addColorStop(1, '#ff701000')
  brush.fillStyle = glow
  brush.fillRect(0, 0, 32, 32)
  return { lamp, clusters: cityLights(planet) }
}

const cache = new WeakMap<Planet, ReturnType<typeof lights>>()

export function drawLights(ctx: CanvasRenderingContext2D, planet: Planet, frame: number[], scale: number,
  width: number, height: number, sun: Vector, r: number, generation = generations) {
  let atlas = cache.get(planet)
  if (!atlas) {
    atlas = lights(planet)
    cache.set(planet, atlas)
  }
  const { lamp, clusters } = atlas
  for (const { history, points } of clusters) {
    const population = history[generation]
    if (!population) continue
    const strength = Math.min(1, .14 + Math.sqrt(population) / 260)
    for (const { unit, threshold, intensity } of points) {
      if (population <= threshold) break
      const dot = (i: number) => frame[i] * unit[0] + frame[i+1] * unit[1] + frame[i+2] * unit[2]
      const z = dot(6)
      if (z <= 0) continue
      const x = dot(0), y = dot(3)
      if (Math.abs(x * scale) > width / 2 + r || Math.abs(y * scale) > height / 2 + r) continue
      const night = smooth(.12, -.18, x * sun[0] + y * sun[1] + z * sun[2])
      if (!night) continue
      ctx.globalAlpha = Math.min(1, z * 5) * intensity * night * strength
      ctx.drawImage(lamp, width / 2 + scale * x - r, height / 2 - scale * y - r, 2 * r, 2 * r)
    }
  }
  ctx.globalAlpha = 1
}
