import { cargoPaint, carriers, ferry, tanker, tug } from './boats.ts'
import { geometry } from './mesh.ts'
import { deckHeight } from './districts.ts'
import { project, type Atlas } from './chart.ts'
import { civilisation } from './civilisation.ts'
import { hash } from './noise.ts'
import { reachLength } from './sphere.ts'
import { ground, sample, surface, type World } from './terrain.ts'
import { common } from './shaders.ts'

const cars = 9, coupling = 16, clearance = 12
const trainLength = (cars - 1) * coupling

// A locomotive at each end lets the whole train reverse at the buffers.
// Integrate a linear speed ramp in metres of cruise travel, including
// the extra time spent braking, loading and accelerating back out.
export function trainAt(length: number, phase: number, speed: number, time: number) {
  const run = length - trainLength - 2 * clearance
  const ramp = Math.min(run, 480)
  const trip = run + ramp + 8 * Math.abs(speed)
  const clock = phase + time * Math.abs(speed)
  const sign = (Math.floor(clock / trip) % 2 ? -1 : 1) * Math.sign(speed)
  const t = clock % trip
  const remaining = Math.max(0, run + ramp - t)
  const d = t < ramp ? t * t / (2 * ramp)
    : remaining < ramp ? run - remaining * remaining / (2 * ramp)
    : t - ramp / 2
  const head = clearance + trainLength + d
  return { sign, head: sign > 0 ? head : length - head }
}

// Keep the cargo and initial phase keyed to the route in every chart.
// Only project legs within reach of this chart. A convoy can straddle a
// corner, so place each wagon independently by distance from the origin.
export function schedule(
  { planet, frame }: Atlas,
  { paths, channels }: Pick<NonNullable<World['districts']>, 'paths' | 'channels'>,
) {
  const { grid, seed } = planet
  const lines = []
  const { routes, towns } = civilisation(planet)
  for (const route of routes) {
    const { path, traffic, sea, rail, cargo, net } = route
    const road = paths.get(route)
    if (!sea && !road) continue
    if (!traffic) continue
    const leg = []
    let total = 0
    for (let k = 1; k < path.length; k++) {
      const i = path[k-1], j = path[k]
      const start = total
      if (!rail) total += reachLength(grid, i, j) * 1000
      if (frame[6]*grid.x[i] + frame[7]*grid.y[i] + frame[8]*grid.z[i] < .97) continue
      // Enter and leave between the piers before turning onto the sea leg.
      const departure = k === 1 && channels.get(i)
      const arrival = k === path.length-1 && channels.get(j)
      const points = sea ? [
        ...(departure || [project(frame, [grid.x[i],grid.y[i],grid.z[i]])]),
        ...(arrival ? [...arrival].reverse() : [project(frame, [grid.x[j],grid.y[j],grid.z[j]])]),
      ] : road?.get(k)
      if (!points) continue
      // A city entrance can cut almost an entire regional leg. Trains run
      // on surveyed metres, including across the remaining leg boundaries.
      let lengthSum = 0, at = start
      if (!rail) {
        for (let n = 1; n < points.length; n++)
          lengthSum += Math.hypot(points[n].x-points[n-1].x, points[n].z-points[n-1].z)
      }
      for (let n = 1; n < points.length; n++) {
        const a = points[n-1], b = points[n]
        const dx = b.x-a.x, dz = b.z-a.z, length = Math.hypot(dx,dz)
        if (!length) continue
        const end = at + (rail ? length : (total-start)*length/lengthSum)
        leg.push({ ...a, start: at, end, dx: dx/length, dz: dz/length, length })
        at = end
      }
      if (rail) total = at
    }
    if (!leg.length || (rail && total <= trainLength + 2 * clearance)) continue
    const key = hash(path[0], path[path.length-1], seed)
    const gap = sea ? 12000 : 1400
    const count = rail ? 1 : Math.max(1, Math.ceil(total / gap * Math.min(1, traffic / 110)))
    const spacing = total / count
    const phase = spacing * (key / 4294967296)
    const good = cargo.indexOf(Math.max(...cargo))
    const speed = (sea ? 9 : rail ? 24 : 16) * (Math.sign(net[good]) || 1)
    const ship = sea ? carriers[good] : undefined
    // Keep occasional background traffic halfway between freighters. These
    // vessels carry no simulated load and never replace a shipment.
    const extra = sea && key % 4 === 0
      ? total < 10000 ? tug : towns[route.from].industry || towns[route.to].industry ? tanker : ferry
      : undefined
    for (const l of leg) {
      const line = { ...l, key, ship, rail, spacing, phase, speed, paint: cargoPaint[good] }
      lines.push(line)
      if (extra) lines.push({ ...line, ship: extra, phase: (phase + spacing / 2) % spacing, paint: 0 })
    }
  }
  return lines
}

// Boats supply mesh positions and normals in the slots used for box instances
// on land. A nonzero heading places the entire mesh on its sea route.
export const vehicleVert = common + `
layout(location=0) in vec4 base;
layout(location=1) in vec4 body;
layout(location=2) in vec4 paint;
uniform vec4 boat;
out vec3 rgb;
void main(){
  vec3 p,n;
  if(boat.zw!=vec2(0.)){
    mat2 axis=mat2(boat.zw,-boat.w,boat.z);
    p=base.xyz;
    p.xz=boat.xy-origin+axis*p.xz;
    n=body.xyz;
    n.xz=axis*n.xz;
  }else{
    int f=gl_VertexID/6, k=gl_VertexID%6;
    float u=(k==1||k==2||k==4)?1.:-1.,v=(k==0||k==1||k==3)?-1.:1.;
    float side=f%2==0?1.:-1.;
    vec3 q=f==4?vec3(u,1.,v):f<2?vec3(side,v,u):vec3(u,v,side);
    n=f==4?vec3(0.,1.,0.):f<2?vec3(side,0.,0.):vec3(0.,0.,side);
    mat2 axis=mat2(body.zw,-body.w,body.z);
    n.xz=axis*n.xz;
    p=vec3(base.x-origin.x,base.y,base.z-origin.y);
    p.xz+=axis*(q.xz*body.xy);
    p.y+=q.y*base.w+paint.w*q.x;
  }
  rgb=fog(paint.rgb*(.54+.77*sunlight(sun.y)*max(dot(n,sun),0.)),p);
  gl_Position=vp*vec4(curved(p),1.);
}`
export const vehicleFrag = `#version 300 es
precision highp float;
in vec3 rgb;
out vec4 color;
void main(){color=vec4(rgb,1.);}`

export function freight(gl: WebGL2RenderingContext, program: WebGLProgram) {
  const ships = new Map([...carriers, tanker, ferry, tug].map(build => [build, geometry(gl, build().vertices)]))
  const boat = gl.getUniformLocation(program, 'boat')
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
  return (world: World, time: number, x: number, z: number, lights?: number[]) => {
    if (!world.atlas || !world.districts) return
    if (chart !== world.atlas) {
      chart = world.atlas
      lines = schedule(chart, world.districts)
    }
    boxes.length = 0
    for (const l of lines) {
      const { dx, dz, speed, ship, rail, phase, spacing, length, start, end, paint } = l
      const reach = ship ? 6500 : rail ? 4000 : 1800
      const range = lights && !ship ? rail ? 20000 : 11000 : reach
      if (Math.max(Math.abs(l.x-x), Math.abs(l.z-z)) > range+length) continue
      const train = rail ? trainAt(spacing, phase, speed, time) : undefined
      const sign = train?.sign ?? Math.sign(speed)
      const phaseAtStart = train ? train.head - start : (phase + time*speed - start) % spacing
      const wagons = rail ? cars : 1
      for (let k = 0; k < wagons; k++) {
        const offset = train ? phaseAtStart - sign * k * coupling : (phaseAtStart + spacing) % spacing
        if (offset < 0) continue
        for (let d = offset; d < end-start; d += spacing) {
          const along = d*length/(end-start)
          const lane = ship || rail ? 0 : 1.8*sign
          const a = l.x + dx*along - dz*lane, b = l.z + dz*along + dx*lane
          const distance2 = (a-x)**2 + (b-z)**2
          if (distance2 > range**2) continue
          if (ship) {
            if (ground(world,a,b) > -3 || sample(world.water,a,b) > 0) continue
            gl.uniform4f(boat,a,b,sign*dx,sign*dz)
            ships.get(ship)!()
            continue
          }
          const close = distance2 <= reach**2
          const slope = close ? (roadHeight(world,a+dx*5,b+dz*5)-roadHeight(world,a-dx*5,b-dz*5))/10 : 0
          if (Math.abs(slope) > .3) continue
          const y = close ? roadHeight(world,a,b) : 0
          if (lights) {
            // Use each car's own tangent through bends and reverse both ends
            // when the cargo flow changes direction.
            const u = sign * (rail ? 7.7 : 5.2)
            // Negative values carry a resolved elevation, including bridge decks.
            const lamp = (offset: number, height: number, kind: number) => {
              lights.push(a+dx*offset, b+dz*offset, close ? -(y+height+slope*offset) : height, kind)
            }
            if (!k) lamp(u, rail ? 3.2 : 1.4, rail ? 4 : 3)
            if (rail && k) lamp(0, 4.1, 5)
            if (k === wagons-1) lamp(-u, 1.6, rail ? 6 : 7)
          }
          if (!close) continue
          function box(shift: number, floor: number, len: number, width: number, h: number, color: number) {
            const u = shift*sign*(rail && k === cars-1 ? -1 : 1)
            boxes.push(a+dx*u, y+floor+h*.5+slope*u, b+dz*u,h*.5, len*.5,width*.5,dx,dz,
              (color >> 16)/255, ((color >> 8)&255)/255, (color&255)/255, slope*len*.5)
          }
          if (!rail) {
            box(0,0,10,2.4,1,0x323336)
            box(-1.5,1,7,2.5,3,paint)
            box(3.5,1,2.8,2.4,2.2,0xdedfdc)
          } else {
            for (const axle of [-5,5]) box(axle,0,3.2,2.2,.9,0x232327)
            box(0,.9,15.8,2.8,.45,0x39393a)
            if (!k || k === cars-1) {
              box(0,1.35,15,3,2,0xe59a26)
              box(4.5,3.35,4,3,.95,0x213642)
              box(4.5,4.3,4.5,3.2,.25,0xf5c354)
              box(-2.5,3.35,9,2.5,.5,0x474345)
            } else {
              box(0,1.35,14.4,3,2.8,paint)
              if (paint === 0x393e44 || paint === 0x964633) box(0,4.15,13,2.5,.18,0x292527)
            }
          }
        }
      }
    }
    if (!boxes.length) return
    gl.uniform4f(boat,0,0,0,0)
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(boxes), gl.STREAM_DRAW)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, boxes.length / 12)
  }
}
