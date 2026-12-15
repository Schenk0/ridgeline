import { smooth } from './noise.ts'
import { lattice, latticeGLSL } from './relief.ts'

// Same thermal elevation as the planet's snowline. Evaluate the top of
// the water column, never the lake bed. Sea level is a salinity proxy.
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
