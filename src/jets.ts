import { Airframe, section, type V } from './airframe.ts'

const shadow: V = [0.034, 0.039, 0.049]
const graphite: V = [0.155, 0.173, 0.194]
const titanium: V = [0.32, 0.34, 0.36]
const glow: V = [1.45, 0.57, 0.23]
const sides = [-1, 1]

const blackbirdHeight = (x: number) => 0.031 - (x - 1) * 0.012
const raptorHeight = (x: number) => 0.177 - 0.0065 * x * x
export const wingtips = {
  blackbird: { x: 8.462, y: blackbirdHeight(8.462), z: 10.353 },
  raptor: { x: 6.796, y: raptorHeight(6.796), z: 3.736 },
}

// Paired chines are part of the fuselage cross section, so the nose
// transitions continuously from a narrow point to the broad delta.
export function blackbird(mesh: Airframe) {
  const skin: V = [0.104, 0.12, 0.143]
  const panel: V = [0.139, 0.154, 0.178]
  const seam: V = [0.065, 0.071, 0.091]
  const red: V = [0.77, 0.127, 0.067]
  const glass: V = [0.11, 0.213, -0.271]
  const stations = [
    // z, half width over chines, half width of spine, crown, keel
    [-17.32, 0.042, 0.026, 0.008, -0.034],
    [-16.82, 0.33, 0.138, 0.146, -0.129],
    [-16.18, 0.617, 0.272, 0.292, -0.221],
    [-15.36, 0.975, 0.462, 0.442, -0.318],
    [-14.14, 1.303, 0.616, 0.586, -0.399],
    [-13.73, 1.38, 0.67, 0.637, -0.424],
    [-12.66, 1.536, 0.738, 0.705, -0.487],
    [-11.46, 1.672, 0.789, 0.852, -0.535],
    [-9.92, 1.763, 0.816, 0.941, -0.592],
    [-8.26, 1.824, 0.841, 0.982, -0.623],
    [-6.19, 1.842, 0.854, 1, -0.646],
    [-2.15, 1.85, 0.866, 1.02, -0.657],
    [1.56, 1.81, 0.881, 1.01, -0.66],
    [5.41, 1.59, 0.881, 0.968, -0.634],
    [9.06, 1.39, 0.846, 0.909, -0.559],
    [11.68, 1.02, 0.76, 0.778, -0.401],
    [12.87, 0.719, 0.614, 0.66, -0.263],
    [13.93, 0.386, 0.34, 0.464, -0.046],
    [14.61, 0.14, 0.12, 0.296, 0.119],
    [14.68, 0.041, 0.034, 0.237, 0.174],
  ]
  mesh.loft(
    stations.map(([z, w, r, top, bottom]) => {
      const y = Math.max(0, (z - 11.6) * 0.066)
      const side = [
        [r * 0.31, top * 0.973],
        [r * 0.593, top * 0.866],
        [r * 0.815, top * 0.673 + y * 0.327],
        [r, top * 0.426 + y * 0.574],
        [r * 0.71 + w * 0.29, top * 0.24 + y * 0.76],
        [w * 0.924, y + (top - y) * 0.062],
        [w, y],
        [w * 0.91, y + (bottom - y) * 0.097],
        [r * 0.954, y + (bottom - y) * 0.745],
        [r * 0.54, y + (bottom - y) * 0.955],
      ]
      return section(z, side)
    }),
    (i, j) => {
      const edge = Math.min(j, 18 - j)
      if (i === 4) return graphite
      if (edge === 5 || edge === 6) return panel
      return edge === 4 ? [0.123, 0.14, 0.163] : skin
    },
  )
  mesh.tube([0, 0, -18.31], [0, 0, -17.2], 0.023, graphite)
  // Two flush, individually framed cockpits.
  const cockpit = [
    [-13.84, 0.566, 0.153, 0.102],
    [-13.44, 0.656, 0.363, 0.287],
    [-13.32, 0.67, 0.438, 0.339],
    [-12.99, 0.701, 0.492, 0.463],
    [-12.882, 0.711, 0.501, 0.481],
    [-12.18, 0.746, 0.511, 0.465],
    [-12.05, 0.757, 0.505, 0.439],
    [-11.63, 0.812, 0.482, 0.382],
    [-11.41, 0.84, 0.467, 0.345],
    [-11.01, 0.875, 0.451, 0.297],
    [-10.875, 0.887, 0.447, 0.27],
    [-10.27, 0.894, 0.37, 0.148],
    [-9.77, 0.91, 0.24, 0.046],
  ]
  mesh.loft(
    cockpit.map(([z, y, w, h]) => [
      [-w, y - 0.104, z],
      [-w * 0.92, y + h * 0.497, z],
      [-w * 0.48, y + h * 0.93, z],
      [-w * 0.29, y + h, z],
      [w * 0.29, y + h, z],
      [w * 0.48, y + h * 0.93, z],
      [w * 0.92, y + h * 0.497, z],
      [w, y - 0.104, z],
    ]),
    (i, j) => {
      if (i === 1 || i === 3 || i === 5 || i === 7 || i === 9) return graphite
      if (
        (i === 0 || i === 2 || i === 4 || i === 8) &&
        (j === 1 || j === 5 || (i === 2 && j === 3))
      )
        return glass
      return skin
    },
    skin,
    skin,
    false,
  )
  for (const s of sides) {
    const x = s * 4.27
    const wing = [
      [0.91, -3.69, 12.67, 0.67],
      [1.53, -2.62, 12.566, 0.62],
      [1.82, -2.12, 12.51, 0.585],
      [1.86, -2.05, 12.503, 0.581],
      [2.12, -1.59, 12.456, 0.534],
      [3.32, 0.54, 12.24, 0.354],
      [3.46, 0.79, 10.48, 0.346],
      [4.27, 2.218, 10.25, 0.336],
      [5.075, 3.65, 10.48, 0.325],
      [5.21, 3.892, 11.91, 0.307],
      [5.27, 4.0, 11.884, 0.3],
      [7.77, 8.52, 11.212, 0.185],
      [8.143, 9.206, 11.103, 0.158],
      [8.294, 9.535, 10.965, 0.143],
      [8.406, 9.834, 10.757, 0.128],
      [8.45, 10.037, 10.524, 0.093],
      [wingtips.blackbird.x, 10.201, wingtips.blackbird.z, 0.067],
    ]
    mesh.foil(
      wing.map(([u, front, back, h]) => [s * u, blackbirdHeight(u), front, back, h]),
      (i, j) => {
        if ((i === 2 || i === 9) && (j === 2 || j === 3)) return red
        if (j === 4 || j === 7) return seam
        if (j < 2 || j === 6 || j === 12) return graphite
        return j === 5 ? panel : skin
      },
      false,
      {
        surface: s < 0 ? 'left' : 'right',
        spans: [
          [0, 5],
          [9, 13],
        ],
      },
    )
    // Recessed inlet, projecting spike and a fluted exhaust with a dark bore.
    mesh.hull(
      x,
      [
        [0.69, 0.116, 0.667, 0.667],
        [0.032, 0.116, 0.73, 0.73],
        [-0.008, 0.116, 0.773, 0.773],
        [0.074, 0.116, 0.819, 0.819],
        [0.52, 0.118, 0.864, 0.864],
        [1.62, 0.127, 0.911, 0.911],
        [1.706, 0.127, 0.911, 0.911],
        [4.58, 0.15, 0.955, 0.955],
        [4.664, 0.15, 0.956, 0.956],
        [8.13, 0.185, 0.951, 0.951],
        [9.641, 0.18, 0.91, 0.91],
        [9.739, 0.18, 0.91, 0.91],
        [10.26, 0.17, 0.895, 0.895],
        [10.5, 0.17, 0.874, 0.874],
        [10.64, 0.17, 0.879, 0.879],
        [10.72, 0.17, 0.872, 0.872],
        [11.515, 0.17, 0.766, 0.766],
        [11.512, 0.17, 0.688, 0.688],
        [11.197, 0.17, 0.592, 0.592],
        [11.139, 0.17, 0.527, 0.527],
      ],
      (i, j) => {
        if (i === 0 || i === 17) return shadow
        if (i === 1 || i === 13 || i === 16) return titanium
        if (i === 5 || i === 7 || i === 10 || i === 12 || i === 14) return seam
        if (i === 15) return j % 2 ? graphite : panel
        if (i === 18) return glow
        return i === 2 || i === 11 ? graphite : skin
      },
      40,
      shadow,
      shadow,
    )
    mesh.hull(
      x,
      [
        [-1.535, 0.116, 0.018, 0.018],
        [0.027, 0.116, 0.445, 0.445],
        [0.737, 0.116, 0.543, 0.543],
      ],
      (i) => (i ? seam : graphite),
      28,
    )
    mesh.hinge('rudder', [x, 0.836, 9.1], [-s * 0.662, 2.814, 0]).foil(
      [
        [x, 0.836, 6.23, 11.11, 0.29],
        [s * 4.156, 1.32, 6.695, 11.46, 0.268],
        [s * 3.67, 3.38, 8.64, 10.97, 0.138],
        [s * 3.631, 3.552, 8.805, 10.93, 0.121],
        [s * 3.608, 3.65, 8.994, 10.88, 0.108],
      ],
      (i, j) => (i === 3 ? graphite : j === 4 ? seam : j === 5 ? panel : skin),
      true,
    )
  }
}

export function raptor(mesh: Airframe) {
  const skin: V = [0.53, 0.555, 0.576]
  const panel: V = [0.425, 0.452, 0.481]
  const edge: V = [0.661, 0.676, 0.687]
  const seam: V = [0.246, 0.28, 0.317]
  const canopy: V = [0.19, 0.107, -0.028]
  const radome: V = [0.534, 0.547, 0.556]
  // Broad, flattened shoulders above a bevelled belly, narrowing between
  // the intakes and widening again into the wing roots.
  const stations = [
    // z, half width, chine height, crown, keel, belly width
    [-10.01, 0.026, -0.175, -0.159, -0.192, 0.016],
    [-9.82, 0.15, -0.158, -0.073, -0.25, 0.096],
    [-9.47, 0.337, -0.136, 0.069, -0.337, 0.199],
    [-8.93, 0.546, -0.097, 0.213, -0.453, 0.336],
    [-8.19, 0.716, -0.04, 0.332, -0.557, 0.477],
    [-8.01, 0.739, -0.024, 0.36, -0.59, 0.492],
    [-7.968, 0.746, -0.021, 0.375, -0.602, 0.497],
    [-7.34, 0.807, 0.012, 0.472, -0.668, 0.54],
    [-6.46, 0.863, 0.069, 0.589, -0.73, 0.568],
    [-5.37, 0.884, 0.143, 0.746, -0.791, 0.537],
    [-4.96, 1.305, 0.167, 0.87, -0.827, 0.361],
    [-4.32, 1.971, 0.193, 0.97, -0.854, 0.214],
    [-3.38, 2.073, 0.203, 0.961, -0.89, 0.296],
    [-2.32, 2.168, 0.205, 0.917, -0.934, 0.84],
    [-1.57, 2.233, 0.19, 0.852, -0.946, 1.552],
    [-0.94, 2.42, 0.18, 0.791, -0.932, 1.647, 0.095],
    [0.42, 2.454, 0.157, 0.729, -0.888, 1.729, 0.227],
    [1.32, 2.394, 0.138, 0.694, -0.842, 1.735, 0.289],
    [2.26, 2.18, 0.13, 0.669, -0.779, 1.705, 0.315],
    [3.32, 2.056, 0.121, 0.634, -0.693, 1.655, 0.317],
    [4.67, 1.993, 0.114, 0.511, -0.63, 1.625, 0.394],
    [5.52, 1.902, 0.108, 0.397, -0.578, 1.653, 0.435],
    [6.067, 1.861, 0.08, 0.322, -0.512, 1.718, 0.42],
    [6.41, 1.81, 0.062, 0.27, -0.422, 1.722, 0.345],
  ]
  // Raise two shoulders out of the same skin, leaving a channel between
  // them as the centreline tapers down to the tail.
  mesh.loft(
    stations.map(([z, w, y, top, bottom, b, rise = 0]) => {
      const h = top - y,
        lip = z >= -4.96 && z <= -2.32
      return section(z, [
        [w * 0.092, top - h * 0.009],
        [w * 0.186, top - h * 0.042 + rise * 0.35],
        [w * 0.326, top - h * 0.126 + rise * 0.794],
        [w * 0.481, top - h * 0.233 + rise * 1.16],
        [w * 0.579, top - h * 0.315 + rise * 1.27],
        [w * 0.701, top - h * 0.514 + rise * 1.244],
        [w * 0.806, y + h * 0.273 + rise * 1.06],
        [w * 0.918, y + h * 0.124 + rise * 0.567],
        [w * 0.994, y + h * 0.037],
        [w, y],
        [lip ? b + (w - b) * 0.284 : w * 0.954, y - h * (lip ? 0.095 : 0.158)],
        [b + (w - b) * 0.121, bottom + (y - bottom) * 0.142],
        [b, bottom + (y - bottom) * 0.047],
        [b * 0.572, bottom],
        [b * 0.214, bottom + rise * 0.31],
      ])
    }),
    (i, j) => {
      if (i < 5) return radome
      if (i === 5) return seam
      const e = Math.min(j, 28 - j)
      if (e === 8 || e === 9) return edge
      if (e >= 10) return panel
      return skin
    },
    radome,
    skin,
  )
  // A low polygonal sill and a continuous amber bubble. The lower rail
  // rises toward the rear, where the glazing blends into the spine.
  const hood = [
    [-7.596, 0.449, 0.047, 0.044],
    [-7.383, 0.492, 0.324, 0.178],
    [-7.26, 0.513, 0.397, 0.248],
    [-6.91, 0.558, 0.469, 0.404],
    [-6.416, 0.603, 0.529, 0.575],
    [-5.94, 0.665, 0.549, 0.661],
    [-5.543, 0.709, 0.55, 0.666],
    [-5.13, 0.77, 0.527, 0.589],
    [-4.791, 0.802, 0.483, 0.476],
    [-4.526, 0.874, 0.413, 0.321],
    [-4.374, 0.906, 0.336, 0.224],
    [-4.166, 0.93, 0.196, 0.118],
    [-4.051, 0.94, 0.068, 0.054],
  ]
  mesh.loft(
    hood.map(([z, y, w, h]) =>
      section(z, [
        [w * 0.137, y + h * 0.993],
        [w * 0.355, y + h * 0.945],
        [w * 0.566, y + h * 0.83],
        [w * 0.755, y + h * 0.659],
        [w * 0.887, y + h * 0.454],
        [w * 0.967, y + h * 0.218],
        [w, y + h * 0.031],
        [w * 1.039, y - 0.012],
        [w * 1.139, y - 0.139],
        [w * 0.88, y - 0.249],
      ]),
    ),
    (i, j) => {
      const e = Math.min(j, 18 - j)
      if (e >= 7 || i === 0 || i === 11) return panel
      return e === 6 || i === 1 || i === 10 ? graphite : canopy
    },
    skin,
    skin,
  )
  mesh.loft(
    [
      [5.56, 0.247, 0.362],
      [6.682, 0.161, 0.247],
      [7.698, 0.088, 0.15],
      [7.875, 0.024, 0.044],
    ].map(([z, w, h]) =>
      section(z, [
        [w * 0.43, 0.065 + h],
        [w, 0.065],
        [w * 0.4, 0.065 - h],
      ]),
    ),
    edge,
  )
  for (const s of sides) {
    // Swept trapezoidal intake lips with recessed, closed throats.
    const inlet = [
      [0.91, 0.142],
      [1.776, 0.084],
      [1.929, 0.011],
      [1.426, -0.793],
      [1.31, -0.851],
      [0.377, -0.787],
      [0.324, -0.688],
      [0.836, 0.094],
    ]
    const duct = [
      // longitudinal position, centre, scale, sweep
      [-3.43, 1.093, -0.353, 0.76, 0.32],
      [-4.31, 1.113, -0.356, 0.87, 0.94],
      [-4.35, 1.113, -0.356, 0.941, 0.97],
      [-4.303, 1.113, -0.356, 1, 1],
      [-3.963, 1.14, -0.342, 1.049, 0.942],
      [-2.241, 1.16, -0.295, 1.116, 0.38],
      [0.71, 1.185, -0.218, 1.146, 0],
      [3.144, 1.102, -0.133, 1, 0],
    ]
    mesh.loft(
      duct.map(([z, cx, cy, k, sweep]) =>
        inlet.map(([x, y]): V => [
          s * (cx + (x - 1.113) * k),
          cy + (y + 0.356) * k,
          z + sweep * (0.155 - y) * 0.77,
        ]),
      ),
      (i) => (i === 0 ? shadow : i === 1 ? seam : i < 4 ? edge : skin),
      shadow,
      skin,
      false,
    )
    // Overlapping chevrons around a deep rectangular opening. Each row
    // sweeps to its own apex so the ramp remains visible from behind.
    const nozzle = [
      // z, half width, height, crown, sweep
      [5.723, 0.879, 0.289, 0.478, 0.226],
      [5.98, 0.867, 0.288, 0.435, 0.107],
      [6.498, 0.857, 0.305, 0.371, -0.235],
      [6.559, 0.854, 0.31, 0.351, -0.232],
      [6.742, 0.826, 0.324, 0.228, -0.159],
      [6.81, 0.821, 0.33, 0.213, -0.155],
      [6.923, 0.799, 0.352, 0.136, 0.116],
      [6.998, 0.793, 0.352, 0.143, 0.116],
      [7.346, 0.756, 0.326, 0.032, 0.331],
      [7.377, 0.748, 0.336, 0.031, 0.339],
      [7.412, 0.737, 0.311, 0.019, 0.338],
      [7.397, 0.681, 0.237, 0.013, 0.342],
      [6.961, 0.633, 0.185, 0.021, 0.206],
      [6.852, 0.611, 0.169, 0.02, 0.093],
    ]
    const ramp = [-1, -0.923, -0.731, -0.49, -0.246, 0, 0.246, 0.49, 0.731, 0.923, 1]
    mesh.loft(
      nozzle.map(([z, w, h, crown, sweep]) => {
        const surface = (k: number, side: number): V => [
          s * (0.933 + 0.919 * w * k),
          0.061 + side * (h + crown * (1 - k * k)),
          z + sweep * (1 - Math.abs(k)),
        ]
        return [...ramp.map((k) => surface(k, 1)), ...ramp.map((k) => surface(k, -1)).reverse()]
      }),
      (i, j) => {
        if (i < 2) return skin
        if (i === 2 || i === 4 || i === 6) return graphite
        if (i === 8 || i === 10) return titanium
        if (i === 11 || j === 10 || j === 21) return shadow
        if (i === 12) return glow
        if (i === 3) return panel
        return j % 2 ? [0.294, 0.282, 0.277] : [0.34, 0.329, 0.32]
      },
      panel,
      shadow,
      false,
    )

    // The thin side fairing closes the transition between the tail root,
    // the stabilator pivot and the outside of the exhaust.
    const fairing = [
      [3.218, 1.699, 0.261, 0.349, 0.377],
      [4.651, 1.747, 0.265, 0.359, 0.439],
      [5.92, 1.795, 0.178, 0.281, 0.466],
      [6.68, 1.79, 0.139, 0.227, 0.39],
      [7.336, 1.757, 0.089, 0.215, 0.302],
      [7.954, 1.756, 0.047, 0.165, 0.218],
      [8.082, 1.763, 0.042, 0.082, 0.129],
    ]
    mesh.loft(
      fairing.map(([z, x, y, w, h]) => [
        [s * (x - w), y + h * 0.51, z],
        [s * (x - w * 0.25), y + h, z],
        [s * (x + w * 0.403), y + h * 0.714, z],
        [s * (x + w), y, z],
        [s * (x + w * 0.438), y - h * 0.816, z],
        [s * (x - w), y - h, z],
      ]),
      (i, j) => (j === 5 ? graphite : i === 5 ? edge : panel),
    )
    // The leading edge runs straight to the tip. Only the trailing corner is clipped.
    const wing = [
      // span, trailing edge, thickness
      [1.68, 5.641, 0.638],
      [2.217, 5.596, 0.493],
      [2.718, 5.43, 0.439],
      [4.288, 4.957, 0.329],
      [6.04, 4.416, 0.227],
      [wingtips.raptor.x, wingtips.raptor.z, 0.123],
    ]
    mesh.foil(
      wing.map(([u, back, h]) => [s * u, raptorHeight(u), 0.9 * u - 3.55, back, h]),
      (_, j) => (j === 0 || j === 12 || j === 7 ? edge : j >= 8 ? panel : skin),
      false,
      { surface: s < 0 ? 'left' : 'right', spans: [[2, 4]] },
    )
    // The stabilators leave a visible gap behind the main wing.
    mesh.hinge('elevator', [0, 0.1, 6.85], [-1, 0, 0]).foil(
      [
        [s * 1.752, 0.103, 5.883, 7.956, 0.317],
        [s * 1.847, 0.097, 5.802, 8.073, 0.31],
        [s * 2.821, 0.079, 5.519, 9.033, 0.268],
        [s * 3.085, 0.067, 5.44, 8.947, 0.253],
        [s * 4.449, 0.044, 6.905, 8.486, 0.136],
      ],
      (_, j) => (j === 0 || j === 7 || j === 12 ? edge : skin),
    )
    mesh.foil(
      [
        [s * 1.335, 0.324, 2.292, 7.385, 0.475],
        [s * 1.593, 0.813, 2.598, 7.311, 0.392],
        [s * 1.738, 1.03, 2.774, 7.258, 0.37],
        [s * 2.936, 3.194, 4.49, 6.081, 0.162],
        [s * 3.026, 3.348, 4.616, 5.996, 0.149],
        [s * 3.068, 3.431, 4.685, 5.957, 0.129],
      ],
      (i, j) => (i === 4 ? seam : i === 3 || j <= 1 || j === 12 || j === 6 ? edge : skin),
      true,
      { surface: 'rudder', spans: [[1, 5]] },
    )
  }
}
