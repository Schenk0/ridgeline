import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mat3, vec3 } from 'gl-matrix'
import { aircraft, cockpit } from '../src/aircraft.ts'
import { carriers, ferry, tanker, tug } from '../src/boats.ts'
import { goods } from '../src/civilisation.ts'

for (const kind of ['cub', 'raptor', 'blackbird', 'spirit'] as const) {
  test(`${kind} encloses the pilot below and behind while leaving the windshield clear`, () => {
    const mesh = new Float32Array(cockpit(kind))
    // The eye is at the origin. A ray hits a triangle if its direction is a
    // positive combination of the three vertex positions.
    const faces: mat3[] = []
    for (let i = 0; i < mesh.length; i += 27) {
      const face = mat3.create()
      for (let j = 0; j < 3; j++) {
        const start = i + 9 * j
        for (let k = 0; k < 3; k++) face[3 * j + k] = mesh[start + k]
      }
      if (mat3.invert(face, face)) faces.push(face)
    }
    function blocked(ray: vec3) {
      const weights = vec3.create()
      return faces.some((face) => {
        vec3.transformMat3(weights, ray, face)
        return weights[0] >= 0 && weights[1] >= 0 && weights[2] >= 0
      })
    }
    assert.ok(!blocked([0, 0, -1]))
    if (kind === 'spirit') {
      // The pilot looks past the center post through either windshield.
      assert.ok(blocked([0.49, 0, -1]))
      assert.ok(!blocked([1, 0, -1]))
    }
    assert.ok(blocked([0, -1, 0]))
    for (let i = 0; i < 36; i++) {
      const yaw = (i * Math.PI) / 18
      assert.ok(blocked([Math.sin(yaw), -1, Math.cos(yaw)]), `Gap below at ${i * 10}°`)
    }
    for (const x of [-0.75, 0, 0.75]) assert.ok(blocked([x, 0, 1]))
  })

  test(`${kind} has closed surfaces with consistent winding`, () => {
    const { vertices, hinges } = aircraft(kind)
    for (const part of [vertices, ...hinges.map((h) => h.vertices)]) assertClosed(part)
  })
}

for (const [i, build] of [...carriers, tanker, ferry, tug].entries()) {
  const name = goods[i] ? goods[i] + ' carrier' : build.name
  test(`${name} has closed surfaces with consistent winding`, () => {
    assertClosed(build().vertices)
  })
}

function assertClosed(part: number[]) {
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
