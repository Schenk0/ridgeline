import type { mat4, vec3 } from 'gl-matrix'
import type { Airport } from './airports.ts'
import { random } from './noise.ts'
import { lighting } from './sky.ts'
import { curvatureGLSL } from './shaders.ts'

const gates = [-100, -50, 0, 50, 100]

// Hubs share a midfield concourse. Smaller fields have a single row of
// buildings behind the apron. The collision probes use the same floor plan.
export function airportLayout(site: Airport) {
  const rand = random(site.code ^ 0x1435)
  if (site.military) {
    const trim = 0x515e3c
    const hangars = site.halfLength > 1200 ? [-126, -50, 50, 126] : [-103, 103]
    return [
      ...hangars.map(z => ({ x: 158, z, depth: 48, width: 68, height: 15, cab: 0, admin: false, trim })),
      { x: 169, z: 0, depth: 28, width: 24, height: 8, cab: 25, admin: true, trim },
      ...[-1, 1].flatMap(side => [43, 91, 139].map(d =>
        ({ x: 214, z: side * d, depth: 14, width: 39, height: 7, cab: 0, admin: true, trim }))),
    ]
  }
  const bays = 3 + Number(site.halfLength > 740) + Number(rand() > 0.53) + Number(site.halfLength > 1080)
  const office = Math.floor(bays / 2)
  const tower = site.halfLength > 920 || rand() < 0.21
  const trim = [0x526c79, 0x546560, 0x86493c, 0x444f57][Math.floor(rand() * 4)]
  if (site.dirt)
    return [{ x: 65, z: 0, depth: 14, width: 21, height: 5, cab: 0, admin: false, trim }]
  if (site.parallel) {
    const hangars = [-245, -178, 178, 245].map(z =>
      ({ x: 162, z, depth: 44, width: 58, height: 14, cab: 0, admin: false, trim }))
    return [...hangars, { x: 182, z: 0, depth: 56, width: 256, height: 14, cab: 25, admin: true, trim }]
  }
  return Array.from({ length: bays }, (_, i) => {
    const admin = i === office
    const z = (i - (bays - 1) / 2) * (322 / bays) + (rand() - 0.5) * 5
    const x = 157 + 6 * rand()
    const depth = admin ? 24 : 27 + 10 * rand()
    const width = admin ? 34 : (0.72 + 0.26 * rand()) * Math.min(59, 322 / bays - 10)
    const height = admin ? 6 : 8 + width * 0.09
    const cab = admin && tower ? 16 + 7 * rand() : 0
    return { x, z, depth, width, height, cab, admin, trim }
  })
}

export function hitsBuilding(site: Airport, across: number, aft: number, agl: number) {
  if (agl > 30 || across < (site.dirt ? 65 : 155) || across > 265 || Math.abs(aft) > 274) return false
  if (site.parallel && agl < 7 && gates.some(z => Math.abs(aft - z) < 3)) {
    const x = Math.abs(across - 210)
    if (x > 49 || agl > 3) return true
  }
  for (const b of airportLayout(site)) {
    const x = across - b.x,
      z = Math.abs(aft - b.z)
    if (b.cab && Math.abs(x - 9) < 6 && z < 6 && agl < b.cab + 4) return true
    if (x < 0 || x > b.depth || z > b.width / 2) continue
    const pitch = b.admin ? 0 : (b.width / 2 - z) * 0.15
    if (agl <= b.height + pitch) return true
  }
  return false
}

type Point = [number, number, number]
function build(site: Airport) {
  const mesh: number[] = []
  const lamps: number[] = []
  const { cos: c, sin: s } = site
  // Rotate once when building the mesh. Keep translation relative to the
  // moving world origin so the door frames stay precise far from spawn.
  function vertex(out: number[], [x, y, z]: Point, color: number, material: number) {
    out.push(
      c * x - s * z,
      y,
      s * x + c * z,
      (color >> 16) / 255,
      ((color >> 8) & 255) / 255,
      (color & 255) / 255,
      material,
    )
  }
  function quad(a: Point, b: Point, c: Point, d: Point, color: number, material = 1) {
    for (const p of [a, b, c, a, c, d]) vertex(mesh, p, color, material)
  }
  function box(
    x: number,
    y: number,
    z: number,
    depth: number,
    height: number,
    width: number,
    color: number,
    material = 1,
  ) {
    const u = x + depth,
      v = y + height,
      l = z - width / 2,
      r = z + width / 2
    for (const a of [x, u]) quad([a, y, l], [a, y, r], [a, v, r], [a, v, l], color, material)
    for (const b of [l, r]) quad([x, y, b], [u, y, b], [u, v, b], [x, v, b], color, material)
    quad([x, v, l], [u, v, l], [u, v, r], [x, v, r], color, material)
  }

  for (const { x, z, depth, width, height: h, cab, admin, trim } of airportLayout(site)) {
    const l = z - width / 2,
      r = z + width / 2,
      back = x + depth
    // Project the walls onto the apron in the vertex shader. The two
    // sunward faces point into the building and need no shadow.
    for (const edge of [x, back]) {
      quad([edge, 0, l], [edge, 0, r], [edge, h, r], [edge, h, l], 0x162137, edge === x ? -1 : -2)
    }
    for (const edge of [l, r]) {
      quad([x, 0, edge], [back, 0, edge], [back, h, edge], [x, h, edge], 0x162137, edge === l ? -3 : -4)
    }

    box(x, -0.3, z, depth, h + 0.3, width, site.military ? 0x969581 : 0xc3c2b9)
    if (admin) {
      box(x - 0.2, 1, z, depth + 0.4, 3.3, width + 0.4, 0x314955, 2)
      box(x - 1, h - 0.7, z, depth + 2, 0.95, width + 2, trim)
      if (site.parallel) {
        box(x - 0.2, 5, z, depth + 0.4, 7, width + 0.4, 0x325464, 2)
        // Raised skylights and paired passenger bridges on the apron.
        for (const gate of gates) {
          box(x + 17, h, gate, 22, 1.8, 39, 0x94a7ac, 2)
          for (const start of [x - 27, back]) {
            // Stack the layers to avoid overlapping faces at the support and window ends.
            box(start < x ? start : start + 21, 0, gate, 6, 3, 6, trim)
            box(start, 3, gate, 27, 1, 6, 0xcac9c2)
            box(start, 4, gate, 27, 2, 6, 0x375364, 2)
            box(start, 6, gate, 27, 1, 6, 0xcac9c2)
          }
        }
      }
      if (cab) {
        box(x + 5, h, z, 8, cab - h, 8, 0xd7d5c8)
        box(x + 3, cab - 0.8, z, 12, 1.1, 12, trim)
        box(x + 4, cab + 0.3, z, 10, 3, 10, 0x203848, 2)
        box(x + 3, cab + 3.3, z, 12, 0.8, 12, 0xc4c5c2)
        box(x + 9, cab + 4, z, 0.24, 2.7, 0.24, 0x585e5f)
        vertex(lamps, [x + 9, cab + 6.8, z], 0xff4433, 4)
      }
      continue
    }
    const ridge = h + 0.075 * width
    for (const eave of [l, r])
      quad(
        [x - 0.8, h, eave],
        [back + 0.8, h, eave],
        [back + 0.8, ridge, z],
        [x - 0.8, ridge, z],
        trim,
        3,
      )
    for (const end of [x, back])
      for (const p of [
        [end, h, l],
        [end, h, r],
        [end, ridge, z],
      ] as Point[])
        vertex(mesh, p, 0xd8d7ce, 1)
    // Steel sliding doors, a daylight band and a projecting header.
    box(x - 0.26, 0, z, 0.3, h - 0.65, width * 0.86, 0x878d8d, 3)
    box(x - 0.32, h * 0.61, z, 0.1, 1.13, width * 0.82, 0x304551, 2)
    box(x - 0.85, h - 0.75, z, 0.9, 0.7, width * 0.92, trim)
    box(x - 0.36, 0, z, 0.13, h - 0.78, 0.35, trim)
  }

  // Opposite faces of each threshold lamp show green on approach, red on rollout.
  const steps = Math.round(site.halfLength / 30)
  for (const center of site.parallel ? [0, site.parallel] : [0]) {
    for (const side of [-1, 1]) {
      const x = center + side * (site.halfWidth + 2)
      if (site.dirt) {
        for (const z of [-site.halfLength, 0, site.halfLength])
          box(x - 0.6, 0, z, 1.2, 0.65, 3, 0xfff6df)
        continue
      }
      for (let i = 0; i <= steps; i++) {
        const z = ((2 * i) / steps - 1) * site.halfLength
        box(x - 0.1, -0.1, z, 0.2, 0.47, 0.2, 0xe9a12a)
        vertex(lamps, [x, 0.4, z], 0xfff3c7, 4)
      }
      for (let j = -4; j <= 4; j++)
        vertex(lamps, [center + (site.halfWidth * j) / 4.5, 0.15, side * site.halfLength], 0x4eff99, 5)
    }
  }
  const data = new Float32Array(mesh.length + lamps.length)
  data.set(mesh)
  data.set(lamps, mesh.length)
  return { data, triangles: mesh.length / 7, points: lamps.length / 7 }
}

const vertex = `#version 300 es
layout(location=0) in vec3 local;
layout(location=1) in vec4 paint;
uniform mat4 vp;
uniform vec2 axis;
uniform vec3 sun;
uniform vec3 center;
uniform vec3 eye;
${curvatureGLSL}
out vec3 offset;
flat out vec4 tint;
void main(){
  offset=local;
  vec3 pos=local+center;
  tint=paint;
  if(paint.a<0.){
    vec2 side=paint.a>=-2.?axis:vec2(-axis.y,axis.x);
    if(mod(-paint.a,2.)==1.)side=-side;
    if(dot(side,sun.xz)>=0. || sun.y<=.01){gl_Position=vec4(2.,2.,2.,1.);return;}
    pos.xz-=sun.xz*local.y/max(.12,sun.y);
    pos.y=center.y+.05;
    offset=pos-center;
    tint.a=.42*smoothstep(.01,.12,sun.y);
  }
  gl_Position=vp*vec4(curved(pos),1.);
  if(paint.a>3.){
    float d=distance(pos,eye);
    gl_PointSize=clamp(2.6+320./max(1.,d),2.,19.)+2.*(1.-smoothstep(-.1,.2,sun.y));
    if(paint.a>4. && dot(local.xz,eye.xz-pos.xz)<0.) tint.rgb=vec3(1.,.15,.06);
  }
  if(paint.a<1.) gl_Position.z-=.00000024*gl_Position.w;
}`
const fragment = `#version 300 es
precision highp float;
${lighting}
uniform vec3 sun;
uniform vec3 eye;
uniform vec3 center;
in vec3 offset;
flat in vec4 tint;
out vec4 color;
void main(){
  vec3 pos=offset+center;
  float d=length(pos-eye);
  vec3 c=tint.rgb;
  float opacity=min(1.,tint.a);
  if(tint.a>3.){
    float r=length(gl_PointCoord-.5)*2.;
    opacity=(1.-smoothstep(.26,1.,r))*(1.-smoothstep(1650.,3700.,d));
    if(opacity<.02)discard;
  } else if(tint.a>=1.){
    vec3 n=normalize(cross(dFdx(offset),dFdy(offset)));
    c*=vec3(.51,.56,.63)+.25*n.y+sunlight(sun.y)*vec3(.62,.54,.43)*max(0.,dot(n,sun));
    float u=dot(offset.xz,vec2(n.z,-n.x));
    if(tint.a==2.)c+=vec3(.21,.29,.34)*pow(1.-clamp(dot(n,(eye-pos)/d),0.,1.),2.);
    if(tint.a>=2.){
      float rate=tint.a==2. ? .41 : 1.75;
      float f=u*rate;
      c*=1.-.24*(1.-smoothstep(.01,.08,abs(fract(f)-.5)))*(1.-smoothstep(.02,.55,length(fwidth(offset.xz))*rate));
    }
  }
  float haze=exp(-d*.000077*exp(-max(0.,eye.y+pos.y)*.000105));
  c=mix(vec3(.334,.516,.711),c,haze);
  c=mix(c,vec3(.681,.788,.886),.306*exp(-max(0.,pos.y)/530.)*smoothstep(600.,6900.,d));
  if(tint.a<=3.)c*=illumination(sun.y);
  else c=mix(tint.rgb,c,smoothstep(-.1,.2,sun.y));
  color=vec4(c,opacity);
}`

export function airportBuildings(
  gl: WebGL2RenderingContext,
  program: (vertex: string, fragment: string) => { p: WebGLProgram },
) {
  const { p } = program(vertex, fragment)
  const vp = gl.getUniformLocation(p, 'vp')
  const eye = gl.getUniformLocation(p, 'eye')
  const light = gl.getUniformLocation(p, 'sun')
  const axis = gl.getUniformLocation(p, 'axis')
  const center = gl.getUniformLocation(p, 'center')
  function upload(site: Airport) {
    const { data, triangles, points } = build(site)
    const mesh = gl.createVertexArray()
    const buffer = gl.createBuffer()
    gl.bindVertexArray(mesh)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    return { mesh, buffer, triangles, points }
  }
  const cache = new Map<Airport, ReturnType<typeof upload>>()
  return (sites: readonly Airport[], originX: number, originZ: number, view: mat4, camera: vec3, sun: number[]) => {
    let active = false
    for (const site of sites) {
      const x = site.x - originX,
        z = site.z - originZ
      if ((x - camera[0]) ** 2 + (z - camera[2]) ** 2 > 6800 ** 2) continue
      if (!active) {
        gl.useProgram(p)
        gl.uniformMatrix4fv(vp, false, view)
        gl.uniform3fv(eye, camera)
        gl.uniform3fv(light, sun)
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
        active = true
      }
      let draw = cache.get(site)
      if (!draw) {
        if (cache.size >= 12) {
          const [key, old] = cache.entries().next().value!
          gl.deleteVertexArray(old.mesh)
          gl.deleteBuffer(old.buffer)
          cache.delete(key)
        }
        draw = upload(site)
        cache.set(site, draw)
      }
      gl.uniform2f(axis, site.cos, site.sin)
      gl.uniform3f(center, x, site.y, z)
      gl.bindVertexArray(draw.mesh)
      gl.drawArrays(gl.TRIANGLES, 0, draw.triangles)
      gl.drawArrays(gl.POINTS, draw.triangles, draw.points)
    }
    if (active) {
      gl.disable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ZERO)
      gl.bindVertexArray(null)
    }
  }
}
