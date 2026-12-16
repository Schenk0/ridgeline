export function compileProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const p = gl.createProgram()!
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s)!)
    gl.attachShader(p, s)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p)!)
  return p
}

// Static triangles with interleaved position, normal and colour.
export function geometry(gl: WebGL2RenderingContext, vertices: number[]) {
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW)
  for (let j = 0; j < 3; j++) {
    gl.enableVertexAttribArray(j)
    gl.vertexAttribPointer(j, 3, gl.FLOAT, false, 36, j * 12)
  }
  const count = vertices.length / 9
  return (first = 0, size = count - first, instances = 1) => {
    gl.bindVertexArray(vao)
    gl.drawArraysInstanced(gl.TRIANGLES, first, size, instances)
  }
}
