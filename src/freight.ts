import { deckHeight } from './districts.ts'
import { project, type Atlas } from './chart.ts'
import { civilisation } from './civilisation.ts'
import { hash } from './noise.ts'
import { reachLength } from './sphere.ts'
import { ground, sample, surface, type World } from './terrain.ts'
import { common } from './shaders.ts'

// Use the same cargo, timing and distance along a route in every chart.
// Only project legs within reach of this chart. A convoy can straddle a
// corner, so place each wagon independently by distance from the origin.
function schedule({ planet, frame }: Atlas, {paths,channels}: NonNullable<World['districts']>) {
  const { grid, seed } = planet
  const lines = []
  for (const route of civilisation(planet).routes) {
    const { path, traffic, sea, rail, cargo, net } = route
    const road = paths.get(route)
    if (!sea && !road) continue
    if (!traffic) continue
    const leg = []
    let total = 0
    for (let k = 1; k < path.length; k++) {
      const i = path[k-1], j = path[k]
      const start = total
      total += reachLength(grid, i, j) * 1000
      if (frame[6]*grid.x[i] + frame[7]*grid.y[i] + frame[8]*grid.z[i] < .97) continue
      // Enter and leave between the piers before turning onto the sea leg.
      const departure = k === 1 && channels.get(i)
      const arrival = k === path.length-1 && channels.get(j)
      const points = sea ? [
        ...(departure || [project(frame, [grid.x[i],grid.y[i],grid.z[i]])]),
        ...(arrival ? [...arrival].reverse() : [project(frame, [grid.x[j],grid.y[j],grid.z[j]])]),
      ] : road?.get(k)
      if (!points) continue
      // Survey points cluster in tight bends. Allocate time by road length
      // so the spacing between train cars stays consistent through a curve.
      let lengthSum = 0, at = start
      for (let n = 1; n < points.length; n++)
        lengthSum += Math.hypot(points[n].x-points[n-1].x, points[n].z-points[n-1].z)
      for (let n = 1; n < points.length; n++) {
        const a = points[n-1], b = points[n]
        const dx = b.x-a.x, dz = b.z-a.z, length = Math.hypot(dx,dz)
        if (!length) continue
        const end = at + (total-start)*length/lengthSum
        leg.push({ ...a, start: at, end, dx: dx/length, dz: dz/length, length })
        at = end
      }
    }
    if (!leg.length) continue
    const key = hash(path[0], path[path.length-1], seed)
    const gap = sea ? 12000 : rail ? 5800 : 1400
    const count = Math.max(1, Math.ceil(total / gap * Math.min(1, traffic / 110)))
    const spacing = total / count
    const phase = spacing * (key / 4294967296)
    const good = cargo.indexOf(Math.max(...cargo))
    const speed = (sea ? 9 : rail ? 24 : 16) * (Math.sign(net[good]) || 1)
    const paint = [0xe6bf77,0x964633,0x393e44,0xca7540,0x7d919e,0x936945][good]
    for (const l of leg) lines.push({ ...l, sea, rail, spacing, phase, speed, paint })
  }
  return lines
}

export const vehicleVert = common + `
layout(location=0) in vec4 base;
layout(location=1) in vec4 body;
layout(location=2) in vec4 paint;
out vec3 rgb;
void main(){
  int f=gl_VertexID/6, k=gl_VertexID%6;
  float u=(k==1||k==2||k==4)?1.:-1.,v=(k==0||k==1||k==3)?0.:1.;
  float side=f%2==0?1.:-1.;
  vec3 q=f==4?vec3(u,1.,v):f<2?vec3(side,v,u):vec3(u,v,side);
  vec3 n=f==4?vec3(0.,1.,0.):f<2?vec3(side,0.,0.):vec3(0.,0.,side);
  mat2 axis=mat2(body.zw,-body.w,body.z);
  n.xz=axis*n.xz;
  vec3 p=vec3(base.x-origin.x,base.y,base.z-origin.y);
  p.xz+=axis*(q.xz*body.xy);
  p.y+=q.y*base.w+paint.w*q.x;
  rgb=fog(paint.rgb*(.54+.77*sunlight(sun.y)*max(dot(n,sun),0.)),p);
  gl_Position=vp*vec4(curved(p),1.);
}`
export const vehicleFrag = `#version 300 es
precision highp float;
in vec3 rgb;
out vec4 color;
void main(){color=vec4(rgb,1.);}`

export function freight(gl: WebGL2RenderingContext) {
  const vao = gl.createVertexArray()
  const buffer = gl.createBuffer()
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  for (let i = 0; i < 3; i++) {
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, 16*i)
    gl.vertexAttribDivisor(i, 1)
  }
  gl.bindVertexArray(null)
  function roadHeight(world: World, x: number, z: number) {
    return deckHeight(world, x, z) ?? surface(world, x, z)
  }
  const boxes: number[] = []
  let chart: Atlas | undefined, lines: ReturnType<typeof schedule> = []
  return (world: World, time: number, x: number, z: number) => {
    if (!world.atlas || !world.districts) return
    if (chart !== world.atlas) {
      chart = world.atlas
      lines = schedule(chart, world.districts)
    }
    boxes.length = 0
    for (const l of lines) {
      const { dx, dz, speed, sea, rail, phase, spacing, length, start, end, paint } = l
      const reach = sea ? 6500 : rail ? 4000 : 1800
      if (Math.max(Math.abs(l.x-x), Math.abs(l.z-z)) > reach+length) continue
      const sign = Math.sign(speed)
      const phaseAtStart = (phase + time*speed - start) % spacing
      const wagons = rail ? 9 : 1
      for (let k = 0; k < wagons; k++) {
        const offset = (phaseAtStart - sign * k * 16 + 2 * spacing) % spacing
        for (let d = offset; d < end-start; d += spacing) {
          const along = d*length/(end-start)
          const lane = sea || rail ? 0 : 1.8*sign
          const a = l.x + dx*along - dz*lane, b = l.z + dz*along + dx*lane
          if ((a-x)**2 + (b-z)**2 > reach**2) continue
          if (sea && (ground(world,a,b) > -3 || sample(world.water,a,b) > 0)) continue
          const y = sea ? 0 : roadHeight(world,a,b)
          const slope = sea ? 0 : (roadHeight(world,a+dx*5,b+dz*5)-roadHeight(world,a-dx*5,b-dz*5))/10
          if (Math.abs(slope) > .3) continue
          function box(shift: number, floor: number, len: number, width: number, h: number, color: number) {
            const u = shift*sign
            boxes.push(a+dx*u, y+floor+h*.5+slope*u, b+dz*u,h*.5, len*.5,width*.5,dx,dz,
              (color >> 16)/255, ((color >> 8)&255)/255, (color&255)/255, slope*len*.5)
          }
          if (sea) {
            box(0,-2,72,16,8,0x374756)
            box(39,-1,6,9,7,0x374756)
            box(-23,6,12,15,12,0xe5e5dd)
            box(-23,14,13,16,2,0x294554)
            for (let j = 0; j < 4; j++) box(-9+12*j,6,11,13,6,j%2 ? paint : 0x98472a)
          } else {
            box(0,0,rail ? 15 : 10,2.4,1,0x323336)
            box(rail ? 0 : -1.5,1,rail ? 14 : 7,rail ? 3 : 2.5,3,rail && !k ? 0xe59a26 : paint)
            if (!rail) box(3.5,1,2.8,2.4,2.2,0xdedfdc)
          }
        }
      }
    }
    if (!boxes.length) return
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(boxes), gl.STREAM_DRAW)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, boxes.length / 12)
  }
}
