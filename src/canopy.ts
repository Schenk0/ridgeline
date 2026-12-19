import { noise, random, tau } from './noise.ts'

export const standRange = 2850
export const silhouetteRange = 6200

// Each conifer/broadleaf pair stores light and coverage for a bough,
// a full crown, a raised crown and the shared overhead silhouette.
export const leafSize = 256
export const leafLayers = 8

export function treeMesh() {
  const shape = random(71591)
  const vertices: number[] = []
  const indices: number[] = []
  const pixels = new Uint8Array(leafSize ** 2 * leafLayers * 2)
  const speckle = random(75139)
  function dab(view: number, x: number, y: number, r: number, light: number) {
    const n = leafSize
    x *= n
    y *= n
    r = Math.max(0.7, r * n)
    for (let j = Math.max(0, Math.ceil(y - r)); j <= Math.min(n - 1, y + r); j++)
      for (let i = Math.max(0, Math.ceil(x - r)); i <= Math.min(n - 1, x + r); i++) {
        const d = ((i - x) ** 2 + (j - y) ** 2) / (r * r)
        if (d > 1) continue
        const k = 2 * (i + n * (j + n * view))
        pixels[k] = Math.min(255, 255 * light * (1 - 0.39 * d) * (0.76 + 0.41 * speckle()))
        pixels[k + 1] = 255
      }
  }
  // The axis of a spray runs from the trunk at (.5, 0) to its tip at (.5, 1).
  for (const broad of [0, 1]) {
    const twigs = broad ? 19 : 27
    for (let i = 0; i < leafSize; i++) {
      const t = i / leafSize
      dab(broad, 0.5, t, 0.014 * (1 - t), 0.36)
      dab(2 + broad, 0.5, t * (broad ? 0.72 : 0.97), 0.029 * (1 - t), 0.25)
      dab(4 + broad, 0.5, t * (broad ? 0.8 : 0.97), 0.023 * (1 - t), 0.3)
    }
    for (let i = 0; i < twigs; i++) {
      const t = i / twigs
      const root = broad ? 0.09 + t * 0.67 : 0.012 + t * 0.89 + 0.052 * speckle()
      const side = i % 2 ? 1 : -1
      const spread = side * (0.18 + speckle() * 0.224) * (broad ? 1 - t * t : 1 - 0.82 * t)
      const reach = (1 - root) * (broad ? 0.47 + 0.32 * speckle() : 0.12 + 0.28 * speckle())
      const light = 0.52 + 0.4 * speckle()
      for (let j = 0; j < 96; j++) {
        const u = j / 96
        const x = 0.5 + spread * u,
          y = root + reach * u * (1.3 - 0.3 * u)
        dab(broad, x, y, 0.006, 0.31)
        if (broad && u < 0.52) continue
        const r = (broad ? 0.091 : 0.034) * (1.23 - 0.55 * t)
        for (let k = 0; k < 5; k++) {
          const a = speckle() * tau,
            d = speckle() * r
          dab(broad, x + d * Math.cos(a), y + d * Math.sin(a), r * (0.043 + 0.084 * speckle()), light)
        }
      }
    }
  }

  // The two positions share topology, texture coordinates and draw calls.
  // An extra crease down each bough keeps it visible edge-on.
  const sides = 8
  for (let i = 0; i < sides; i++) {
    const a = (i * tau) / sides
    for (const top of [0, 1]) {
      const r = top ? 0.0016 : 0.014,
        x = Math.cos(a) * r,
        z = Math.sin(a) * r
      vertices.push(x, top ? 0.99 : -0.15, z, x * 1.35, top ? 0.77 : -0.15, z * 1.35, i, top, -1)
    }
    const a0 = 2 * i,
      b0 = 2 * ((i + 1) % sides)
    indices.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1)
  }

  for (let i = 0; i < 87; i++) {
    const start = vertices.length / 9
    const t = (i + shape()) / 87
    const angle = 2.4 * i + 0.61 * shape()
    const c = Math.cos(angle),
      s = Math.sin(angle)
    const length = 0.68 + shape() * 0.42,
      rise = shape() - 0.5,
      twist = shape() - 0.5
    const light = 0.69 + 0.34 * t + 0.19 * shape()
    for (const side of [-1, 0, 1])
      for (const end of [0, 1]) {
        for (const broad of [0, 1]) {
          const station = broad ? 0.275 + 0.44 * t : 0.16 + 0.82 * t
          const radius = broad ? 0.36 * Math.sqrt(1 - t ** 3) : 0.26 * (1 - 0.925 * t)
          // Broadleaf limbs grow in lobes, with gaps between the main
          // scaffold branches. Carry their outline into both projections.
          const lobe = Math.cos(5 * angle + 1.8 * t) + 0.6 * Math.sin(3 * angle)
          const axis = radius * length * (broad ? 0.96 + 0.135 * lobe : 1)
          const tip = broad
            ? 0.49 + 0.51 * t + 0.32 * rise * (1 - t)
            : station + axis * (rise * 0.64 + t * 0.82 - 0.05)
          const wing = (broad ? 0.165 : axis * 0.8) * side
          const x = c * axis * end - s * wing,
            z = s * axis * end + c * wing
          const y = (end ? tip : station) + wing * twist - Math.abs(wing) * 0.42
          vertices.push(x, y, z)
          if (side || !end) continue
          // Project the same limb into the side and overhead cutouts.
          for (let k = 0; k < 120; k++) {
            const u = broad ? 0.47 + 0.53 * speckle() : speckle()
            const a = speckle() * tau
            const d = speckle() * (broad ? 0.086 : 0.24 * axis)
            const dx = Math.cos(a) * d,
              dz = Math.sin(a) * d
            const r = 0.004 + speckle() * (broad ? 0.018 : 0.064 * axis)
            const shade = light * (0.59 + 0.33 * speckle())
            const width = broad ? 1.06 : 0.69
            const across = 0.5 + (x * u + dx) / width
            const height = station + (y - station) * u
            const tall = broad ? 1.11 : 1.02
            // Same lift as the detailed branches in firVert. Old pines
            // keep a tuft of needles high on the trunk, savanna trees a fan.
            const lift = 0.48 * (1 - height) * (broad ? 1 : 1 + height)
            dab(2 + broad, across, (height + dz) / tall, r, shade)
            dab(4 + broad, across, (height + lift + 0.6 * dz) / tall, r, shade)
            dab(6 + broad, across, 0.5 + (z * u + dz) / width, r, shade)
          }
        }
        vertices.push(0.5 + 0.5 * side, end, light)
      }
    for (const a of [start, start + 2]) indices.push(a, a + 1, a + 2, a + 1, a + 2, a + 3)
  }
  // Bake patches of light into each whorl. The large lobes survive the
  // canopy mip levels long after individual leaves disappear.
  for (let view = 2; view < leafLayers; view++)
    for (let y = 0; y < leafSize; y++)
      for (let x = 0; x < leafSize; x++) {
        const i = 2 * (x + leafSize * (y + view * leafSize))
        if (!pixels[i + 1]) continue
        const lobe = noise(x, y, 33, view + 21) + 0.53 * noise(x, y, 13, view + 31)
        // The rim sees less sky than the top of the crown.
        const rim = view >= 6 ? ((x / leafSize - 0.5) ** 2 + (y / leafSize - 0.5) ** 2) : 0
        const exposure = 0.93 + 0.61 * lobe + 0.27 * noise(x, y, 6, view + 49) - 1.65 * rim
        pixels[i] = Math.max(0, Math.min(255, pixels[i] * exposure))
        if (lobe < -0.4) pixels[i + 1] = Math.round(255 * Math.max(0, 1.8 + 2 * lobe))
      }
  return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices), pixels }
}
