import { mat4 } from 'gl-matrix'
import { battlements, buildingBatch, fort } from './buildings.ts'
import { cityPlan, lots } from './cityPlan.ts'
import { compileProgram } from './mesh.ts'
import { clamp } from './noise.ts'
import { common, houseModel, houseFrag } from './shaders.ts'

const canvas = document.querySelector('canvas')!
const gl = canvas.getContext('webgl2', { antialias: true, alpha: false })!
if (!gl) {
  document.querySelector('main')!.textContent = 'Enable WebGL 2 to inspect these models.'
  throw Error('WebGL 2 unavailable')
}
const picker = document.querySelector('select')!
const variants = document.querySelector<HTMLElement>('#variant')!
const slider = document.querySelector('input')!
const output = document.querySelector('output')!
const caption = document.querySelector('#caption')!

// Use the flight shaders on a level, unshadowed stage without allocating the terrain cache.
const flat =
  common +
  `
#define height(p) 0.
#define bedrock(p) 0.
#define textureLod(map, p, lod) vec4(1.)
`
const buildings = compileProgram(gl, flat + houseModel, houseFrag)
const batch = buildingBatch(gl)
const floor = compileProgram(
  gl,
  common +
    `
layout(location=0) in vec4 lot;
layout(location=1) in vec4 attr;
out vec2 pos;
out vec2 coord;
flat out vec3 tile;
void main(){
 vec2 d=vec2(gl_VertexID%2,gl_VertexID/2)*2.-1.;
 coord=d*lot.zw;
 pos=lot.xy+mat2(attr.xy,-attr.y,attr.x)*coord;
 tile=vec3(lot.zw,attr.w);
 gl_Position=vp*vec4(pos.x,0.,pos.y,1.);
}`,
  common +
    `
in vec2 pos;
in vec2 coord;
flat in vec3 tile;
out vec4 color;
void main(){
 vec3 c=vec3(.255,.285,.295);
 float alpha=1.;
 vec2 f=fwidth(pos);
 vec2 grid=abs(fract(pos*.05-.5)-.5)*20./f;
 if(tile.z==1.)c+=.045*(1.-smoothstep(.0,1.,min(grid.x,grid.y)))*(1.-smoothstep(.5,4.,max(f.x,f.y)));
 if(tile.z==2.){
 c=vec3(.159,.174,.19);
 if(abs(coord.y)>tile.y-1.6)c=vec3(.42,.42,.394);
 if(abs(coord.y)<.13&&fract(coord.x/8.)>.45)c+=.25;
 }
 if(tile.z==3.){
 vec2 edge=abs(coord)-tile.xy+4.;
 alpha=.65*(1.-smoothstep(0.,3.8,max(edge.x,edge.y)));
 c=vec3(.026,.039,.045);
 }
 color=vec4(fog(c,vec3(pos.x,0.,pos.y)),alpha);
}`,
)
const ground = gl.createVertexArray()
gl.bindVertexArray(ground)
const groundBuffer = gl.createBuffer()
gl.bindBuffer(gl.ARRAY_BUFFER, groundBuffer)
for (let i = 0; i < 2; i++) {
  gl.enableVertexAttribArray(i)
  gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16)
  gl.vertexAttribDivisor(i, 1)
}

// Generate a small district directly from the planner so the room opens without a planet.
function downtown() {
  const town = { population: 940000, traffic: 2000, industry: 1, port: false, mine: 0 }
  const plan = cityPlan(
    { x: 0, z: 0, c: 1, s: 0, phase: 458, radius: 680, town },
    () => ({ h: 40, water: 0 }),
    () => false,
    (_, z) => Math.abs(z),
  )
  const city: number[][] = []
  for (const block of plan.blocks) lots(block, town.population, (...lot) => city.push(lot))
  const streets = plan.streets.map(({ a, b, avenue }) => [a.x, a.z, b.x - a.x, b.z - a.z, avenue ? 16 : 6.4])
  return { city, streets }
}
const { city, streets } = downtown()

// Styles span both ridge orientations, the tower profiles and industrial roof lights.
const samples = [
  [],
  [0.21, 0.29, 0.49, 0.59, 0.79, 0.875],
  [1.11, 1.51, 1.73, 1.79, 1.86, 1.93],
  [2.5, 2.573, 2.746, 2.805, 2.869, 2.936, 2.981],
  [3.063, 3.376, 3.54, 3.805],
  [4.99, 4.91],
  [4.35, 4.45, 4.55, 4.65],
  [],
]
let variant = 0,
  sun = 0,
  dist = 300,
  angle = 0,
  tilt = 0,
  x = 0,
  y = 0,
  z = 0,
  min = 25,
  baseCount = 0
let ranges: number[] = []
function load() {
  const scene = picker.selectedIndex
  const t = samples[scene][variant] ?? 0
  const [a, b, h] = [
    [0, 0, 0],
    [7, 6, 5 + t * 5],
    [10, 9, 12 + (t % 1) * 12],
    [12, 10, 28 + ((t % 1) - 0.32) * 135],
    [12, 10, 9 + 8 * (t % 1)],
    variant ? [9, 9, 14] : [13, 10, 22],
    [8, 7, 9],
    [50, 50, 45],
  ][scene]
  const castle = scene === 7
  const group = castle
    ? [...fort, ...battlements].map(([u, v, a, b, h, t]) => [u, v, a, b, 1, 0, h, t])
    : scene ? [[0, 0, a, b, 1, 0, h, t]] : city
  // Ground plane, street strips, then a soft contact shadow per lot.
  const plate = [[0, 0, 12000, 12000, 1, 0, 0, 1]]
  if (!scene) {
    for (const [u, v, du, dv, w] of streets) {
      const l = Math.hypot(du, dv)
      plate.push([u + du / 2, v + dv / 2, l / 2 + w * 0.45, w / 2 + 1.6, du / l, dv / l, 0, 2])
    }
  }
  for (const [u, v, a, b, c, s, , style] of group) {
    if (style !== 4.02) plate.push([u, v, a + 4, b + 4, c, s, 0, 3])
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, groundBuffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(plate.flat()), gl.STATIC_DRAW)
  baseCount = plate.length
  batch.upload(new Float32Array(group.flat()))
  variants.hidden = !samples[scene].length
  variants.querySelector('span')!.textContent = variant + 1 + ' / ' + samples[scene].length
  caption.textContent =
    (scene ? a * 2 + ' × ' + b * 2 + ' m footprint' : group.length + ' lots') + ' · Level ground'
  const aspect = canvas.clientWidth / canvas.clientHeight
  const fit = Math.max(2 * h, (Math.hypot(a, b) * 3.65) / Math.min(1, aspect))
  min = scene ? Math.max(a, b) * 1.25 : 60
  ranges = scene ? [fit, Math.max(fit * 2.7, 350), 1250] : [335, 890, 2450]
  x = z = 0
  y = scene ? h * 0.48 : 34
  tilt = scene ? 0.36 : 0.44
  angle = castle ? -2.05 : scene ? 0.62 : -0.6
  distance(ranges[0])
}
function pressed(id: string, key: number) {
  document
    .querySelectorAll('#' + id + ' button')
    .forEach((b, i) => b.setAttribute('aria-pressed', String(i === key)))
}
function distance(d: number) {
  dist = clamp(d, min, 7000)
  slider.valueAsNumber = (1000 * Math.log(dist / min)) / Math.log(7000 / min)
  output.value = dist < 1000 ? Math.round(dist) + ' m' : (dist / 1000).toFixed(2) + ' km'
  pressed(
    'ranges',
    ranges.findIndex((a) => Math.abs(dist - a) < 1),
  )
  draw()
}
function draw() {
  const light = [
    [0.227, 0.713, -0.664],
    [0.972, -0.042, -0.225],
    [0.686, -0.48, -0.547],
  ][sun]
  const eye: [number, number, number] = [
    x + dist * Math.cos(tilt) * Math.sin(angle),
    y + dist * Math.sin(tilt),
    z - dist * Math.cos(tilt) * Math.cos(angle),
  ]
  const vp = mat4.perspective(
    mat4.create(),
    0.83,
    canvas.width / canvas.height,
    Math.max(0.2, dist * 0.002),
    30000,
  )
  mat4.multiply(vp, vp, mat4.lookAt(mat4.create(), eye, [x, y, z], [0, 1, 0]))
  function use(p: WebGLProgram) {
    gl.useProgram(p)
    const loc = (q: string) => gl.getUniformLocation(p, q)
    gl.uniformMatrix4fv(loc('vp'), false, vp)
    gl.uniform3fv(loc('sun'), light)
    gl.uniform3fv(loc('eye'), eye)
    gl.uniform2f(loc('horizon'), 0, 24576)
  }
  const [r, g, b] = [
    [0.47, 0.62, 0.75],
    [0.56, 0.36, 0.33],
    [0.048, 0.074, 0.137],
  ][sun]
  gl.clearColor(r, g, b, 1)
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  use(floor)
  gl.disable(gl.DEPTH_TEST)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
  gl.bindVertexArray(ground)
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, baseCount)
  gl.disable(gl.BLEND)
  gl.enable(gl.DEPTH_TEST)
  // Write depth once to hide the portion of the walls below the stage.
  gl.colorMask(false, false, false, false)
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1)
  gl.colorMask(true, true, true, true)
  use(buildings)
  batch.draw()
}

document.querySelectorAll<HTMLButtonElement>('#sun button').forEach(
  (b, i) =>
    (b.onclick = () => {
      sun = i
      pressed('sun', i)
      draw()
    }),
)
variants.querySelectorAll('button').forEach(
  (b, i) =>
    (b.onclick = () => {
      const n = samples[picker.selectedIndex].length
      variant = (variant + n + (i ? 1 : -1)) % n
      load()
    }),
)
document
  .querySelectorAll<HTMLButtonElement>('#ranges button')
  .forEach((b, i) => (b.onclick = () => distance(ranges[i])))
picker.onchange = () => {
  variant = 0
  load()
}
slider.oninput = () => distance(min * (7000 / min) ** (slider.valueAsNumber / 1000))
document.querySelector('button#reset')!.addEventListener('click', load)
canvas.onwheel = (e) => {
  e.preventDefault()
  distance(dist * Math.exp(e.deltaY * 0.0017))
}
const pointers = new Map<number, PointerEvent>()
canvas.onpointerdown = (e) => {
  pointers.set(e.pointerId, e)
  canvas.setPointerCapture(e.pointerId)
}
canvas.onlostpointercapture = (e) => pointers.delete(e.pointerId)
canvas.onpointermove = (e) => {
  const p = pointers.get(e.pointerId)
  if (!p) return
  const q = [...pointers.values()].find((a) => a !== p)
  const dx = e.clientX - p.clientX,
    dy = e.clientY - p.clientY
  pointers.set(e.pointerId, e)
  if (q) {
    distance(
      (dist * Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY)) /
        Math.max(1, Math.hypot(e.clientX - q.clientX, e.clientY - q.clientY)),
    )
    return
  }
  if (e.shiftKey || e.buttons === 2) {
    const m = (dist * 0.88) / canvas.clientHeight
    x += m * (Math.cos(angle) * dx - Math.sin(angle) * dy)
    z += m * (Math.sin(angle) * dx + Math.cos(angle) * dy)
  } else {
    angle -= dx * 0.009
    tilt = clamp(tilt + dy * 0.007, 0.035, 1.56)
  }
  draw()
}
canvas.oncontextmenu = (e) => e.preventDefault()
canvas.onkeydown = (e) => {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
  e.preventDefault()
  angle += (e.key === 'ArrowLeft' ? 1 : e.key === 'ArrowRight' ? -1 : 0) * 0.1
  tilt = clamp(tilt + (e.key === 'ArrowUp' ? 0.08 : e.key === 'ArrowDown' ? -0.08 : 0), 0.035, 1.56)
  draw()
}
function resize() {
  const d = Math.min(devicePixelRatio, 2)
  canvas.width = canvas.clientWidth * d
  canvas.height = canvas.clientHeight * d
  gl.viewport(0, 0, canvas.width, canvas.height)
}
resize()
pressed('sun', sun)
load()
new ResizeObserver(() => {
  resize()
  draw()
}).observe(canvas)
