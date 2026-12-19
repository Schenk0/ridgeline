import { roofProfile, stride } from './buildings.ts'
import type { Block, Plot } from './cityPlan.ts'
import {
  bench, cab, counter, crossing, fountain, garden, hedge, landscape, loading, parasol,
  parking, path, patio, planter, play, shed, stall, trailer, vegetables, type Home,
} from './neighbourhood.ts'

const furniture: Record<number, string> = {
  [hedge]: '#406a3c', [shed]: '#9c673e', [bench]: '#805a40', [planter]: '#678551',
  [stall]: '#dc5741', [fountain]: '#69c5ca', [parasol]: '#ffc353', [counter]: '#f4e3bf',
  [trailer]: '#c7ced3', [cab]: '#bf553c',
}

// Batch the plan by ink colour so a pan can replay a whole block without
// fitting its gardens again or issuing a draw call per tree.
export function blockDetails(block: Block, lots: number[], clear: (plot: Plot) => boolean) {
  const homes: Home[] = []
  for (let i = 0; i < lots.length; i += stride)
    homes.push({
      x: lots[i], z: lots[i + 1], a: lots[i + 2], d: lots[i + 3],
      c: lots[i + 4], s: lots[i + 5], style: lots[i + 7],
    })
  const paths = new Map<string, Path2D>()
  function ink(colour: string) {
    let shape = paths.get(colour)
    if (!shape) {
      shape = new Path2D()
      paths.set(colour, shape)
    }
    return shape
  }
  const crossings = new Path2D(), shade = new Path2D(), leaves = new Path2D(), highlights = new Path2D()
  landscape(block, homes, clear, ([p, q, , r], material) => {
    if (material < path || material === loading) return
    const w = Math.hypot(q.x - p.x, q.z - p.z), d = Math.hypot(r.x - p.x, r.z - p.z)
    const c = (q.x - p.x) / w, s = (q.z - p.z) / w
    const axes = new DOMMatrix([c, s, -s, c, p.x, p.z])
    function rect(shape: Path2D, u: number, v: number, a: number, b: number) {
      const area = new Path2D()
      area.rect(u, v, a, b)
      shape.addPath(area, axes)
    }
    if (material === crossing) {
      for (let v = .45; v < d - .5; v += 1.1) rect(crossings, 0, v, w, .55)
      return
    }
    const colour = material === path ? '#ded1b5' : material === play ? '#b96749'
      : material === parking ? '#586068' : material === vegetables ? '#987858' : '#80a45b'
    rect(ink(colour), 0, 0, w, d)
    if (material === patio) rect(ink('#cdb698'), 0, 0, w, d * .45)
    if (material === garden) rect(ink('#d6c498'), w / 2 - .7, 0, 1.4, d)
    if (material === vegetables)
      for (let v = 1; v < d; v += 2) rect(ink('#689143'), .5, v, w - 1, .9)
    if (material === parking)
      for (let u = 0; u <= w; u += 5) rect(ink('#f2e5bf'), u, 0, .3, d)
    if (material === play) {
      const lines = new Path2D()
      lines.rect(1, 1, w - 2, d - 2)
      lines.rect(w - 1.35, 1.35, 2.7 - w, d - 2.7)
      lines.moveTo(w / 2 + 3, d / 2)
      lines.arc(w / 2, d / 2, 3, 0, Math.PI * 2)
      lines.arc(w / 2, d / 2, 2.65, 0, Math.PI * 2, true)
      ink('#fce0ac').addPath(lines, axes)
    }
  }, ({ x, z, a, d, c, s }, _, style) => {
    const shape = new Path2D()
    shape.rect(-a, -d, a * 2, d * 2)
    ink(furniture[Math.floor(style)]).addPath(shape, new DOMMatrix([c, s, -s, c, x, z]))
  }, ({ x, z }, key) => {
    const radius = 2.3 + ((key >> 4) & 3) * .36 + (block.zone === 'Park' ? 1.4 : 0)
    function circle(shape: Path2D, dx: number, dz: number, r: number) {
      shape.moveTo(x + dx + r, z + dz)
      shape.arc(x + dx, z + dz, r, 0, Math.PI * 2)
    }
    circle(shade, 1.1, 1.4, radius + .35)
    circle(leaves, 0, 0, radius)
    circle(highlights, -.55, -.68, radius * .7)
  })
  paths.set('#16291755', shade)
  paths.set('#316443', leaves)
  paths.set('#568543', highlights)
  return { paths, crossings }
}

export function roof(ctx: CanvasRenderingContext2D, a: number, d: number, h: number, style: number, px: number) {
  const [u, v, dx] = roofProfile(a, d, h, style)
  if (style < 1.68) {
    ctx.fillStyle = '#28324450'
    ctx.beginPath()
    ctx.moveTo(-u, -v)
    ctx.lineTo(u, v)
    ctx.lineTo(a, d)
    ctx.lineTo(v ? a : -a, v ? -d : d)
    ctx.closePath()
    ctx.fill()
    ctx.fillStyle = '#ffffff3d'
    ctx.beginPath()
    ctx.moveTo(-u, -v)
    ctx.lineTo(u, v)
    ctx.lineTo(v ? -a : a, v ? d : -d)
    ctx.lineTo(-a, -d)
    ctx.fill()
    if (px > 1 && Math.floor(style * 65536) & 1) {
      ctx.fillStyle = '#604337'
      ctx.fillRect(u * .58 - .56, v * .58 - .64, 1.12, 1.28)
    }
  } else if (u && v) {
    ctx.fillStyle = '#2432455e'
    ctx.fillRect(dx - u + .9, 1.2 - v, 2 * u, 2 * v)
    ctx.fillStyle = '#ffffff52'
    ctx.fillRect(dx - u, -v, 2 * u, 2 * v)
  }
  ctx.strokeStyle = '#28333d99'
  ctx.lineWidth = Math.max(.32, .85 / px)
  ctx.strokeRect(-a, -d, 2 * a, 2 * d)
}
