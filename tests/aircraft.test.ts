import assert from 'node:assert/strict'
import { test } from 'node:test'
import { vec3 } from 'gl-matrix'
import { aircraft } from '../src/aircraft.ts'

for (const kind of ['cub', 'raptor', 'blackbird'] as const) {
  test(`${kind} has closed surfaces with consistent winding`, () => {
    const { vertices, hinges } = aircraft(kind)
    for (const part of [vertices, ...hinges.map((h) => h.vertices)]) {
      const mesh = new Float32Array(part)
      const edges = new Map<string, number>()
      const ab = vec3.create(),
        ac = vec3.create(),
        n = vec3.create()
      for (let i = 0; i < mesh.length; i += 27) {
        const points = [0, 9, 18].map((offset) => mesh.subarray(i + offset, i + offset + 3))
        const [a, b, c] = points
        vec3.cross(n, vec3.subtract(ab, b, a), vec3.subtract(ac, c, a))
        for (let j = 0; j < 3; j++) {
          const offset = i + j * 9 + 3
          assert.ok(vec3.dot(n, mesh.subarray(offset, offset + 3)) > 0, `Invalid face at ${a}`)
          // Adjacent faces must traverse each shared edge in opposite directions,
          // even at hard creases where their shading normals differ.
          const from = points[j].join(),
            to = points[(j + 1) % 3].join()
          const key = from < to ? from + ' / ' + to : to + ' / ' + from
          const balance = (edges.get(key) ?? 0) + (from < to ? 1 : -1)
          if (balance) edges.set(key, balance)
          else edges.delete(key)
        }
      }
      assert.equal(edges.size, 0, `Unpaired edge at ${edges.keys().next().value}`)
    }
  })
}
