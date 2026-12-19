import { mat4 } from 'gl-matrix'
import { aircraft } from './aircraft.ts'
import { Airframe, type V } from './airframe.ts'
import { aircraftAt, services } from './airTraffic.ts'
import { direction, radiusM, type Atlas } from './chart.ts'
import { geometry } from './mesh.ts'
import { common } from './shaders.ts'

function airliner() {
  const mesh = new Airframe()
  const white: V = [0.98, 0.97, 0.93], blue: V = [0.04, 0.31, 0.56]
  const glass: V = [0.06, 0.11, 0.16], coral: V = [1, 0.29, 0.12]
  mesh.hull(0, [
    [-18, -0.5, 0.22, 0.22], [-16, -0.25, 1.53, 1.23], [-14, 0, 1.86, 1.92],
    [10, 0, 1.86, 1.92], [15, 0.5, 1.12, 1.24], [19, 1, 0.27, 0.27],
  ], (i, j) => i === 1 && j >= 1 && j <= 6 ? glass : j >= 9 && j <= 14 ? blue : white, 16)
  mesh.foil([[0, 1, 8, 17, 0.8], [0, 9.5, 15, 18, 0.14]], coral, true)
  for (const s of [-1, 1]) {
    mesh.foil([[0, -0.9, -6, 3, 0.9], [s * 6, -0.6, -3, 3, 0.55],
      [s * 17, 0.4, 3, 4.5, 0.22], [s * 17.6, 2, 3.8, 4.6, 0.09]], i => i === 2 ? coral : white)
    mesh.foil([[0, 1, 10, 16, 0.6], [s * 6, 2, 15, 17, 0.2]], white)
    mesh.tube([s * 6, -0.65, -2], [s * 6, -1.7, -4], 0.28, white)
    mesh.hull(s * 6, [[-6, -2, 1, 1], [-5.7, -2, 1.15, 1.15], [-3, -2, 1.1, 1.1],
      [-2, -2, 0.85, 0.85]], i => i ? blue : white, 12, glass, glass)
    for (let z = -12; z < 11; z += 0.93)
      mesh.tube([s * 1.8, 0.41, z], [s * 1.85, 0.41, z], 0.23, glass, 6)
  }
  // Match the player mesh convention for retracting undercarriage.
  const tire: V = [-0.08, 0.085, 0.09]
  for (const x of [-3.6, 0, 3.6]) {
    const z = x ? 1 : -12
    mesh.tube([x, -0.8, z], [x, -3.4, z], 0.15, [-0.55, 0.55, 0.55])
    mesh.tube([x - 0.47, -3.4, z], [x + 0.47, -3.4, z], 0.51, tire)
  }
  return mesh.vertices
}

export const trafficVert = common + `
layout(location=0) in vec3 vertex;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 paint;
uniform mat4 model;
uniform float wheels;
out vec3 rgb;
void main(){
  vec3 local=vertex;
  if(paint.r<0.)local.y*=wheels;
  if(paint.g<0.){
    float a=time*27.;
    local.xy=mat2(cos(a),sin(a),-sin(a),cos(a))*(local.xy-vec2(0.,.04))+vec2(0.,.04);
  }
  vec3 p=(model*vec4(local,1.)).xyz;
  vec3 n=mat3(model)*normal;
  rgb=fog(abs(paint)*(.55+.74*sunlight(sun.y)*max(0.,dot(n,sun))),p);
  if(paint.r>1.5){
    float d=distance(p,eye);
    rgb=mix(paint-vec3(2.,0.,0.),vec3(1.),step(.94,fract(time*.89)));
    gl_PointSize=clamp(2.+180./max(1.,d)-sun.y,1.,7.);
  }
  gl_Position=vp*vec4(curved(p),1.);
}`

export function trafficMesh(gl: WebGL2RenderingContext, model: WebGLUniformLocation | null, wheels: WebGLUniformLocation | null) {
  function prepare(vertices: number[], x: number, y: number, z: number) {
    const count = vertices.length / 9
    // A red value above one marks the two self-lit navigation lights.
    vertices.push(-x, y, z, 0, 1, 0, 3, 0.12, 0.09, x, y, z, 0, 1, 0, 2, 1, 0.43)
    const draw = geometry(gl, vertices)
    return () => {
      draw(0, count)
      gl.drawArrays(gl.POINTS, count, 2)
    }
  }
  const jet = prepare(airliner(), 17.6, 2, 4)
  const light = aircraft('cub')
  const prop = prepare(light.vertices.concat(...light.hinges.map(h => h.vertices)), 5.4, 0.9, -0.3)
  const matrix = mat4.create()
  return (atlas: Atlas, time: number, x: number, z: number, ox: number, oz: number) => {
    const eye = direction(atlas.frame, x, z)
    for (const line of services(atlas.planet)) {
      const [u, v, w] = line.from.field.unit
      if ((eye[0] - u) ** 2 + (eye[1] - v) ** 2 + (eye[2] - w) ** 2 > ((line.total + 14000) / radiusM) ** 2) continue
      const p = aircraftAt(line, time, atlas.frame)
      if (!p || (x - p.x) ** 2 + (z - p.z) ** 2 > 12000 ** 2) continue
      mat4.fromTranslation(matrix, [p.x - ox, p.y + (line.jet ? 3.91 : 1.33), p.z - oz])
      mat4.rotateY(matrix, matrix, -p.heading)
      mat4.rotateX(matrix, matrix, p.pitch)
      mat4.rotateZ(matrix, matrix, p.bank)
      gl.uniformMatrix4fv(model, false, matrix)
      gl.uniform1f(wheels, p.gear)
      if (line.jet) jet()
      else prop()
    }
  }
}
