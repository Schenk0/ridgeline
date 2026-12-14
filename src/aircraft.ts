import { wheels } from './landing.ts'
import { profiles, type Kind } from './flight.ts'
import { vec3 } from 'gl-matrix'
import { tau } from './terrain.ts'

type V = [number, number, number]
const gold: V = [1.12, 0.69, 0.07]
const amber: V = [0.93, 0.43, 0.015]
const navy: V = [0.085, 0.103, 0.13]
const glass: V = [0.108, 0.25, 0.35]
const rubber: V = [0.042, 0.048, 0.052]
const ivory: V = [0.98, 0.956, 0.85]
const metal: V = [0.49, 0.52, 0.52]

// Local coordinates in metres, nose along -Z. Batch the whole airframe
// as a single triangle list, including the pinstripes and control surfaces.
export function aircraft(kind: Kind) {
  const mesh: number[] = []
  function tri(a: V, b: V, c: V, paint: V) {
    const n = vec3.cross(
      vec3.create(),
      vec3.subtract(vec3.create(), b, a),
      vec3.subtract(vec3.create(), c, a),
    )
    vec3.normalize(n, n)
    for (const p of [a, b, c]) mesh.push(...p, n[0], n[1], n[2], ...paint)
  }
  function quad(a: V, b: V, c: V, d: V, paint: V) {
    tri(a, b, c, paint)
    tri(a, c, d, paint)
  }
  function tube(a: V, b: V, r: number, paint: V, segments = 8) {
    const v = vec3.subtract(vec3.create(), b, a)
    vec3.normalize(v, v)
    const u = vec3.cross(vec3.create(), v, Math.abs(v[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])
    vec3.normalize(u, u)
    const w = vec3.cross(vec3.create(), v, u)
    const point = (p: V, i: number): V => {
      const x = r * Math.cos((tau * i) / segments),
        y = r * Math.sin((tau * i) / segments)
      return [p[0] + x * u[0] + y * w[0], p[1] + x * u[1] + y * w[1], p[2] + x * u[2] + y * w[2]]
    }
    for (let i = 0; i < segments; i++) {
      quad(point(a, i), point(b, i), point(b, i + 1), point(a, i + 1), paint)
      tri(a, point(a, i), point(a, i + 1), paint)
      tri(b, point(b, i), point(b, i + 1), paint)
    }
  }

  if (kind !== 'cub') {
    const black = kind === 'blackbird'
    // Negative red distinguishes the gear material in the vertex shader.
    for (const side of [-1, 0, 1]) {
      const x = side * wheels[kind].halfTrack,
        z = -(side ? wheels[kind].main : wheels[kind].third)
      const y = 0.32 - profiles[kind].gear
      tube([x * 0.68, 0, z], [x, y, z], 0.086, [-0.45, 0.49, 0.5])
      tube([x - 0.135, y, z], [x + 0.135, y, z], 0.32, [-0.045, 0.05, 0.058], 16)
      tube([x - 0.14, y, z], [x + 0.14, y, z], 0.14, [-0.41, 0.44, 0.47], 12)
    }
    const skin: V = black ? [0.135, 0.16, 0.205] : [0.48, 0.555, 0.615]
    const panel: V = black ? [0.2, 0.23, 0.27] : [0.62, 0.68, 0.72]
    const edge: V = black ? [0.315, 0.36, 0.405] : [0.78, 0.81, 0.82]
    const accent: V = black ? [0.86, 0.19, 0.075] : [0.18, 0.24, 0.31]
    // Swept planforms and faceted sections, kept in local flight coordinates.
    function hull(x: number, sections: number[][], color: V) {
      function point(i: number, j: number): V {
        const [z, y, w, h] = sections[i]
        return [x + w * Math.sin((tau * j) / 16), y + h * Math.cos((tau * j) / 16), z]
      }
      for (let i = 0; i < sections.length - 1; i++)
        for (let j = 0; j < 16; j++)
          quad(point(i, j), point(i, j + 1), point(i + 1, j + 1), point(i + 1, j), color)
    }
    const length = black ? 1.54 : 1
    hull(
      0,
      [
        [-10 * length, 0, 0.01, 0.01],
        [-7 * length, 0.06, 0.71, 0.64],
        [-4 * length, 0.17, 1.08, 0.96],
        [-1, 0.09, 1.61, 0.94],
        [4, 0.01, 1.46, 0.63],
        [7 * length, 0.06, 0.96, 0.46],
        [8.7 * length, 0, 0.02, 0.02],
      ],
      skin,
    )
    const glassGold: V = [0.22, 0.25, 0.32]
    hull(
      0,
      [
        [-7.3 * length, 0.49, 0.05, 0],
        [-5.7 * length, 1, 0.54, 0.47],
        [-4.8 * length, 1, 0.59, 0.63],
        [-3.4 * length, 1, 0.55, 0.31],
        [-2 * length, 0.8, 0.39, 0.1],
      ],
      black ? glass : glassGold,
    )
    for (const s of [-1, 1]) {
      const x = s * (black ? 4.85 : 1.04)
      function slab(a: V, b: V, c: V, d: V, thick: number) {
        const bottom = ([x, y, z]: V): V => [x, y - thick, z]
        quad(a, b, c, d, skin)
        quad(bottom(a), bottom(b), bottom(c), bottom(d), navy)
        quad(a, b, bottom(b), bottom(a), panel)
        quad(c, d, bottom(d), bottom(c), navy)
        quad(b, c, bottom(c), bottom(b), panel)
        tube(a, b, 0.055, edge)
        tube(c, d, 0.043, panel)
      }
      if (black) {
        slab([0, 0.12, -13.6], [s * 8.6, 0.02, 8.9], [s * 8.55, 0.02, 10.25], [0, 0.14, 11.9], 0.26)
        slab([0, 0.1, -15], [s * 1.95, 0.18, -6], [s * 3.9, 0.18, 4.5], [0, 0.1, 9], 0.24)
        hull(
          x,
          [
            [-4.6, 0.11, 0.08, 0.08],
            [-2.2, 0.15, 1.04, 1.06],
            [0.35, 0.2, 1.3, 1.33],
            [6, 0.22, 1.29, 1.35],
            [10.5, 0.18, 1.06, 1.1],
          ],
          skin,
        )
        tube([x, 0.17, 9.78], [x, 0.17, 11.35], 1.062, navy, 24)
        tube([x, 0.17, 10.75], [x, 0.17, 10.84], 1.077, panel, 24)
        tube([x, 0.17, 11.36], [x, 0.17, 11.42], 0.887, rubber, 24)
        tube([x, 0.17, 11.43], [x, 0.17, 11.45], 0.69, [1.5, 0.55, 0.19], 24)
        tube([x, 0.17, 11.46], [x, 0.17, 11.47], 0.48, [0.49, 0.18, 0.07], 24)
        tube([x, 0.17, 11.48], [x, 0.17, 11.49], 0.38, [1.6, 0.72, 0.24], 24)
        tube([s * 0.87, 0.7, 1.3], [s * 0.55, 0.56, 10.1], 0.047, accent)
        tube([x + s * 1.33, 0.16, 6.1], [s * 8.4, 0.09, 9.23], 0.038, accent)
      } else {
        slab(
          [s * 0.7, 0.19, -4.41],
          [s * 7.33, 0.11, 1.72],
          [s * 7.14, 0.11, 3.54],
          [s * 0.91, 0.15, 5.51],
          0.26,
        )
        slab(
          [s * 0.83, 0.18, 4],
          [s * 4.74, 0.17, 6.95],
          [s * 4.3, 0.16, 8.85],
          [s * 0.83, 0.18, 7.97],
          0.17,
        )
        quad(
          [s * 1.55, 0.22, -3.56],
          [s * 7.19, 0.15, 1.76],
          [s * 6.66, 0.15, 1.93],
          [s * 2, 0.24, -1.62],
          panel,
        )
        tube([s * 2.39, 0.25, 3.98], [s * 7.2, 0.18, 2.77], 0.033, navy)
        tube([s * 1.53, 0.22, 6.53], [s * 4.3, 0.23, 7.94], 0.038, accent)
        hull(
          x,
          [
            [-4, 0.12, 0.17, 0.19],
            [-2.9, -0.08, 1.13, 0.91],
            [1, 0.04, 1.25, 1.09],
            [5.3, 0.1, 1.03, 0.96],
            [7.3, 0, 0.92, 0.6],
          ],
          skin,
        )
        slab(
          [x - 0.94, 0.65, 6.15],
          [x + 0.94, 0.65, 6.15],
          [x + 0.86, 0.36, 8.28],
          [x - 0.86, 0.36, 8.28],
          0.75,
        )
        quad(
          [x - 0.78, 0.28, 8.3],
          [x + 0.78, 0.28, 8.3],
          [x + 0.78, -0.31, 8.3],
          [x - 0.78, -0.31, 8.3],
          rubber,
        )
        quad(
          [x - 0.69, 0.16, 8.31],
          [x + 0.69, 0.16, 8.31],
          [x + 0.69, -0.19, 8.31],
          [x - 0.69, -0.19, 8.31],
          [1.45, 0.65, 0.32],
        )
      }
      // Flush access seams along the spine and cockpit.
      tube([s * 0.55, 1.25, -5.7 * length], [s * 0.5, 1.17, -3.6 * length], 0.038, edge)
      tube([s * 0.47, 1.02, -1], [s * 0.3, 0.68, 4], 0.037, panel)
      if (!black) {
        tube([s * 0.65, 1.08, 1.1], [s * 0.69, 0.92, 5.25], 0.035, accent)
        tube([s * 1.63, 0.98, 1.1], [s * 1.5, 0.93, 4.8], 0.033, accent)
        for (let i = 0; i < 5; i++) {
          tube(
            [s * 0.74, 0.97 - i * 0.012, 4.4 + i * 0.144],
            [s * 1.33, 0.97 - i * 0.012, 4.4 + i * 0.144],
            0.039,
            navy,
          )
        }
      }
      // Canted vertical tails, with contrasting caps and rudder seams.
      const a: V = black ? [x, 1.1, 3.7] : [s * 1.91, 0.37, 1.54]
      const b: V = black ? [x - 1.26 * s, 4.93, 7.33] : [s * 3.68, 3.92, 4.47]
      const c: V = black ? [x - 1.26 * s, 4.93, 9.48] : [s * 3.68, 3.92, 6.27]
      const d: V = black ? [x, 1, 10.18] : [s * 1.91, 0.37, 6.48]
      quad(a, b, c, d, panel)
      tube(a, b, 0.08, edge)
      tube(c, d, 0.068, skin)
      tube(b, c, 0.105, accent)
      tube([c[0], c[1], c[2] - 0.51], [d[0], d[1], d[2] - 0.94], 0.038, accent)
    }
    return new Float32Array(mesh)
  }
  // Elliptical sections from cowl to tail cone.
  const body = [
    [-2.46, 0.06, 0.36, 0.38],
    [-2.25, 0.04, 0.48, 0.49],
    [-1.28, 0, 0.53, 0.56],
    [-0.72, 0.13, 0.56, 0.81],
    [0.56, 0.12, 0.55, 0.82],
    [1.26, 0.04, 0.46, 0.6],
    [2.91, 0.1, 0.245, 0.31],
    [4.36, 0.16, 0.093, 0.13],
    [4.6, 0.19, 0.035, 0.065],
  ]
  function ring(i: number, j: number): V {
    const [z, y, w, h] = body[i]
    return [w * Math.sin((j * tau) / 24), y + h * Math.cos((j * tau) / 24), z]
  }
  for (let i = 0; i < body.length - 1; i++) {
    for (let j = 0; j < 24; j++) {
      const side = Math.min(j, 23 - j)
      let paint = side >= 9 ? amber : side === 7 ? navy : side === 6 ? ivory : gold
      if (i >= 2 && i <= 4 && side < 6) paint = glass
      quad(ring(i, j), ring(i, j + 1), ring(i + 1, j + 1), ring(i + 1, j), paint)
    }
  }
  for (const s of [-1, 1]) {
    for (const i of [3, 4, 5])
      for (let j = 0; j < 6; j++) tube(ring(i, s * j), ring(i, s * (j + 1)), 0.029, navy)
    tube(ring(4, s * 1), ring(5, s * 1), 0.027, gold)
    // Tapered wing with camber, dihedral, rounded tips and painted bands.
    const stations = [
      [0, -1.05, 0.69],
      [3.3, -1.02, 0.68],
      [4.34, -1.01, 0.66],
      [4.48, -1, 0.65],
      [4.58, -1, 0.65],
      [4.96, -0.99, 0.64],
      [5.41, -0.94, 0.61],
      [5.61, -0.77, 0.5],
      [5.69, -0.55, 0.29],
    ]
    const profile = [
      [0, 0],
      [0.05, 0.08],
      [0.26, 0.132],
      [0.72, 0.079],
      [0.73, 0.064],
      [0.74, 0.073],
      [1, 0.016],
      [0.96, -0.01],
      [0.23, -0.047],
      [0.035, -0.03],
      [0, 0],
    ]
    function wing(i: number, j: number): V {
      const [x, front, back] = stations[i],
        [u, v] = profile[j]
      return [x * s, 0.895 + 0.045 * x + v * (i === 8 ? 0.35 : 1), front + (back - front) * u]
    }
    for (let i = 0; i < stations.length - 1; i++)
      for (let j = 0; j < profile.length - 1; j++) {
        const paint =
          i === 2 || i === 4 ? navy : i === 3 ? ivory : j === 3 ? amber : j >= 6 ? amber : gold
        quad(wing(i, j), wing(i + 1, j), wing(i + 1, j + 1), wing(i, j + 1), paint)
      }
    for (let j = 0; j < 10; j++) tri(wing(8, j), wing(8, j + 1), wing(8, 2), amber)
    tube(wing(1, 3), wing(1, 6), 0.009, amber)
    tube([s * 0.43, -0.45, 0.02], [s * 3.54, 1, -0.74], 0.035, navy)
    tube([s * 0.43, -0.45, 0.02], [s * 3.54, 1, 0.36], 0.031, navy)
    const axle = s * wheels.cub.halfTrack
    const z = -wheels.cub.main
    tube([s * 0.57, 0.16, -0.75], [axle, -1.01, z], 0.064, gold)
    tube([s * 0.36, -0.43, 0.34], [axle, -1.01, z], 0.04, navy)
    tube([axle - 0.12, -1.01, z], [axle + 0.12, -1.01, z], 0.32, rubber, 20)
    tube([axle - 0.13, -1.01, z], [axle + 0.13, -1.01, z], 0.143, metal, 12)
    const tail: V[] = [
      [0, 0.22, 3.06],
      [s * 1.42, 0.235, 3.58],
      [s * 1.71, 0.24, 3.87],
      [s * 1.76, 0.24, 4.27],
      [s * 1.63, 0.24, 4.52],
      [s * 0.23, 0.22, 4.55],
      [0, 0.22, 4.32],
    ]
    for (let i = 1; i < tail.length - 1; i++) tri(tail[0], tail[i], tail[i + 1], gold)
    for (let i = 0; i < tail.length - 1; i++) tube(tail[i], tail[i + 1], 0.023, amber)
    tube([0, 0.233, 4.15], [s * 1.73, 0.25, 4.15], 0.012, amber)
    // Fin and rudder
    const x = s * 0.05
    const fin: V[] = [
      [x, 0.28, 2.88],
      [x, 0.63, 3.47],
      [x, 1.51, 3.99],
      [x, 1.61, 4.23],
      [x, 1.56, 4.49],
      [x, 1.33, 4.63],
      [x, 0.23, 4.63],
    ]
    for (let i = 0; i < fin.length - 2; i++) {
      tri(fin[6], fin[i], fin[i + 1], gold)
      tube(fin[i], fin[i + 1], 0.051, gold)
    }
    quad(
      [x * 1.05, 0.68, 3.51],
      [x * 1.05, 1, 3.7],
      [x * 1.05, 1.25, 4.62],
      [x * 1.05, 0.92, 4.62],
      navy,
    )
    tube([x, 1.5, 4.31], [x, 0.26, 4.3], 0.012, amber)
  }
  tube([-0.05, 0.23, 4.63], [0.05, 0.23, 4.63], 0.06, amber)
  tube([0, 0.23, 4.62], [0, 1.36, 4.62], 0.06, amber)
  tube([0, 0.07, 4], [0, -0.27, -wheels.cub.third], 0.035, navy)
  tube([-0.065, -0.29, -wheels.cub.third], [0.065, -0.29, -wheels.cub.third], 0.145, rubber, 14)
  tube([0, 0.06, -2.46], [0, 0.06, -2.65], 0.185, navy)
  return new Float32Array(mesh)
}
