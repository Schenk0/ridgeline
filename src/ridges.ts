// Diffusion-limited aggregation. Walkers join the growing ridge at the
// first occupied neighbour. Trace heights from the tips back to the trunk.
export function ridgePattern(rng: () => number) {
  const n = 128
  const root = 64 * n + 64
  const parent = new Int32Array(n * n)
  const order = [root]
  parent[root] = root
  const dirs = [-1, 1, -n, n, -n - 1, -n + 1, n - 1, n + 1]
  for (let walk = 0; walk < 1500; walk++) {
    const a = rng() * Math.PI * 2
    let x = Math.floor(64 + 32 * Math.cos(a)),
      z = Math.floor(64 + 32 * Math.sin(a))
    for (let j = 0; j < 800; j++) {
      const i = x + n * z
      if (parent[i]) break
      const next = i + dirs[Math.floor(rng() * 8)]
      if (parent[next]) {
        parent[i] = next
        order.push(i)
        break
      }
      x = next % n
      z = next >> 7
      if ((x - 64) ** 2 + (z - 64) ** 2 > 58 ** 2) break
    }
    // Seed short walks near existing branches during the sparse early phase.
    if (order.length < 120 && walk % 2 === 0) {
      const p = order[Math.floor(rng() * order.length)]
      const q = p + dirs[Math.floor(rng() * 8)]
      if (!parent[q]) {
        parent[q] = p
        order.push(q)
      }
    }
  }
  const ridge = new Float32Array(n * n)
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k],
      p = parent[i]
    ridge[p] = Math.max(ridge[p], ridge[i] + 1)
    ridge[i] = ridge[i] / (ridge[i] + 13)
  }
  // Bank the spines with successively wider shoulders.
  const out = new Float32Array(n * n)
  const tmp = new Float32Array(n * n)
  for (const step of [1, 1, 2, 3, 5, 8]) {
    for (let i = step; i < ridge.length - step; i++)
      tmp[i] = 0.25 * (ridge[i - step] + 2 * ridge[i] + ridge[i + step])
    for (let i = n * step; i < ridge.length - n * step; i++) {
      ridge[i] = 0.25 * (tmp[i - n * step] + 2 * tmp[i] + tmp[i + n * step])
      out[i] += ridge[i] * (step === 1 ? 0.59 : step * 0.48)
    }
  }
  for (let i = 0; i < out.length; i++) {
    const r = Math.hypot((i % 128) - 64, (i >> 7) - 64)
    out[i] *= Math.min(1, Math.max(0, (60 - r) / 27)) ** 2
  }
  return out
}
