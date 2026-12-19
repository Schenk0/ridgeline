import { latitudeCooling } from './climate.ts'
import type { sphere } from './sphere.ts'
import { smooth } from './noise.ts'
import { lattice, latticeGLSL } from './relief.ts'

// Today's ice follows the final drainage, independently of past glacial
// erosion. Accumulate snowfall in equivalent km² and melt it downslope.
// Lakes terminate tongues. The remaining flux sets a bounded thickness.
export function glaciers(grid: ReturnType<typeof sphere>, height: Float32Array, rain: Float32Array,
  lakes: Float32Array, receiver: Int32Array, order: Int32Array) {
  const flux = new Float32Array(height.length)
  const thickness = new Uint8Array(height.length)
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k], j = receiver[i]
    if (lakes[i] || height[i] <= 0) continue
    const cold = height[i] + latitudeCooling(grid.y[i])
    const snow = smooth(2990, 3440, cold)
    const balance = rain[i] * snow - (1 - snow) * 0.6
    const supply = flux[i] * smooth(2050, 3200, cold) + grid.area[i] * balance
    if (supply <= 0) continue
    thickness[i] = Math.round(160 * supply / (supply + 5))
    if (j >= 0) flux[j] += supply
  }
  return thickness
}

// Sample the same warped, planet-fixed grain as the map. Broken slabs
// concentrate near the pack margin. Leave room below for the submerged keel.
export function freeboard(latitude: number, bed: number, hill: Float64Array, spur: Float64Array, ledge: Float64Array) {
  const belt = smooth(0.85, 0.91, Math.abs(latitude)) * (1 - smooth(0.94, 1, Math.abs(latitude)))
  const edge = Math.min(hill[0] + 0.33 * spur[2], spur[0] + 0.14 * ledge[1])
  const slab = smooth(0.31, 0.48, edge)
  return belt * slab * smooth(60, 130, -bed) * Math.min(-bed * 0.1, 42 + 28 * hill[3] + 8 * spur[1] + 5 * ledge[0])
}

export const iceRelief = `
float freeboard(float latitude,float bed,vec4 hill,vec4 spur,vec4 ledge){
  float belt=smoothstep(.85,.91,abs(latitude))*(1.-smoothstep(.94,1.,abs(latitude)));
  float edge=min(hill.x+.33*spur.z,spur.x+.14*ledge.y);
  float slab=smoothstep(.31,.48,edge);
  return belt*slab*smoothstep(60.,130.,-bed)*min(-bed*.1,42.+28.*hill.w+8.*spur.y+5.*ledge.x);
}`

// Freezing uses the colder annual climate. Evaluate the top of
// the water column, never the lake bed. Sea level is a salinity proxy.
// Slice the interpolated slab above the zero plateau so its outline
// follows an elevation contour instead of exposing entire mesh cells.
export const iceEdge = 0.375
const freshwater = 3200, marine = 3500
const bands = [
  [7, 5, 550], [-17, 29, 270], [103, 64, 125], [-394, 501, 55],
  [1760, 940, 40], [3340, -4170, 22], [-9350, 12700, 9],
] as const
const margin = 150
const limit = margin + bands.reduce((sum, band) => sum + band[2] / 2, 0)

// The margin crosses longitude seams and poles in planet coordinates.
// The same 0.5 boundary controls tire contact and the opaque ice surface.
export function iceCover(x: number, y: number, z: number, level: number, seed: number) {
  let cold = level + 4500 * Math.abs(y) ** 3 - marine + (marine - freshwater) * smooth(0, 8, level)
  if (Math.abs(cold) > limit) return cold > 0 ? 1 : 0
  const u = x + 0.31 * y, v = z - 0.21 * y
  for (const [a, b, gain] of bands) cold += gain * lattice(a * u - b * v, b * u + a * v, seed)
  return smooth(-margin, margin, cold)
}

// The flight renderer already includes the terrain lattice.
export const iceShading = `
float frostNoise(vec2 p){
  vec4 v=vec4(lattice(p)>>8u)/16777216.-.5;
  vec2 s=smoothstep(vec2(0.),vec2(1.),fract(p));
  vec2 rows=mix(v.xz,v.yw,s.x);
  return mix(rows.x,rows.y,s.y);
}
float iceCover(vec3 q,float level){
  float cold=level+4500.*abs(q.y)*q.y*q.y-${marine}.+${marine - freshwater}.*smoothstep(0.,8.,level);
  if(abs(cold)>${limit.toFixed(1)})return step(0.,cold);
  vec2 p=q.xz+vec2(.31,-.21)*q.y;
  ${bands.map(([a, b, gain]) => `cold+=${gain}.*frostNoise(mat2(${a}.,${b}.,${-b}.,${a}.)*p);`).join('\n  ')}
  return smoothstep(-${margin}.,${margin}.,cold);
}
// A crease through a triangulated stress field changes direction abruptly.
float fracture(vec2 p){
  vec4 v=vec4(lattice(p)>>8u)/16777216.-.5;
  vec2 s=fract(p);
  return v.x+dot(s,v.yz-v.x)+max(0.,s.x+s.y-1.)*(v.x-v.y-v.z+v.w);
}
// Folded bands of debris along the margins and blue crevasses across
// the higher, stressed ice. The thickness field follows the valley floor.
vec3 glacierColor(vec3 q,float thickness,float span){
  vec2 p=320.*(q.xz+vec2(.31,-.21)*q.y);
  float fold=frostNoise(p*2.7);
  float drift=frostNoise(p*9.+fold);
  float rib=thickness*.18+fold*4.+drift;
  float cuts=fracture(mat2(11.,-2.,2.,4.)*p+vec2(fold,drift)*.7);
  float line=abs(cuts+.12*drift+.08*sin(rib));
  float stress=smoothstep(-.24,.19,drift-.6*fold)*(1.-smoothstep(2.,16.,span));
  float crack=(1.-smoothstep(.0,.029,line))*stress;
  float debris=(1.-smoothstep(.1,.45,abs(sin(rib))))*(1.-smoothstep(20.,50.,thickness));
  vec3 ice=mix(vec3(.36,.64,.74),vec3(.90,.95,.98),smoothstep(-.5,.18,fold+.13*cos(rib)+.24*drift));
  float lip=smoothstep(.01,.035,line)*(1.-smoothstep(.035,.08,line));
  return ice*(1.-.48*crack-.32*debris)+.14*lip*stress+.08*drift;
}
vec3 bergColor(vec3 q,float h,float up,float sunward){
  vec2 p=q.xz*320.;
  float layer=frostNoise(p*8.);
  float grain=fracture(p*38.+layer);
  float stripe=sin(h*.51+8.*layer+grain);
  float cap=smoothstep(.82,.99,up+.1*layer)*smoothstep(0.,6.,h);
  vec3 face=mix(vec3(.18,.49,.59),vec3(.55,.81,.92),smoothstep(0.,19.,h));
  vec3 ice=mix(face+.022*stripe,vec3(.88,.94,.98),cap);
  return ice*(.58+.46*max(0.,sunward)+.14*up+.18*layer+.16*grain);
}
// Wind-scoured blue ice, snow patches and broken stress cracks. The
// texture stays fixed to the sphere as the flight chart moves beneath it.
vec3 iceColor(vec3 q,float cover){
  vec2 p=320.*(q.xz+vec2(.31,-.21)*q.y);
  float span=length(fwidth(p));
  float field=frostNoise(p*.48);
  vec2 wind=mat2(1.7,-2.,2.,1.7)*p;
  float drift=frostNoise(wind+field);
  float eddy=frostNoise(mat2(-9.,4.,-4.,-9.)*p+drift);
  vec2 blown=wind+vec2(.16*eddy,.08*eddy+.17*drift);
  float dust=frostNoise(blown*vec2(3.2,9.))*(1.-smoothstep(.009,.045,span));
  float streak=frostNoise(blown*vec2(8.,39.)+dust)*(1.-smoothstep(.002,.013,span));
  float snow=smoothstep(-.25,.34,field+.60*drift+.25*eddy+.33*dust+.22*streak+.41*(cover-.95));
  vec3 c=mix(vec3(.43,.64,.76),vec3(.88,.94,.98),snow);
  // Pressure ridges have a pale lip and a blue, shaded lee side.
  float ridge=fracture(p*.83+field)+.075*eddy+.026*dust;
  float edge=1.-smoothstep(.0,.042+span,abs(ridge));
  c+=vec3(.28,.22,.15)*edge*clamp(ridge/(.006+span),-1.,1.)*(1.-smoothstep(.02,.11,span));
  if(span<.075){
    float grain=frostNoise(p*475.+streak)*(1.-smoothstep(.0003,.0025,span));
    float seam=abs(fracture(mat2(2.7,1.9,-1.9,2.7)*p)+.12*dust+.025*streak);
    float crack=abs(fracture(6.*wind)+.13*streak);
    float line=1.-smoothstep(.0,.009+span*2.,seam);
    float lip=1.-smoothstep(.01,.026+span*2.,seam);
    float branch=1.-smoothstep(.0,.013+span*5.,crack);
    c+=(.11*lip-.45*line)*smoothstep(-.19,.08,drift)*(1.-smoothstep(.003,.060,span));
    c-=.28*branch*(1.-smoothstep(.03,.24,seam))*(1.-smoothstep(.0008,.009,span));
    c+=.16*grain+.08*streak;
  }
  return c+.091*dust+.052*drift;
}`

export const iceGLSL = latticeGLSL + iceShading
