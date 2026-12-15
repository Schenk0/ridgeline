import { vec3 } from 'gl-matrix'
import type { deflections } from './aerodynamics.ts'

type Surface = keyof ReturnType<typeof deflections>

export type V = [number, number, number]
type Section = [z: number, y: number, width: number, height: number]
type Paint = V | ((station: number, edge: number) => V)

const difference = (b: V, a: V): V => [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
function normal(u: V, v: V): V {
  const n: V = [0, 0, 0]
  vec3.cross(n, u, v)
  vec3.normalize(n, n)
  return n
}
function center(points: V[]): V {
  const sum: V = [0, 0, 0]
  for (const p of points) vec3.add(sum, sum, p)
  vec3.scale(sum, sum, 1 / points.length)
  return sum
}

export function circle(count: number, point: (cos: number, sin: number) => V) {
  return Array.from({ length: count }, (_, i) => {
    const angle = (2 * Math.PI * i) / count
    return point(Math.cos(angle), Math.sin(angle))
  })
}

// Both sides share the same outline, in opposite order around the ring.
export function section(z: number, side: number[][]): V[] {
  const ring = side.map(([x, y]): V => [x, y, z])
  for (let i = side.length - 1; i >= 0; i--) {
    const [x, y] = side[i]
    ring.push([-x, y, z])
  }
  return ring
}

// Closed solids in metres, nose along -Z. Moving parts have their own local hinge.
export class Airframe {
  readonly vertices: number[] = []
  readonly hinges: { surface: Surface; pivot: V; axis: V; vertices: number[] }[] = []

  hinge(surface: Surface, pivot: V, axis: V) {
    const part = new Airframe()
    this.hinges.push({ surface, pivot, axis, vertices: part.vertices })
    return part
  }

  // Stitch corresponding rings, cap both ends and keep sharp creases when
  // averaging normals. Mirroring a part reverses the winding of its rings.
  loft(rings: V[][], paint: Paint, start?: V, end?: V, smooth = true) {
    const first = rings[0],
      last = rings.at(-1)!
    const a = center(first),
      b = center(last)
    const reverse =
      vec3.dot(normal(difference(first[0], a), difference(first[1], a)), difference(b, a)) < 0
    const count = first.length
    const vertex = (p: V, n: V, c: V) => this.vertices.push(...p, ...n, ...c)
    const color = (i: number, j: number) => (typeof paint === 'function' ? paint(i, j) : paint)
    const faces = rings.slice(1).map((next, i) =>
      rings[i].map((p, j) => {
        const k = (j + 1) % count
        const u = difference(next[k], p),
          v = difference(next[j], rings[i][k])
        return reverse ? normal(v, u) : normal(u, v)
      }),
    )
    function corner(i: number, j: number, face: V) {
      if (!smooth) return face
      const n: V = [0, 0, 0]
      for (const row of [faces[i - 1], faces[i]]) {
        if (!row) continue
        for (const v of [row[j], row[(j + count - 1) % count]])
          if (vec3.dot(face, v) > 0.78) vec3.add(n, n, v)
      }
      vec3.normalize(n, n)
      return n
    }
    for (let j = 0; j < count; j++) {
      const k = (j + 1) % count,
        l = reverse ? k : j,
        r = reverse ? j : k
      for (let i = 0; i < faces.length; i++) {
        const c = color(i, j),
          n = faces[i][j]
        const p = rings[i],
          q = rings[i + 1]
        const nl = corner(i, l, n),
          nr = corner(i + 1, r, n)
        vertex(p[l], nl, c)
        vertex(p[r], corner(i, r, n), c)
        vertex(q[r], nr, c)
        vertex(p[l], nl, c)
        vertex(q[r], nr, c)
        vertex(q[l], corner(i + 1, l, n), c)
      }
      for (const [mid, ring, left, right, c] of [
        [a, first, r, l, start ?? color(0, j)],
        [b, last, l, r, end ?? color(faces.length - 1, j)],
      ] as const) {
        const n = normal(difference(ring[left], mid), difference(ring[right], mid))
        vertex(mid, n, c)
        vertex(ring[left], n, c)
        vertex(ring[right], n, c)
      }
    }
  }

  hull(x: number, sections: Section[], paint: Paint, count = 24, front?: V, back?: V) {
    this.loft(
      sections.map(([z, y, w, h]) => circle(count, (c, s) => [x + w * c, y + h * s, z])),
      paint,
      front,
      back,
    )
  }

  tube(a: V, b: V, radius: number, paint: V, count = 8) {
    const axis = difference(b, a)
    const u = normal(axis, Math.abs(axis[1]) < vec3.length(axis) * 0.9 ? [0, 1, 0] : [1, 0, 0])
    const v = normal(axis, u)
    this.loft(
      [a, b].map((p) =>
        circle(count, (c, s) => {
          const point: V = [0, 0, 0]
          vec3.scaleAndAdd(point, p, u, c * radius)
          vec3.scaleAndAdd(point, point, v, s * radius)
          return point
        }),
      ),
      paint,
    )
  }

  // A spanwise series of airfoils, also used upright for fins.
  foil(
    stations: [x: number, y: number, leading: number, trailing: number, thickness: number][],
    paint: Paint,
    vertical = false,
    control?: { surface: Surface; spans: [number, number][]; hingeZ?: number },
  ) {
    const profile = [
      [0, 0],
      [0.025, 0.24],
      [0.14, 0.44],
      [0.35, 0.5],
      [0.72, 0.29],
      [0.73, 0.28],
      [0.97, 0.095],
      [1, 0.055],
      [1, -0.055],
      [0.73, -0.19],
      [0.35, -0.35],
      [0.08, -0.29],
      [0.015, -0.16],
    ]
    const rings = stations.map(([x, y, front, back, h], i) => {
      // A constant hinge station keeps the joint straight on a curved wing.
      // Outside the moving spans the foil can taper to a tip ahead of it.
      const hinge = control?.spans.some(([from, to]) => from <= i && i <= to)
        ? control.hingeZ
        : undefined
      return profile.map(([fraction, height], j): V => {
        let z = front + fraction * (back - front)
        if (hinge !== undefined) {
          if (j === 5 || j === 9) z = hinge
          if (j === 4) z = hinge - 0.028
        }
        return [x + (vertical ? h * height : 0), y + (vertical ? 0 : h * height), z]
      })
    })
    if (!control) return this.loft(rings, paint)

    // Cut along the upper and lower hinge seams. Cap both halves, including
    // the ends of each span, so deflecting the surface never opens the wing.
    const color = (start: number, edges?: number[]) => (i: number, j: number) =>
      typeof paint === 'function' ? paint(i + start, edges?.[j] ?? j) : paint
    const leading = [0, 1, 2, 3, 4, 5, 9, 10, 11, 12]
    const trailing = [5, 6, 7, 8, 9]
    let start = 0
    for (const [from, to] of control.spans) {
      if (from > start) this.loft(rings.slice(start, from + 1), color(start))
      const span = rings.slice(from, to + 1)
      const pivot = center([rings[from][5], rings[from][9]])
      const end = center([rings[to][5], rings[to][9]])
      const axis = difference(end, pivot)
      // Left-pointing axes raise trailing edges. Upward axes turn rudders right.
      if (!vertical && axis[0] > 0) vec3.negate(axis, axis)
      this.loft(
        span.map((ring) => leading.map((j) => ring[j])),
        color(from, leading),
      )
      this.hinge(control.surface, pivot, axis).loft(
        span.map((ring) => trailing.map((j) => ring[j])),
        color(from, trailing),
      )
      start = to
    }
    if (start < rings.length - 1) this.loft(rings.slice(start), color(start))
  }
}
