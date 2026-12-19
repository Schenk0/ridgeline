import { hash } from './noise.ts'
import type { Point } from './roads.ts'

// Pair triangles before subdivision. Each face contributes one block per
// corner, so unpaired triangles introduce three-way junctions naturally.
export function* cityMesh(radius: number, phase: number) {
  const step = 226
  const rows = Math.ceil(radius / (step * Math.sqrt(0.75))) + 2
  const vertices: Point[] = []
  function vertex(x: number, z: number) {
    return vertices.push({ x, z }) - 1
  }
  const triangles: number[][] = []
  const width = rows * 2 + 1
  for (let j = -rows; j <= rows; j++)
    for (let i = -rows; i <= rows; i++) {
      const d = vertex((i + (j & 1) / 2) * step, j * step * Math.sqrt(0.75))
      if (j === -rows || i === -rows) continue
      const a = d - width - 1,
        b = a + 1,
        c = d - 1
      if (j & 1) triangles.push([a, b, c], [b, d, c])
      else triangles.push([a, b, d], [a, d, c])
    }
  const count = vertices.length
  const edge = (a: number, b: number) => Math.min(a, b) * count + Math.max(a, b)
  const owners = new Map<number, number>()
  const pairs: { first: number; second: number; side: number }[] = []
  triangles.forEach((face, first) => {
    for (let side = 0; side < 3; side++) {
      const key = edge(face[side], face[(side + 1) % 3])
      const second = owners.get(key)
      if (second === undefined) owners.set(key, first)
      else pairs.push({ first, second, side })
    }
  })
  for (let i = pairs.length - 1; i >= 0; i--) {
    const j = hash(i, 84, phase) % (i + 1)
    const { first, second, side } = pairs[j]
    pairs[j] = pairs[i]
    const face = triangles[first],
      other = triangles[second]
    if (face.length !== 3 || other.length !== 3) continue
    face.splice(
      side + 1,
      0,
      other.find((v) => !face.includes(v))!,
    )
    other.length = 0
  }
  const midpoints = new Map<number, number>()
  const blocks: number[][] = []
  for (const face of triangles) {
    if (!face.length) continue
    const centre = vertex(
      face.reduce((sum, k) => sum + vertices[k].x, 0) / face.length,
      face.reduce((sum, k) => sum + vertices[k].z, 0) / face.length,
    )
    const mids = face.map((a, i) => {
      const b = face[(i + 1) % face.length],
        key = edge(a, b)
      const saved = midpoints.get(key)
      if (saved !== undefined) return saved
      const id = vertex((vertices[a].x + vertices[b].x) / 2, (vertices[a].z + vertices[b].z) / 2)
      midpoints.set(key, id)
      return id
    })
    face.forEach((v, i) => blocks.push([v, mids[i], centre, mids[(i + face.length - 1) % face.length]]))
  }

  // Fit a rotated square to each block, averaging suggestions at shared
  // corners. A weak spring to the survey prevents the outer rim shrinking.
  const x = new Float64Array(vertices.length),
    z = new Float64Array(vertices.length)
  const weight = new Float64Array(vertices.length).fill(0.15)
  const original = vertices.map((p) => ({ ...p }))
  for (const face of blocks) for (const i of face) weight[i]++
  for (let pass = 0; pass < 12; pass++) {
    yield
    x.fill(0)
    z.fill(0)
    for (const face of blocks) {
      const a = vertices[face[0]],
        b = vertices[face[1]],
        c = vertices[face[2]],
        d = vertices[face[3]]
      const u = (a.x + b.x + c.x + d.x) / 4,
        v = (a.z + b.z + c.z + d.z) / 4
      let dx = (a.x - c.x + b.z - d.z) / 4,
        dz = (a.z - c.z - b.x + d.x) / 4
      for (const i of face) {
        x[i] += u + dx
        z[i] += v + dz
        const turn = -dz
        dz = dx
        dx = turn
      }
    }
    for (let i = 0; i < vertices.length; i++) {
      vertices[i].x = (x[i] + 0.15 * original[i].x) / weight[i]
      vertices[i].z = (z[i] + 0.15 * original[i].z) / weight[i]
    }
  }
  return { vertices, blocks }
}
