// The first two rings have a midpoint on each end for the hexagonal
// tanks and parasols. The last two form a setback, or meet at a ridge.
// prettier-ignore
const buildingMesh = new Uint8Array([
  0,6,1, 1,6,7, 1,7,2, 2,7,8, 2,8,3, 3,8,9,
  3,9,4, 4,9,10, 4,10,5, 5,10,11, 5,11,0, 0,11,6,
  6,12,7, 7,12,13, 7,13,8, 8,13,9, 9,13,14,
  9,14,10, 10,14,15, 10,15,11, 11,15,6, 6,15,12,
  12,16,13, 13,16,17, 13,17,14, 14,17,18,
  14,18,15, 15,18,19, 15,19,12, 12,19,16,
  16,19,17, 17,19,18,
])

// Local to the lookout terrace. The road approaches the gate from -X.
// Keep the small stones on the parapet out of foundations and distant lots.
type FortPart = [x: number, z: number, a: number, b: number, height: number, style: number]
export const fort: FortPart[] = [
  [-42, 0, 4, 6, 14, 4.05],
  [9, 0, 12, 13, 39, 4.15],
  [21, 10, 5, 5, 45, 4.2],
]
export const battlements: FortPart[] = []
for (const side of [-1, 1]) {
  for (const z of [-42, 42]) fort.push([42 * side, z, 8, 8, 29, 4.1])
  fort.push([-44, 11 * side, 6, 5, 23, 4.1])
  for (const x of [-24, 0, 24]) fort.push([x, 42 * side, 12, 3, 10, 4])
  fort.push([-42, 25 * side, 3, 10, 10, 4], [42, 24 * side, 3, 12, 10, 4])
  for (let u = -32; u <= 32; u += 4) {
    battlements.push([u, 43.5 * side, 1.15, 1, 11.7, 4.02])
    if (side > 0 || Math.abs(u) > 16) battlements.push([43.5 * side, u, 1, 1.15, 11.7, 4.02])
  }
}
fort.push([42, 0, 3, 12, 10, 4])

// Upper half-width, half-depth, lateral offset and terrace height, in metres.
// Use the same profile for the instance buffer and aircraft collision.
export function roofProfile(
  a: number,
  b: number,
  h: number,
  style: number,
): [number, number, number, number] {
  if (style >= 4) {
    if (style < 4.08) return [0, 0, 0, h]
    return [0, Math.max(0, b - a), 0, h - 1.25 * Math.min(a, b)]
  }
  const t = style % 1
  const variant = Math.floor(t * 17) % 3
  if (style < 1.68) {
    const ridge = variant === 0 ? 1 : variant === 1 ? 0.62 : 0.32
    return t < 0.37 ? [a * ridge, 0, 0, h] : [0, b * ridge, 0, h]
  }
  if (style < 3) {
    if (variant === 0) return [a * 0.42, b * 0.35, -a * 0.32, h - 3]
    if (variant === 1) return [a * 0.69, b * 0.82, a * 0.25, h * 0.72]
    return [a * 0.78, b * 0.68, 0, style < 2 ? h - 4 : 9]
  }
  return variant === 0 ? [a * 0.38, b * 0.86, 0, h - 2] : [a * 0.82, b * 0.27, 0, h - 1.5]
}

export function roofHeight(a: number, b: number, h: number, style: number, x: number, z: number) {
  const [u, v, dx, ledge] = roofProfile(a, b, h, style)
  if (style >= 4) return ledge + (h - ledge) * Math.min(1 - Math.abs(x) / a, (b - Math.abs(z)) / (b - v))
  if (style >= 1.68) return Math.abs(x - dx) <= u && Math.abs(z) <= v ? h : ledge
  const rise = (style < 1 ? 0.46 : 0.33) * (u ? b : a)
  return (
    h + rise * Math.min(a === u ? 1 : (a - Math.abs(x)) / (a - u), b === v ? 1 : (b - Math.abs(z)) / (b - v))
  )
}

export const stride = 8

// Only rebuild profiles when the set of loaded pages changes.
export function buildingBatch(gl: WebGL2RenderingContext) {
  const plots = gl.createVertexArray()
  gl.bindVertexArray(plots)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, buildingMesh, gl.STATIC_DRAW)
  function attributes(first: number, width: number) {
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    for (let k = 0; k < width; k += 4) {
      const slot = first + k / 4
      gl.enableVertexAttribArray(slot)
      gl.vertexAttribPointer(slot, 4, gl.FLOAT, false, 4 * width, 4 * k)
      gl.vertexAttribDivisor(slot, 1)
    }
    return buffer
  }
  const lots = attributes(0, stride)
  const profiles = attributes(2, 4)
  gl.bindVertexArray(null)
  let count = 0
  return {
    upload(instances: Float32Array) {
      count = instances.length / stride
      const roofs = new Float32Array(count * 4)
      for (let k = 0; k < count; k++) {
        const n = k * stride
        const style = instances[n + 7]
        if (style < 4.24)
          roofs.set(roofProfile(instances[n + 2], instances[n + 3], instances[n + 6], style), k * 4)
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, lots)
      gl.bufferData(gl.ARRAY_BUFFER, instances, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, profiles)
      gl.bufferData(gl.ARRAY_BUFFER, roofs, gl.DYNAMIC_DRAW)
    },
    draw() {
      gl.bindVertexArray(plots)
      gl.drawElementsInstanced(gl.TRIANGLES, buildingMesh.length, gl.UNSIGNED_BYTE, 0, count)
    },
  }
}
