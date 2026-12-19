import { wheels } from './landing.ts'
import { profiles, type Kind } from './aerodynamics.ts'
import { Airframe, section, circle, type V } from './airframe.ts'
import { blackbird, raptor, spirit } from './jets.ts'

const gold: V = [1.08, 0.68, 0.065]
const amber: V = [0.92, 0.46, 0.025]
const navy: V = [0.073, 0.09, 0.12]
const glass: V = [0.085, 0.19, -0.26]
const ivory: V = [0.98, 0.956, 0.85]
const steel: V = [0.49, 0.52, 0.55]
const black: V = [0.043, 0.048, 0.057]
const sides = [-1, 1]

// Slow the apparent rotation so the two blades remain readable at game frame rates.
export function spinPropeller(angle: number, power: number, dt: number) {
  return (angle + dt * (5 + 23 * power)) % (2 * Math.PI)
}

export function aircraft(kind: Kind) {
  const mesh = new Airframe()
  if (kind === 'cub') cub(mesh)
  else if (kind === 'raptor') raptor(mesh)
  else if (kind === 'spirit') spirit(mesh)
  else blackbird(mesh)
  landingGear(mesh, kind)
  const firstBlade = mesh.vertices.length / 9
  if (kind === 'cub') propeller(mesh)
  return { vertices: mesh.vertices, hinges: mesh.hinges, firstBlade }
}

function landingGear(mesh: Airframe, kind: Kind) {
  const { main, third, halfTrack } = wheels[kind]
  const fixed = kind === 'cub'
  const first = mesh.vertices.length
  function wheel(x: number, y: number, z: number, r: number, w: number) {
    const profile = [
      [-0.94, 0.31],
      [-1, 0.49],
      [-0.98, 0.76],
      [-0.78, 0.93],
      [-0.42, 1],
      [0.42, 1],
      [0.78, 0.93],
      [0.98, 0.76],
      [1, 0.49],
      [0.94, 0.31],
    ]
    mesh.loft(
      profile.map(([u, v]) => circle(20, (c, s) => [x + w * u, y + r * v * c, z + r * v * s])),
      (i) => (i === 0 || i === 8 ? navy : black),
      steel,
      steel,
    )
    mesh.tube([x - w * 1.08, y, z], [x + w * 1.08, y, z], 0.16 * r, fixed ? gold : navy, 12)
  }
  for (const s of sides) {
    const x = s * halfTrack,
      z = -main
    const radius = fixed ? 0.38 : kind === 'raptor' ? 0.37 : 0.44
    const axle: V = [x, radius - profiles[kind].gear, z]
    if (fixed) {
      mesh.tube([s * 0.38, -0.41, -0.98], axle, 0.047, gold)
      mesh.tube([s * 0.4, -0.4, 0.16], axle, 0.037, gold)
      mesh.tube([0, -0.54, -0.74], axle, 0.024, steel)
      mesh.tube([0, -0.54, -0.74], [x * 0.56, -0.77, z], 0.047, navy)
      wheel(...axle, radius, 0.175)
    } else {
      mesh.tube([x * 0.86, 0, z - 0.3], axle, 0.082, steel)
      mesh.tube([x * 0.86, -0.12, z + 0.94], axle, 0.052, steel)
      mesh.tube([x * 0.6, -0.26, z - 0.62], axle, 0.04, navy)
      if (kind === 'raptor') wheel(...axle, radius, 0.125)
      else if (kind === 'spirit') {
        mesh.tube([x, axle[1], z - 0.54], [x, axle[1], z + 0.54], 0.11, steel)
        for (const side of sides)
          for (const end of sides) wheel(x + side * 0.24, axle[1], z + end * 0.54, radius, 0.17)
      } else for (const offset of [-0.32, 0, 0.32]) wheel(x + offset, axle[1], z, radius, 0.14)
    }
  }
  if (fixed) {
    mesh.tube([0, 0.035, 3.96], [0, -0.29, -third], 0.035, navy)
    wheel(0, -0.29, -third, 0.145, 0.058)
  } else {
    const y = 0.29 - profiles[kind].gear
    mesh.tube([0, 0, -third + 0.24], [0, y, -third], 0.078, steel)
    mesh.tube([0, -0.4, -third + 0.93], [0, y + 0.22, -third], 0.045, steel)
    if (kind !== 'raptor') for (const s of sides) wheel(s * 0.122, y, -third, 0.29, 0.094)
    else wheel(0, y, -third, 0.29, 0.094)
    // Negative red marks the vertices retracted by the flight shader.
    for (let i = first + 6; i < mesh.vertices.length; i += 9) mesh.vertices[i] *= -1
  }
}

function cub(mesh: Airframe) {
  // Cabin sides stay flat between the sill and the high wing. The upper
  // longerons converge much faster than the belly behind the rear windows.
  const stations = [
    // z, half width, roof width, roof, sill, belly
    [-2.46, 0.32, 0.18, 0.23, -0.025, -0.28],
    [-2.39, 0.38, 0.26, 0.29, -0.01, -0.34],
    [-1.66, 0.434, 0.31, 0.36, 0.065, -0.44],
    [-1.29, 0.432, 0.33, 0.31, 0.086, -0.49],
    [-0.92, 0.438, 0.335, 0.87, 0.102, -0.54],
    [-0.44, 0.438, 0.34, 0.892, 0.106, -0.55],
    [0.19, 0.433, 0.34, 0.857, 0.115, -0.54],
    [0.71, 0.411, 0.28, 0.787, 0.123, -0.48],
    [1.16, 0.366, 0.17, 0.62, 0.135, -0.409],
    [1.65, 0.32, 0.1, 0.52, 0.148, -0.34],
    [3.38, 0.165, 0.045, 0.36, 0.17, -0.07],
    [4.23, 0.077, 0.034, 0.3, 0.18, 0.05],
    [4.44, 0.039, 0.018, 0.273, 0.19, 0.12],
  ]
  const cabin = stations.map(([z, w, t, roof, sill, bottom]) => {
    const stripe = Math.min(1, (sill - bottom) / 0.32)
    const side = [
      [t, roof],
      [w * 0.96, roof - 0.065],
      [w, sill],
      [w, sill - 0.067 * stripe],
      [w * 0.99, sill - 0.101 * stripe],
      [w * 0.965, sill - 0.18 * stripe],
      [w * 0.9, bottom + 0.042 * stripe],
      [w * 0.58, bottom],
    ]
    return section(z, side)
  })
  mesh.loft(
    cabin,
    (i, j) => {
      const edge = Math.min(j, 14 - j)
      if (i >= 3 && i <= 7 && edge <= 1) return edge === -1 && i >= 6 ? gold : glass
      if (edge === 3) return ivory
      if (edge === 4) return navy
      return edge >= 6 ? amber : gold
    },
    gold,
    gold,
  )
  for (const i of [3, 4, 6, 8]) {
    const [z, , t, roof] = stations[i]
    mesh.tube([-t, roof, z], [t, roof, z], 0.024, gold)
  }
  for (const s of sides) {
    for (const i of [4, 5, 6, 8]) {
      const [z, w, t, roof, sill] = stations[i]
      mesh.tube([s * w, sill, z], [s * w * 0.96, roof - 0.065, z], 0.021, navy)
      mesh.tube([s * w * 0.96, roof - 0.065, z], [s * t, roof, z], 0.021, navy)
    }
    for (let i = 3; i < 8; i++) {
      const index = s === 1 ? 2 : 13
      mesh.tube(cabin[i][index], cabin[i + 1][index], 0.018, gold)
    }
    mesh.tube([s * 0.416, 0.245, -1.29], [s * 0.42, 0.805, -0.92], 0.026, gold)
    mesh.tube([s * 0.31, 0.31, -1.29], [s * 0.335, 0.87, -0.92], 0.019, navy)
    mesh.tube([s * 0.415, 0.117, 0.19], [s * 0.395, 0.68, 0.71], 0.018, gold)
    mesh.tube([s * 0.395, 0.68, 0.71], [s * 0.365, 0.129, 1.16], 0.018, gold)

    // Cowl openings and exhaust stubs
    mesh.hull(
      s * 0.206,
      [
        [-2.477, 0.075, 0.102, 0.069],
        [-2.444, 0.075, 0.123, 0.082],
      ],
      navy,
      14,
      black,
    )
    mesh.tube([s * 0.247, -0.24, -1.78], [s * 0.26, -0.531, -1.72], 0.043, navy)
    for (let i = 0; i < 4; i++)
      mesh.tube(
        [s * 0.425, 0.038, -1.58 + i * 0.06],
        [s * 0.409, -0.166, -1.55 + i * 0.06],
        0.014,
        navy,
      )
    // Rounded fabric wings, aileron hinges and paired lift struts.
    const wing = [
      [0.31, -1.02, 0.755, 0.234],
      [0.48, -1.02, 0.755, 0.241],
      [1.84, -1.02, 0.755, 0.241],
      [3.28, -1.02, 0.755, 0.241],
      [4.32, -1.02, 0.755, 0.241],
      [4.43, -1.02, 0.755, 0.241],
      [4.51, -1.02, 0.755, 0.241],
      [4.82, -1.02, 0.755, 0.241],
      [4.99, -1.02, 0.746, 0.23],
      [5.19, -0.99, 0.701, 0.216],
      [5.39, -0.9, 0.604, 0.19],
      [5.55, -0.734, 0.439, 0.149],
      [5.66, -0.519, 0.22, 0.102],
      [5.7, -0.332, 0.042, 0.054],
      [5.71, -0.182, -0.104, 0.022],
    ]
    mesh.foil(
      wing.map(([x, front, back, h]) => [s * x, 0.825 + 0.026 * x, front, back, h]),
      (i, j) => {
        if (i === 4 || i === 6) return navy
        if (i === 5) return ivory
        if (j === 4 && i < 9) return amber
        return j >= 8 ? [1, 0.586, 0.04] : gold
      },
      false,
      { surface: s < 0 ? 'left' : 'right', spans: [[3, 10]] },
    )
    mesh.hull(
      s * 5.685,
      [
        [-0.27, 0.973, 0.024, 0.024],
        [-0.194, 0.973, 0.052, 0.044],
        [-0.089, 0.973, 0.03, 0.027],
      ],
      s < 0 ? [0.85, 0.068, 0.037] : [0.06, 0.7, 0.41],
      10,
    )
    for (const z of [-0.73, 0.42]) {
      mesh.tube([s * 0.392, -0.44, -0.342], [s * 3.48, 0.891, z], 0.026, navy)
      mesh.tube([s * 1.94, 0.229, (z - 0.342) / 2], [s * 1.94, 0.862, z], 0.013, steel)
    }
    mesh.tube([s * 1.94, 0.23, -0.536], [s * 1.94, 0.23, 0.04], 0.012, steel)
    mesh.foil(
      [
        [0, 0.205, 3.126, 4.27, 0.1],
        [s * 0.19, 0.205, 3.126, 4.51, 0.1],
        [s * 0.43, 0.21, 3.16, 4.554, 0.1],
        [s * 0.8, 0.216, 3.255, 4.52, 0.092],
        [s * 1.15, 0.219, 3.423, 4.426, 0.083],
        [s * 1.387, 0.223, 3.61, 4.3, 0.067],
        [s * 1.506, 0.224, 3.785, 4.14, 0.051],
        [s * 1.54, 0.224, 3.916, 4.012, 0.025],
      ],
      (_, j) => (j === 4 ? amber : gold),
      false,
      { surface: 'elevator', spans: [[1, 6]] },
    )
    mesh.tube([s * 1.085, 0.218, 3.76], [s * 0.026, 1.08, 4.026], 0.009, steel)
    mesh.tube([s * 1.085, 0.218, 3.76], [0, 0.053, 4.22], 0.009, steel)
  }
  mesh.foil(
    [
      [0, 0.18, 2.77, 4.472, 0.13],
      [0, 0.337, 3.01, 4.605, 0.128],
      [0, 0.465, 3.254, 4.65, 0.124],
      [0, 0.788, 3.427, 4.659, 0.114],
      [0, 0.849, 3.46, 4.652, 0.113],
      [0, 1.047, 3.566, 4.61, 0.104],
      [0, 1.238, 3.701, 4.54, 0.093],
      [0, 1.405, 3.838, 4.437, 0.086],
      [0, 1.537, 3.969, 4.302, 0.067],
      [0, 1.59, 4.06, 4.201, 0.035],
    ],
    (i, j) => (i === 3 ? ivory : i === 4 ? navy : j === 4 ? amber : gold),
    true,
    { surface: 'rudder', spans: [[0, 9]] },
  )
  mesh.hull(
    0,
    [
      [-2.77, 0.04, 0.019, 0.019],
      [-2.732, 0.04, 0.08, 0.08],
      [-2.652, 0.04, 0.133, 0.133],
      [-2.564, 0.04, 0.151, 0.151],
      [-2.52, 0.04, 0.151, 0.151],
      [-2.441, 0.04, 0.127, 0.127],
    ],
    (i) => (i === 3 ? ivory : navy),
  )
}

function propeller(mesh: Airframe) {
  // Two balanced blades rotate around the spinner. Negative green marks
  // moving parts, including the ivory tip stripes.
  for (const s of sides) {
    const blade = [
      [0.09, 0, 0.039],
      [0.21, 0.008, 0.063],
      [0.49, 0.044, 0.069],
      [0.8, 0.089, 0.059],
      [0.855, 0.094, 0.056],
      [0.94, 0.105, 0.047],
      [0.97, 0.108, 0.028],
    ]
    mesh.loft(
      blade.map(([r, sweep, w]) =>
        circle(10, (c, t) => [s * (sweep + w * c), 0.04 + s * r, -2.548 + 0.015 * t + 0.023 * c]),
      ),
      (i) => (i === 3 ? [0.945, -0.92, 0.84] : i === 4 ? [1, -0.65, 0.04] : [0.061, -0.068, 0.078]),
    )
  }
}

// The cockpit is built around the pilot's eye, with the nose along -Z.
export function cockpit(kind: Kind) {
  const mesh = new Airframe()
  const trim: V = [0.19, 0.21, 0.23]
  const cub = kind === 'cub'
  const fighter = kind === 'raptor'
  const frame = cub ? gold : fighter ? trim : navy
  const padding: V = cub ? [0.35, 0.19, 0.11] : [0.19, 0.21, 0.16]
  const webbing: V = [0.42, 0.39, 0.31]
  const liner: V = [0.12, 0.14, 0.16]

  // Chamfered panels, dimensioned from the pilot's eye in metres.
  function panel(x: number, y: number, z: number, w: number, h: number, d: number, color: V) {
    const a = w / 2,
      b = h / 2,
      r = Math.min(a * 0.3, b * 0.3, 0.035)
    const edge = [[a - r, b], [a, b - r], [a, -b + r], [a - r, -b]]
    const end = (depth: number) => section(depth, edge).map(([u, v, t]): V => [x + u, y + v, t])
    mesh.loft([end(z - d / 2), end(z + d / 2)], color, color, color, false)
  }

  // Negative blue selects instrument glass. Its integer part selects the
  // display in planeFrag and the fraction gives its radius in metres.
  const instrument = { attitude: 1, engines: 2, compass: 3, speed: 4, altitude: 5, climb: 6, power: 7, twins: 8 }
  type Instrument = keyof typeof instrument
  function face(x: number, y: number, r: number, type: Instrument): V {
    return [1 + x, -y, -instrument[type] - r]
  }

  function dial(x: number, y: number, z: number, r: number, type: Instrument) {
    mesh.hull(x, [
      [z, y, r, r],
      [z + 0.012, y, r, r],
      [z + 0.018, y, r * 0.91, r * 0.91],
      [z + 0.019, y, r * 0.82, r * 0.82],
    ], (i) => (i === 1 ? trim : black), 24, black, face(x, y, r * 0.82, type))
  }

  function screen(x: number, y: number, z: number, r: number, type: Instrument) {
    panel(x, y, z, 2 * r + 0.052, 2 * r + 0.05, 0.052, black)
    panel(x, y, z + 0.027, 2 * r, 2 * r, 0.008, face(x, y, r, type))
    for (let i = -2; i <= 2; i++) {
      panel(x + i * r * 0.38, y + r + 0.012, z + 0.03, 0.018, 0.01, 0.012, i === 2 ? light : trim)
      for (const s of sides)
        panel(x + s * (r + 0.013), y + i * r * 0.37, z + 0.03, 0.01, 0.016, 0.012, trim)
    }
  }

  const light: V = [0.23, 0.72, 0.61]

  if (kind === 'spirit') {
    // The pilot sits to the left of the center post. Both stations share
    // the glare shield, overhead console and the low wraparound sill.
    const center = 0.53
    panel(center, -1.05, -0.21, 2.66, 0.12, 2.2, navy)
    panel(center, -0.3, 0.66, 2.7, 1.65, 0.16, liner)
    panel(center, 0.39, -0.05, 2.5, 0.14, 1.64, navy)
    panel(center, 0.3, -0.1, 0.44, 0.08, 1.1, black)
    panel(center, -0.69, -1.18, 2.68, 0.84, 0.24, navy)
    panel(center, -0.273, -1.18, 2.62, 0.05, 0.32, black)
    panel(center, -0.296, -1.025, 2.52, 0.018, 0.032, trim)
    panel(center, -0.82, -0.25, 0.32, 0.5, 1.74, liner)
    // Shared navigation screen, thrust quadrant and standby instruments.
    screen(center, -0.448, -1.032, 0.104, 'compass')
    for (let i = 0; i < 4; i++) {
      const x = center + (i - 1.5) * 0.057
      panel(x, -0.564, -0.802, 0.034, 0.016, 0.295, black)
      mesh.tube([x, -0.57, -0.8], [x, -0.445, -0.735], 0.012, steel)
      panel(x, -0.441, -0.732, 0.05, 0.056, 0.078, black)
      panel(x, -0.435, -0.69, 0.026, 0.006, 0.01, ivory)
    }
    mesh.tube([center, -0.265, -1.27], [center, 0.34, -0.84], 0.038, navy)
    for (const s of sides) {
      const wall = center + s * 1.28
      panel(wall, -0.7, -0.28, 0.15, 0.85, 2.02, liner)
      panel(wall, -0.3, -0.28, 0.2, 0.06, 1.98, black)
      panel(wall, 0.04, 0.32, 0.21, 0.75, 0.69, liner)
      const post: V = [center + s * 1.02, 0.33, -0.84]
      mesh.tube([wall, -0.29, -1.2], post, 0.06, navy)
      mesh.tube([center, 0.32, -0.84], post, 0.045, black)
      mesh.tube(post, [wall, 0.28, 0.2], 0.07, navy)
      for (let i = 0; i < 6; i++) {
        const z = -0.55 + i * 0.12
        panel(center + s * 0.11, 0.254, z, 0.13, 0.02, 0.082, trim)
        panel(center + s * 0.11, 0.24, z, 0.042, 0.011, 0.019, i === 1 ? amber : light)
        panel(center + s * 0.07, -0.558, z, 0.094, 0.03, 0.069, black)
      }

      const seat = center + s * 0.53
      panel(seat, -0.67, 0.04, 0.49, 0.19, 0.56, padding)
      panel(seat, -0.33, 0.36, 0.5, 0.73, 0.16, navy)
      panel(seat, -0.33, 0.28, 0.43, 0.63, 0.09, padding)
      panel(seat, 0.06, 0.34, 0.34, 0.26, 0.18, black)
      for (const side of sides) {
        const x = seat + side * 0.23
        panel(seat + side * 0.16, -0.28, 0.22, 0.055, 0.49, 0.04, webbing)
        panel(seat + side * 0.16, -0.21, 0.19, 0.067, 0.045, 0.02, steel)
        screen(x, -0.45, -1.032, 0.106, side === s ? 'attitude' : 'engines')
        dial(x, -0.674, -1.069, 0.074, side === s ? 'speed' : 'altitude')
        panel(x, -0.293, -0.988, 0.315, 0.055, 0.082, navy)
        for (let i = -2; i <= 2; i++) {
          const knob = x + i * 0.056
          mesh.tube([knob, -0.293, -0.95], [knob, -0.293, -0.92], 0.019, trim, 12)
          panel(knob, -0.284, -0.92, 0.004, 0.014, 0.003, ivory)
        }
      }
      for (let i = 0; i < 4; i++) {
        const y = -0.35 - i * 0.052
        panel(seat, y, -1.04, 0.112, 0.042, 0.055, black)
        panel(seat, y, -1.01, 0.058, 0.01, 0.01, i === 0 ? amber : trim)
        panel(seat + s * 0.435, y, -1.02, 0.05, 0.035, 0.1, trim)
      }
      mesh.tube([seat, -0.9, -0.47], [seat, -0.53, -0.4], 0.028, navy)
      panel(seat, -0.52, -0.39, 0.1, 0.14, 0.07, black)
    }
    return mesh.vertices
  }

  // Overlap the footwell, firewall and aft bulkhead so the corners stay opaque.
  panel(0, -1.09, -0.12, 0.96, 0.1, 1.6, navy)
  panel(0, -0.82, -0.84, 0.96, 0.55, 0.16, liner)
  panel(0, -0.48, 0.59, 0.98, 1.26, 0.12, liner)
  panel(0, 0.12, 0.57, 0.94, 0.08, 0.16, navy)
  // Only the Raptor has a clear bubble overhead.
  if (!fighter) {
    const roof = cub ? 0.2 : 0.19
    const width = cub ? 0.86 : 0.56
    panel(0, roof + 0.03, 0.08, width, 0.06, 1.08, liner)
    panel(0, roof / 2, 0.575, 0.9, roof + 0.03, 0.08, navy)
    for (const z of [-0.4, -0.07, 0.26, 0.52]) panel(0, roof, z, width, 0.035, 0.04, frame)
    for (const s of sides) panel(s * 0.14, roof, 0.08, 0.022, 0.018, 1.04, trim)
  }

  // Seat pan, back cushion and headrest.
  panel(0, -0.74, 0.01, 0.48, 0.18, 0.56, black)
  panel(0, -0.65, 0, 0.44, 0.1, 0.52, padding)
  panel(0, -0.33, 0.41, 0.48, 0.68, 0.16, navy)
  panel(0, -0.36, 0.32, 0.41, 0.5, 0.1, padding)
  panel(0, 0, 0.41, 0.29, 0.26, 0.13, black)
  panel(0, 0, 0.343, 0.25, 0.22, 0.04, webbing)
  panel(0, 0, 0.32, 0.244, 0.214, 0.036, padding)
  for (const x of [-0.08, 0, 0.08]) panel(x, 0, 0.302, 0.077, 0.19, 0.018, padding)

  // Recess the instrument face under a projecting glare shield.
  const brow = cub
    ? [[0.18, -0.259], [0.32, -0.28], [0.43, -0.35], [0.43, -0.75]]
    : [[0.17, -0.228], [0.285, -0.27], [0.33, -0.32], [0.455, -0.34], [0.455, -0.82]]
  const fascia: V = cub ? [0.39, 0.26, 0.15] : fighter ? navy : [0.23, 0.26, 0.27]
  const front = -0.74
  mesh.loft(
    [-0.93, front].map((z) => section(z, brow)),
    navy, black, fascia, false,
  )
  for (const s of sides) {
    let a: V = [0, brow[0][1], front]
    for (const [x, y] of brow.slice(0, -1)) {
      const b: V = [s * x, y, front]
      mesh.tube(a, b, 0.016, black)
      a = b
    }
    for (let i = 0; i < 5; i++) {
      const x = s * (0.19 + i * 0.041)
      const y = cub ? -0.486 : -0.58
      mesh.tube([x, y, front], [x, y, front + 0.016], 0.014, black)
      mesh.tube([x, y, front + 0.016], [x, y + 0.014, front + 0.044], 0.006, steel)
    }
  }
  if (cub) {
    dial(0, -0.357, front, 0.076, 'attitude')
    for (const s of sides) {
      dial(s * 0.158, -0.36, front, 0.068, s < 0 ? 'speed' : 'altitude')
      dial(s * 0.289, -0.387, front, 0.048, s < 0 ? 'power' : 'climb')
      // Join the tubular windshield posts already drawn by the airframe.
      mesh.tube([s * 0.31, -0.34, -0.79], [s * 0.31, -0.285, -0.735], 0.026, navy)
      for (const x of [0.083, 0.234, 0.356]) {
        const y = x > 0.3 ? -0.375 : -0.297
        mesh.tube([s * x, y, front], [s * x, y, front + 0.006], 0.007, steel)
      }
    }
    dial(0, -0.511, front, 0.063, 'compass')
  } else if (fighter) {
    // Unbroken bubble canopy, twin combiner supports and three multifunction displays.
    screen(0, -0.39, -0.72, 0.117, 'attitude')
    for (const s of sides) {
      screen(s * 0.27, -0.447, -0.72, 0.086, s < 0 ? 'compass' : 'twins')
      mesh.tube([s * 0.111, -0.065, -0.89], [s * 0.083, -0.038, -0.899], 0.006, trim)
      mesh.tube([s * 0.128, -0.25, -0.8], [s * 0.111, -0.065, -0.89], 0.012, trim)
      panel(s * 0.126, -0.214, -0.8, 0.05, 0.072, 0.084, black)
      panel(s * 0.205, -0.316, -0.731, 0.075, 0.047, 0.038, black)
      for (let i = -1; i <= 1; i++)
        panel(s * 0.205 + i * 0.02, -0.316, -0.71, 0.014, 0.013, 0.01, i ? trim : light)
    }
    mesh.tube([-0.083, -0.038, -0.899], [0.083, -0.038, -0.899], 0.0025, [0.21, 0.51, 0.45])
    panel(0, -0.218, -0.802, 0.21, 0.038, 0.104, black)
    panel(0, -0.198, -0.8, 0.15, 0.006, 0.072, [0.08, 0.38, 0.31])
  } else {
    // Blackbird pressure cabin with a narrow, faceted windscreen and pairs of engine gauges.
    dial(0, -0.359, front, 0.094, 'attitude')
    dial(0, -0.554, front, 0.082, 'compass')
    for (const s of sides) {
      dial(s * 0.174, -0.36, front, 0.062, s < 0 ? 'speed' : 'altitude')
      dial(s * 0.168, -0.493, front, 0.057, s < 0 ? 'climb' : 'power')
      panel(s * 0.335, -0.451, front, 0.17, 0.19, 0.016, navy)
      dial(s * 0.335, -0.422, front + 0.009, 0.055, 'power')
      for (let i = -2; i <= 2; i++)
        panel(s * 0.335 + i * 0.027, -0.508, -0.721, 0.018, 0.019, 0.025, i === 0 ? amber : trim)
      const corner: V = [s * 0.163, 0.177, -0.417]
      mesh.tube([s * 0.335, -0.331, -0.804], corner, 0.031, navy)
      mesh.tube([s * 0.372, -0.336, -0.784], [s * 0.202, 0.18, -0.412], 0.013, trim)
      mesh.tube(corner, [s * 0.218, 0.182, 0.44], 0.032, navy)
      mesh.tube(corner, [0, 0.184, -0.414], 0.031, black)
    }
  }
  for (const s of sides) {
    // Window sill, side console and rear canopy bow.
    panel(s * 0.46, -0.73, -0.11, 0.08, 0.69, 1.56, liner)
    panel(s * 0.36, -0.83, -0.04, 0.2, 0.49, 1.22, navy)
    panel(s * 0.35, -0.59, -0.1, 0.19, 0.04, 0.98, trim)
    panel(s * 0.35, -0.572, -0.31, 0.15, 0.012, 0.47, black)
    for (let i = 0; i < 6; i++) {
      const z = -0.49 + 0.072 * i
      mesh.tube([s * 0.38, -0.57, z], [s * 0.38, -0.545, z], 0.013, i === 0 ? amber : steel)
      panel(s * 0.32, -0.56, z, 0.037, 0.031, 0.04, trim)
    }
    mesh.tube([s * 0.45, -0.4, 0.53], [s * 0.4, 0.17, 0.47], 0.034, frame)
    mesh.tube([s * 0.4, 0.17, 0.47], [s * 0.24, 0.33, 0.39], 0.035, frame)
    mesh.tube([s * 0.24, 0.33, 0.39], [0, 0.36, 0.38], 0.035, frame)

    // Shoulder straps and adjustment buckles.
    panel(s * 0.17, -0.075, 0.31, 0.054, 0.024, 0.1, webbing)
    panel(s * 0.17, -0.34, 0.263, 0.054, 0.55, 0.018, webbing)
    panel(s * 0.17, -0.14, 0.25, 0.069, 0.055, 0.02, steel)
    panel(s * 0.17, -0.14, 0.239, 0.047, 0.029, 0.01, black)
    // Ribbed rudder pedals.
    panel(s * 0.145, -0.96, -0.55, 0.16, 0.16, 0.1, trim)
    for (let j = 0; j < 3; j++)
      panel(s * 0.145, -0.91 - j * 0.04, -0.5, 0.13, 0.018, 0.012, black)

    mesh.tube([s * 0.46, -0.42, -0.74], [s * 0.46, -0.35, 0.55], 0.047, navy)
    if (fighter) {
      // Canopy locking rail and latches.
      panel(s * 0.436, -0.356, -0.102, 0.061, 0.048, 1.186, trim)
      for (const z of [-0.62, -0.36, 0.1])
        panel(s * 0.414, -0.35, z, 0.052, 0.067, 0.069, black)
    }
  }
  if (fighter) {
    mesh.tube([0.334, -0.58, -0.19], [0.319, -0.403, -0.16], 0.037, black)
    panel(0.315, -0.396, -0.168, 0.088, 0.074, 0.086, navy)
    panel(0.298, -0.39, -0.121, 0.034, 0.023, 0.013, amber)
    for (const x of [-0.387, -0.325]) panel(x, -0.507, -0.17, 0.057, 0.145, 0.126, black)
    return mesh.vertices
  }
  // Control column and grip.
  mesh.tube([0, -1.06, -0.38], [0, -0.68, -0.34], 0.026, trim)
  mesh.tube([0, -0.7, -0.34], [0, -0.51, -0.31], 0.038, black)
  panel(0, -0.51, -0.31, 0.098, 0.086, 0.088, navy)
  mesh.tube([0, -0.5, -0.27], [0, -0.5, -0.26], 0.018, amber, 12)
  return mesh.vertices
}
