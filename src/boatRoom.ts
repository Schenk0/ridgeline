import { compileProgram, geometry } from './mesh.ts'
import { mat4 } from 'gl-matrix'
import { boats } from './boats.ts'
import { clamp } from './noise.ts'

const canvas = document.querySelector('canvas')!
const gl = canvas.getContext('webgl2', { antialias: true })!
if (!gl) {
  document.querySelector('main')!.textContent = 'Enable WebGL 2 to inspect these models.'
  throw Error('WebGL 2 unavailable')
}
const views = Array.from(document.querySelectorAll('nav button'))
const choices = Array.from(document.querySelectorAll('footer button'))
const [out, into, reset] = document.querySelectorAll<HTMLButtonElement>('#controls button')
const program = compileProgram(
  gl,
  `#version 300 es
  precision highp float;
  layout(location=0) in vec3 position;
  layout(location=1) in vec3 normal;
  layout(location=2) in vec3 paint;
  uniform mat4 view;
  uniform vec3 offset;
  out vec3 rgb;
  out vec3 point;
  void main() {
    point=position;
    vec3 n=normal;
    float key=max(0.,dot(n,normalize(vec3(.6,1.,.45))));
    float fill=max(0.,dot(n,normalize(vec3(-.6,.4,-1.))));
    rgb=paint*(.62+.51*key+.25*fill+.08*n.y)+vec3(.02,.035,.05)*fill;
    gl_Position=view*vec4(position+offset,1.);
  }`,
  `#version 300 es
  precision highp float;
  in vec3 rgb;
  in vec3 point;
  uniform bool fleet;
  uniform bool floorPlane;
  uniform vec2 size;
  out vec4 color;
  void main() {
    if(floorPlane) {
      vec2 uv=point.xz/10.;
      vec2 grid=abs(fract(uv-.5)-.5)/fwidth(uv);
      float line=1.-min(1.,min(grid.x,grid.y));
      float fade=1.-smoothstep(.2,1.15,length(point.xz)/size.x);
      float shade=exp(-6.*dot(point.xz/size,point.xz/size));
      color=vec4(vec3(.6,.76,.8)*line*(1.-shade),fade*(.085*line+.7*shade));
    } else {
      if(fleet && point.y<0.) discard;
      color=vec4(rgb,1.);
    }
  }`,
)
gl.useProgram(program)
const view = gl.getUniformLocation(program, 'view')
const offset = gl.getUniformLocation(program, 'offset')
const size = gl.getUniformLocation(program, 'size')
const fleet = gl.getUniformLocation(program, 'fleet')
const floorPlane = gl.getUniformLocation(program, 'floorPlane')
const floor = geometry(
  gl,
  [0, 1, 2, 0, 2, 3].flatMap((i) => [
    i < 2 ? -300 : 300,
    -3,
    i === 1 || i === 2 ? 300 : -300,
    0,
    0,
    0,
    0,
    0,
    0,
  ]),
)
const models = boats.map((build) => {
  const { vertices } = build()
  let length = 0,
    width = 0,
    height = 0
  for (let i = 0; i < vertices.length; i += 9) {
    length = Math.max(length, vertices[i] * 2)
    height = Math.max(height, vertices[i + 1])
    width = Math.max(width, vertices[i + 2] * 2)
  }
  return { length, width, height, triangles: vertices.length / 27, draw: geometry(gl, vertices) }
})

const matrix = mat4.create()
let selected = 0,
  mode = 0,
  yaw = 0.62,
  pitch = 0.42,
  zoom = 1
function draw(thumbnail = false) {
  gl.viewport(0, 0, canvas.width, canvas.height)
  const all = mode === 3
  const model = models[selected]
  const { length, width, height } = model
  const aspect = canvas.width / canvas.height
  const span = all ? 260 : length
  const half =
    Math.max(span / aspect, all ? 235 : Math.max(height * 1.7, length * 0.6)) /
    (thumbnail ? 1.94 : 1.62) /
    zoom
  mat4.ortho(matrix, -half * aspect, half * aspect, -half, half, -600, 600)
  mat4.rotateX(matrix, matrix, pitch)
  mat4.rotateY(matrix, matrix, -yaw)
  mat4.translate(matrix, matrix, [0, all ? -7 : -(height - 5) * 0.4, 0])
  gl.uniformMatrix4fv(view, false, matrix)
  gl.uniform1i(fleet, Number(all))
  gl.uniform3f(offset, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  if (!thumbnail && !all && pitch > 0.01) {
    gl.uniform1i(floorPlane, 1)
    gl.uniform2f(size, length, width * 1.6)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    floor()
    gl.disable(gl.BLEND)
    gl.uniform1i(floorPlane, 0)
  }
  gl.enable(gl.DEPTH_TEST)
  if (all) {
    for (const [i, boat] of models.entries()) {
      gl.uniform3f(offset, 0, 0, (i - (models.length - 1) / 2) * 39)
      boat.draw()
    }
  } else model.draw()
  gl.disable(gl.DEPTH_TEST)
}

function choose(index: number, preset?: number) {
  selected = index
  if (preset !== undefined) {
    mode = preset
    zoom = 1
    yaw = mode === 0 ? 0.62 : mode === 3 ? 0.32 : 0
    pitch = [0.42, 0, Math.PI / 2, 1.05][mode]
  }
  const all = mode === 3
  const { length, triangles } = models[selected]
  document.querySelector('h2')!.textContent = all ? 'Fleet' : choices[index].textContent
  document.querySelector('#info span')!.textContent = all
    ? 'All models at the same scale'
    : length + ' m long · ' + triangles + ' triangles'
  choices.forEach((b, i) => b.setAttribute('aria-pressed', String(!all && i === selected)))
  views.forEach((b, i) => b.setAttribute('aria-pressed', String(i === mode)))
  draw()
}

// Capture the previews once, sharing the stage's WebGL context and buffers.
canvas.width = 480
canvas.height = 210
for (const [i, button] of choices.entries()) {
  selected = i
  draw(true)
  const preview = document.createElement('canvas')
  preview.width = canvas.width
  preview.height = canvas.height
  preview.getContext('2d')!.drawImage(canvas, 0, 0)
  button.prepend(preview)
  button.addEventListener('click', () => choose(i, mode === 3 ? 0 : undefined))
}
views.forEach((b, i) => b.addEventListener('click', () => choose(selected, i)))
choose(0, 0)
new ResizeObserver(() => {
  canvas.width = canvas.clientWidth * devicePixelRatio
  canvas.height = canvas.clientHeight * devicePixelRatio
  draw()
}).observe(canvas)

function orbit(dx: number, dy: number) {
  yaw += dx * 0.01
  pitch = clamp(pitch + dy * 0.01, mode === 3 ? 0.2 : -Math.PI / 2, Math.PI / 2)
  if (mode !== 0 && mode !== 3) {
    mode = 0
    views.forEach((b, i) => b.setAttribute('aria-pressed', String(i === 0)))
  }
  draw()
}
function scale(factor: number) {
  zoom = clamp(zoom * factor, 0.04, 5)
  draw()
}
out.onclick = () => scale(0.8)
into.onclick = () => scale(1.25)
reset.onclick = () => choose(selected, 0)
canvas.onwheel = (e) => {
  e.preventDefault()
  scale(Math.exp(-e.deltaY * 0.002))
}
const touches = new Map<number, PointerEvent>()
canvas.onpointerdown = (e) => {
  canvas.setPointerCapture(e.pointerId)
  touches.set(e.pointerId, e)
}
canvas.onlostpointercapture = (e) => touches.delete(e.pointerId)
canvas.onpointermove = (e) => {
  const prev = touches.get(e.pointerId)
  if (!prev) return
  const other = Array.from(touches.values()).find((p) => p !== prev)
  if (other) {
    const distance = (p: PointerEvent) => Math.hypot(p.clientX - other.clientX, p.clientY - other.clientY)
    scale(distance(e) / Math.max(1, distance(prev)))
  } else orbit(e.clientX - prev.clientX, e.clientY - prev.clientY)
  touches.set(e.pointerId, e)
}
canvas.onkeydown = (e) => {
  switch (e.key) {
    case 'ArrowRight':
      orbit(10, 0)
      break
    case 'ArrowLeft':
      orbit(-10, 0)
      break
    case 'ArrowUp':
      orbit(0, 10)
      break
    case 'ArrowDown':
      orbit(0, -10)
      break
    case '+':
    case '=':
      scale(1.25)
      break
    case '-':
      scale(0.8)
      break
    default:
      return
  }
  e.preventDefault()
}
