import { Airframe, circle, section, type V } from './airframe.ts'
import { smooth } from './noise.ts'

const shadow: V = [0.034, 0.039, 0.049]
const graphite: V = [0.155, 0.173, 0.194]
const titanium: V = [0.32, 0.34, 0.36]
const glow: V = [1.45, 0.57, 0.23]
const sides = [-1, 1]

const blackbirdHeight = (x: number) => 0.031 - (x - 1) * 0.012
const raptorHeight = (x: number) => 0.177 - 0.0065 * x * x
export const wingtips = {
  spirit: { x: 26.2, y: 0, z: 6.6 },
  blackbird: { x: 8.462, y: blackbirdHeight(8.462), z: 10.768 },
  raptor: { x: 6.796, y: raptorHeight(6.796), z: 3.736 },
}

// The chines form one continuous edge from the nose to the delta. The
// shoulders roll into that edge, leaving a narrow raised spine between them.
export function blackbird(mesh: Airframe) {
  const skin: V = [0.105, 0.111, 0.12]
  const panel: V = [0.13, 0.136, 0.148]
  const seam: V = [0.055, 0.058, 0.066]
  const glass: V = [0.085, 0.12, -0.164]
  const stations = [
    // z, chine width, shoulder width, crown, keel, chine height
    [-17.32, 0.053, 0.034, 0.008, -0.064, -0.03],
    [-17.03, 0.219, 0.108, 0.092, -0.15, -0.027],
    [-16.59, 0.446, 0.214, 0.201, -0.238, -0.018],
    [-16.04, 0.698, 0.318, 0.312, -0.327, -0.009],
    [-15.29, 0.987, 0.443, 0.449, -0.409],
    [-14.45, 1.235, 0.554, 0.57, -0.491],
    [-13.84, 1.377, 0.62, 0.652, -0.518],
    [-13.06, 1.507, 0.69, 0.743, -0.55],
    [-12.29, 1.603, 0.74, 0.805, -0.579],
    [-11.4, 1.694, 0.8, 0.89, -0.606],
    [-10.36, 1.774, 0.836, 0.973, -0.626],
    [-9.13, 1.837, 0.86, 1.06, -0.641],
    [-8, 1.867, 0.866, 1.103, -0.649],
    [-5.62, 1.87, 0.87, 1.105, -0.655],
    [-1.72, 1.87, 0.87, 1.105, -0.66],
    [1.32, 1.85, 0.87, 1.104, -0.654],
    [5.82, 1.76, 0.87, 1.096, -0.625],
    [8.52, 1.55, 0.869, 1.068, -0.572],
    [10.47, 1.26, 0.84, 0.999, -0.483],
    [11.77, 1.075, 0.769, 0.906, -0.332, 0.036],
    [12.69, 0.85, 0.684, 0.815, -0.144, 0.109],
    [13.52, 0.63, 0.539, 0.709, 0.015, 0.219],
    [14.23, 0.366, 0.31, 0.593, 0.181, 0.327],
    [14.68, 0.14, 0.117, 0.498, 0.344, 0.418],
  ]
  mesh.loft(
    stations.map(([z, w, r, top, bottom, y = 0]) => {
      const h = top - y,
        d = y - bottom
      return section(z, [
        [r * 0.13, y + h * 0.993],
        [r * 0.33, y + h * 0.954],
        [r * 0.51, y + h * 0.88],
        [r * 0.67, y + h * 0.78],
        [r * 0.82, y + h * 0.639],
        [r, y + h * 0.451],
        [r + (w - r) * 0.18, y + h * 0.296],
        [r + (w - r) * 0.4, y + h * 0.168],
        [r + (w - r) * 0.68, y + h * 0.083],
        [r + (w - r) * 0.94, y + h * 0.032],
        [w, y],
        [w * 0.964, y - d * 0.069],
        [w * 0.78, y - d * 0.365],
        [w * 0.55, y - d * 0.704],
        [w * 0.32, y - d * 0.908],
        [w * 0.12, y - d * 0.989],
      ])
    }),
    (_, j) => (j === 9 || j === 21 ? panel : skin),
  )
  mesh.hull(
    0,
    [
      [-18.31, -0.03, 0.008, 0.008],
      [-17.24, -0.03, 0.036, 0.036],
    ],
    graphite,
    10,
  )

  // The windscreen panes meet at a central knife edge. Sweep the lower
  // corners forward to rake the side windows back into the roof.
  const cockpit = [
    // z at roof, width, sill, ridge, glass, sill offset
    [-13.83, 0.049, 0.59, 0.683, 0, 0],
    [-13.59, 0.142, 0.63, 0.784, 1, -0.055],
    [-13.11, 0.409, 0.692, 1.146, 0, -0.21],
    [-13.026, 0.457, 0.696, 1.189, 1, -0.211],
    [-12.38, 0.514, 0.731, 1.245, 0, -0.177],
    [-12.19, 0.52, 0.751, 1.247, 0, -0.13],
    [-11.58, 0.491, 0.796, 1.248, 0, -0.07],
    [-11.35, 0.456, 0.847, 1.249, 1, -0.173],
    [-10.848, 0.436, 0.883, 1.245, 0, -0.065],
    [-10.644, 0.409, 0.907, 1.231, 0, -0.095],
    [-10.226, 0.371, 0.934, 1.18, 0, 0],
    [-9.51, 0.264, 0.975, 1.041, 0, 0],
  ]
  mesh.loft(
    cockpit.map(([z, w, y, top, , rake], i) => {
      const h = top - y,
        front = i <= 2
      const ring = section(z, [
        [Math.min(0.022, w * 0.07), top],
        [w * (front ? 0.12 : 0.39), top - h * 0.076],
        [w * (front ? 0.144 : 0.434), top - h * 0.146],
        [w * 0.951, y + h * 0.115],
        [w, y],
        [w * 1.04, y - 0.202],
      ])
      for (const p of ring) if (p[1] < y + h * 0.2) p[2] += rake
      return ring
    }),
    (i, j) => {
      const edge = Math.min(j, 10 - j)
      if (edge === 2 && cockpit[i][4]) return glass
      return edge === 1 || edge === 3 ? seam : skin
    },
    skin,
    skin,
    false,
  )

  for (const s of sides) {
    const x = s * 4.27
    const surface = s < 0 ? 'left' : 'right'
    const wingPaint = (_: number, j: number) =>
      j === 4 || j === 7 ? seam : j === 0 || j === 12 ? panel : skin
    // Separate panels end inside the nacelle, keeping the intake and
    // exhaust clear. The elevons hinge along straight lines across the span.
    mesh.foil(
      [
        [0.7, -2.02, 12.73, 0.59],
        [0.93, -1.96, 12.68, 0.55],
        [1.87, -1.72, 12.48, 0.417],
        [2.67, -0.23, 12.31, 0.356],
        [3.15, 0.66, 12.2, 0.328],
        [3.36, 1.06, 11.31, 0.337],
        [3.52, 1.36, 10.46, 0.342],
        [3.86, 2, 10.43, 0.349],
      ].map(([u, front, back, h]) => [s * u, blackbirdHeight(u), front, back, h]),
      wingPaint,
      false,
      { surface, spans: [[1, 4]], hingeZ: 10.55 },
    )
    // A long scallop fans out from each intake before the straight sweep.
    mesh.foil(
      [
        [4.67, 1.6, 10.42, 0.32],
        [4.98, 1.08, 10.49, 0.31],
        [5.03, 0.62, 10.52, 0.305],
        [5.18, 0.91, 11.46, 0.298],
        [5.31, 1.224, 12.035, 0.29],
        [5.531, 1.85, 11.981, 0.27],
        [5.734, 2.58, 11.931, 0.251],
        [5.905, 3.404, 11.889, 0.23],
        [6.031, 4.31, 11.858, 0.215],
        [6.105, 5.176, 11.84, 0.209],
        [6.134, 5.803, 11.833, 0.205],
        [6.14, 6.145, 11.831, 0.2],
        [7.782, 9.223, 11.43, 0.15],
        [8.11, 9.838, 11.35, 0.138],
        [8.289, 10.173, 11.201, 0.12],
        [8.394, 10.402, 11.043, 0.105],
        [8.445, 10.559, 10.888, 0.086],
        [wingtips.blackbird.x, 10.682, wingtips.blackbird.z, 0.058],
      ].map(([u, front, back, h]) => [s * u, blackbirdHeight(u), front, back, h]),
      wingPaint,
      false,
      { surface, spans: [[4, 12]], hingeZ: 10.86 },
    )
    // The intake lip leans forward at the top. Turn the skin back
    // inside at each end for a dark inlet and a deep, ribbed nozzle.
    const nacelle = [
      // z, centre height, radius, inlet rake
      [1.01, 0.101, 0.698, 0.04],
      [0.222, 0.091, 0.741, 0.11],
      [0.168, 0.091, 0.79, 0.125],
      [0.202, 0.091, 0.819, 0.125],
      [0.97, 0.138, 0.861, 0.088],
      [2.28, 0.18, 0.92, 0.04],
      [4.85, 0.236, 0.982],
      [7.6, 0.285, 0.995],
      [9.47, 0.314, 0.974],
      [10.22, 0.326, 0.954],
      [10.49, 0.326, 0.93],
      [10.53, 0.326, 0.946],
      [10.61, 0.326, 0.946],
      [10.66, 0.326, 0.919],
      [11.71, 0.326, 0.788],
      [11.73, 0.326, 0.735],
      [11.07, 0.326, 0.634],
      [10.99, 0.326, 0.596],
      [10.72, 0.326, 0.575],
    ]
    mesh.loft(
      nacelle.map(([z, y, r, rake = 0]) =>
        circle(48, (c, a) => [x + r * c, y + r * a, z - rake * a]),
      ),
      (i, j) => {
        if (i === 0 || i === 17) return shadow
        if (i === 1 || i === 10 || i === 14) return titanium
        if (i === 2 || i === 11) return graphite
        if (i === 12) return seam
        if (i === 13) return j % 2 ? [0.254, 0.231, 0.214] : graphite
        if (i === 15) return j % 2 ? seam : shadow
        if (i === 16) return glow
        return skin
      },
      shadow,
      shadow,
    )
    mesh.hull(
      x,
      [
        [-1.32, 0.077, 0.009, 0.009],
        [0.176, 0.094, 0.469, 0.469],
        [0.61, 0.101, 0.575, 0.575],
        [1.064, 0.11, 0.608, 0.608],
      ],
      (i) => (i === 0 ? panel : seam),
      32,
    )
    // A fixed fairing carries each all-moving, inward-canted fin.
    mesh.foil(
      [
        [x, 0.946, 6.56, 11.46, 0.375],
        [s * 4.2, 1.328, 7.18, 11.89, 0.318],
        [s * 4.167, 1.47, 7.31, 11.834, 0.29],
      ],
      skin,
      true,
    )
    mesh.hinge('rudder', [s * 4.167, 1.47, 10.1], [-s * 0.25, 1, 0]).foil(
      [
        [s * 4.167, 1.461, 7.31, 11.834, 0.288],
        [s * 4.158, 1.497, 7.34, 11.827, 0.287],
        [s * 3.65, 3.53, 9.11, 11.42, 0.136],
        [s * 3.624, 3.632, 9.212, 11.4, 0.126],
        [s * 3.617, 3.66, 9.483, 11.22, 0.119],
      ],
      (i) => (i === 0 ? seam : skin),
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

// Sculpt the cockpit and belly into the wing so the light rolls continuously
// over the shoulders, including when viewed almost edge-on from behind.
export function spirit(mesh: Airframe) {
  const skin: V = [0.19, 0.21, 0.237]
  const edge: V = [0.16, 0.18, 0.207]
  const seam: V = [0.068, 0.075, 0.092]
  const tip = wingtips.spirit

  // Each cross section runs from the leading edge to the hinge and back.
  // Stop short of the trailing edge even on the fixed panels at the tips.
  function wing(x: number, aft: number, h: number, flap: number) {
    const front = 0.655 * Math.abs(x) - 10.6
    const hinge = aft - flap
    const crown = 1 - smooth(0.35, 2.92, Math.abs(x))
    const belly = 1 - smooth(1.25, 4.1, Math.abs(x))
    const ring = [
      [0, 0], [0.022, 0.16], [0.06, 0.24], [0.1, 0.3],
      [0.14, 0.35], [0.18, 0.39], [0.22, 0.42], [0.26, 0.45],
      [0.32, 0.48], [0.41, 0.5], [0.56, 0.49], [0.72, 0.41],
      [0.87, 0.32], [1, 0.21], [1, -0.15], [0.78, -0.23],
      [0.5, -0.32], [0.26, -0.34], [0.1, -0.26], [0.022, -0.12],
    ].map(([t, height]): V => {
      const z = front + (hinge - front) * t
      const rise = 1.52 * crown * smooth(-9.8, -6.8, z) * (1 - smooth(-6.3, 7.6, z))
      const keel = 0.55 * belly * smooth(-10.6, -6, z) * (1 - smooth(-1, 7, z))
      return [x, h * height + (height > 0 ? rise : -keel) * smooth(0, 0.09, t), z]
    })
    return { ring, hinge, aft, h, x }
  }
  const rings: V[][] = []
  for (const s of sides) {
    const center = [
      wing(0, 8.05, 2, 1.76),
      ...[0.45, 0.9, 1.25, 1.6, 2, 2.45, 2.95, 3.5, 4].map((x) =>
        wing(s * x, 8.05 - 0.65 * x, 2 - 0.04 * x, 1.76 - 0.18 * x),
      ),
      wing(s * 5.4, 6.36, 1.73, 1.25),
      wing(s * 6.8, 7.27, 1.5, 1.45),
      wing(s * 7.2, 7.01, 1.42, 1.4),
    ]
    const root = center.at(-1)!
    const bend = wing(s * 13.1, 3.175, 0.89, 1.4)
    const split = wing(s * 17.1, 5.775, 0.72, 1.4)
    const end = wing(s * 22.2, 9.09, 0.56, 1.4)
    const cap = wing(s * tip.x, tip.z, 0.075, 0.02)
    // Share the centerline normals across the two halves.
    const half = [...center, bend, split, end, cap].map((p) => p.ring)
    rings.push(...(s < 0 ? half.reverse() : half.slice(1)))

    type Panel = typeof root
    function trailing(p: Panel, leaf = 0): V[] {
      const { x, h, hinge, aft } = p
      const top = leaf < 0 ? 0 : 1
      const bottom = leaf > 0 ? 0 : 1
      return [
        [x, top * p.ring[13][1], hinge],
        [x, top * h * 0.045, aft],
        [x, -bottom * h * 0.045, aft],
        [x, bottom * p.ring[14][1], hinge],
      ]
    }
    mesh.loft(center.map((p) => trailing(p)), skin)
    mesh.loft([trailing(end), trailing(cap)], edge)

    // The two leaves of each drag rudder pivot in opposite directions.
    function flap(a: Panel, b: Panel, leaf: -1 | 0 | 1) {
      const elevon = s < 0 ? 'left' : 'right'
      const brake = s < 0 ? 'leftBrake' : 'rightBrake'
      const sign = leaf < 0 ? s : -s
      const axis: V = [sign * (b.x - a.x), 0, sign * (b.hinge - a.hinge)]
      const part = mesh.hinge(leaf ? brake : elevon, [a.x, 0, a.hinge], axis)
      part.loft(
        [trailing(a, leaf), trailing(b, leaf)],
        (_, j) => (j === 1 || j === 3 ? seam : skin),
        seam,
        seam,
      )
    }
    flap(root, bend, 0)
    flap(bend, split, 0)
    flap(split, end, 1)
    flap(split, end, -1)

    // Sweep the intake lip into a shallow double scallop. The aft opening
    // narrows toward the notch between the two inner points.
    mesh.loft(
      [
        // z, half width, crown, base, scallop
        [-4.47, 1.31, 1.47, 0.67, 0.41],
        [-4.35, 1.39, 1.55, 0.6, 0.41],
        [-3.6, 1.61, 1.69, 0.54, 0.13],
        [-2.48, 1.98, 1.75, 0.62, 0],
        [-0.5, 2.15, 1.7, 0.53, 0],
        [1.73, 2.08, 1.51, 0.44, 0],
        [2.83, 1.66, 1.28, 0.19, 0],
        [3.55, 1.43, 1.15, 0.15, -0.77],
      ].map(([z, w, top, y, depth]) =>
        section(z, [
          [0.03, top - 0.027],
          [0.37 * w, top],
          [0.59 * w, top - 0.1],
          [0.76 * w, top - 0.34],
          [w, y],
        ]).map(([x, h]): V => {
          const u = Math.abs(x) / w
          const rake = depth < 0 ? u : Math.abs(2 * u - 1)
          return [s * 4 + x, h, z + depth * rake]
        }),
      ),
      (i) => (i === 0 ? edge : skin),
      shadow,
      shadow,
    )
  }
  mesh.loft(rings, (_, j) => (j === 13 ? seam : j === 0 || j === 19 ? edge : skin))
}
