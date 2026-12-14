export const tau = 2 * Math.PI
export const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
export const smooth = (lo: number, hi: number, v: number) => {
  const x = clamp((v - lo) / (hi - lo))
  return x * x * (3 - 2 * x)
}
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
export function hash(x: number, z: number, seed: number) {
  let h = Math.imul(x, 0x1f1f1f1f) ^ Math.imul(z, 0x6c8e9cf5) ^ seed
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return (h ^ (h >>> 16)) >>> 0
}
export const gx = Float64Array.from({ length: 256 }, (_, i) => Math.cos((i * tau) / 256))
export const gz = Float64Array.from({ length: 256 }, (_, i) => Math.sin((i * tau) / 256))
export function noise(x: number, z: number, span: number, seed: number) {
  x /= span
  z /= span
  const a = Math.floor(x),
    b = Math.floor(z),
    u = x - a,
    v = z - b
  const i = hash(a, b, seed) & 255,
    j = hash(a + 1, b, seed) & 255,
    k = hash(a, b + 1, seed) & 255,
    l = hash(a + 1, b + 1, seed) & 255
  const s = u * u * (3 - 2 * u),
    t = v * v * (3 - 2 * v)
  return (
    1.65 *
    mix(
      mix(gx[i] * u + gz[i] * v, gx[j] * (u - 1) + gz[j] * v, s),
      mix(gx[k] * u + gz[k] * (v - 1), gx[l] * (u - 1) + gz[l] * (v - 1), s),
      t,
    )
  )
}
