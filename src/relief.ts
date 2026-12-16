// Each band is a rotated world-space lattice. Fold alternate bands into
// narrow crests, then fade out the finest shapes before the mesh undersamples them.
// Coefficients map metres to lattice cells, followed by height and fade distance.
const bands = [
  [0.0092, -0.0105, -24.5, 2450],
  [0.023, 0.016, 12.7, 2100],
  [-0.047, 0.019, -12.4, 1600],
  [0.037, -0.104, 6.8, 980],
  [0.18, 0.125, -3.1, 490],
  [-0.38, 0.155, 0.84, 150],
  [0.258, -0.76, -0.46, 75],
] as const

// Small shelves and gravel spits cross the waterline in both directions.
// The same bands drive contact heights, mesh normals and the distant contour.
const shoreBands = [
  [0.029, -0.015, 2.45],
  [0.043, 0.067, 1.18],
  [-0.193, 0.089, 0.51],
  [0.31, 0.48, 0.17],
] as const

export function shoreRelief(x: number, z: number, seed: number) {
  let height = 0
  for (const [a, b, gain] of shoreBands) {
    height += gain * lattice(a * x - b * z, b * x + a * z, seed)
  }
  return height
}

// A sharp absolute value flips the entire lighting normal at zero. Round
// just the crest, using the derivative of the same curve in the shader.
const shoulder = 0.085
function fold(n: number) {
  return Math.abs(n) < shoulder ? 0.5 * ((n * n) / shoulder + shoulder) : Math.abs(n)
}

// Match the unsigned hash used by the GPU, including negative coordinates.
function value(i: number, j: number, seed: number) {
  let k = Math.imul(i, 0x9e3779b1) ^ Math.imul(j, 0x85ebca77) ^ seed
  k = Math.imul(k ^ (k >>> 16), 0x7feb352d)
  k = Math.imul(k ^ (k >>> 15), 0x846ca68b)
  return (k >>> 8) / 16777216 - 0.5
}

export function lattice(u: number, v: number, seed: number) {
  const i = Math.floor(u),
    j = Math.floor(v)
  const s = (u - i) ** 2 * (3 - 2 * (u - i)),
    t = (v - j) ** 2 * (3 - 2 * (v - j))
  return (
    (1 - t) * ((1 - s) * value(i, j, seed) + s * value(i + 1, j, seed)) +
    t * ((1 - s) * value(i, j + 1, seed) + s * value(i + 1, j + 1, seed))
  )
}

export function relief(x: number, z: number, seed: number, bedrock: number) {
  // Bend the local axes so narrow ribs do not all strike in the same
  // compass direction. Only warp the short bands to preserve broad divides.
  const dx = 31 * lattice(0.014 * x + 0.007 * z, -0.007 * x + 0.014 * z, seed)
  const dz = 27 * lattice(0.006 * x - 0.018 * z, 0.018 * x + 0.006 * z, seed)
  let height = 0
  for (const [a, b, gain, end] of bands) {
    const sx = end <= 1600 ? x + dx : x,
      sz = end <= 1600 ? z + dz : z
    const u = a * sx - b * sz,
      v = (b * sx + a * sz) * (gain < 0 ? 0.68 : 1)
    const n = lattice(u, v, seed)
    height += gain * (gain < 0 ? fold(n) - 0.18 : n)
  }
  // Tilt the exposed beds through the rock mass. The elevation axis
  // compresses some sections into ledges and steepens the intervening cuts.
  if (bedrock > 550) {
    const t = Math.min(1, (bedrock - 550) / 650)
    const layer = bedrock + 0.23 * x - 0.17 * z + 0.64 * height
    const ledge =
      12 * lattice((1.21 * x + 0.73 * z) * 0.021, layer * 0.021, seed) +
      6 * lattice((-0.97 * x + 1.26 * z) * 0.052, (layer - 0.44 * height) * 0.052, seed)
    height += t * t * (3 - 2 * t) * ledge
  }
  return height
}

export const latticeGLSL = `
uniform highp uint terrainSeed;
highp uvec4 scramble(highp uvec4 k){
  k=(k^(k>>16u))*0x7feb352du;
  return (k^(k>>15u))*0x846ca68bu;
}
highp uvec4 lattice(vec2 p){
  highp uvec2 i=uvec2(ivec2(floor(p)));
  return scramble(((i.x+uvec4(0,1,0,1))*0x9e3779b1u)^((i.y+uvec4(0,0,1,1))*0x85ebca77u)^terrainSeed);
}`

// Compute analytic derivatives alongside the displacement. The lighting
// follows the same creases at every mesh resolution.
export const reliefGLSL = latticeGLSL + `
vec3 octave(vec2 p,vec2 axis,float gain){
  mat2 basis=mat2(axis,-axis.y,axis.x);
  // Stretch the folded bands into long ribs with broken shoulders.
  if(gain<0.){basis[0].y*=.68;basis[1].y*=.68;}
  vec2 q=basis*p;
  vec4 v=vec4(lattice(q)>>8u)/16777216.-.5;
  vec2 f=fract(q),s=f*f*(3.-2.*f);
  vec2 rows=mix(v.xz,v.yw,s.x);
  float h=mix(rows.x,rows.y,s.y);
  vec2 slope=6.*f*(1.-f)*vec2(mix(v.y-v.x,v.w-v.z,s.y),rows.y-rows.x);
  if(gain<0.){
    const float width=${shoulder};
    slope*=clamp(h/width,-1.,1.);
    h=(abs(h)<width?.5*(h*h/width+width):abs(h))-.18;
  }
  return gain*vec3(h,slope*basis);
}
vec3 shoreRelief(vec2 p,float footprint){
  vec3 r=vec3(0.);
  ${shoreBands
    .map(([a, b, gain]) => {
      const end = 0.82 / Math.hypot(a, b)
      return `if(footprint<${end.toFixed(2)})r+=octave(p,vec2(${a},${b}),${gain})*(1.-smoothstep(${(end * 0.34).toFixed(2)},${end.toFixed(2)},footprint));`
    })
    .join('\n  ')}
  return r;
}
vec4 relief(vec2 p,float d,float h){
  vec3 r=vec3(0.),shortBands=vec3(0.);
  vec3 dx=vec3(0.), dz=vec3(0.);
  if(d<1600.){
    dx=octave(p,vec2(.014,-.007),31.);
    dz=octave(p,vec2(.006,.018),27.);
  }
  vec2 q=p+vec2(dx.x,dz.x);
  ${bands
    .map(([a, b, gain, end]) => {
      const target = end <= 1600 ? 'shortBands' : 'r'
      const point = end <= 1600 ? 'q' : 'p'
      return `if(d<${end}.)${target}+=octave(${point},vec2(${a},${b}),${gain})*(1.-smoothstep(${(end * 0.5).toFixed(1)},${end}.,d));`
    })
    .join('\n  ')}
  r+=shortBands;
  r.yz+=shortBands.y*dx.yz+shortBands.z*dz.yz;
  float dh=0.;
  if(h>550.&&d<1400.){
    float layer=h+dot(p,vec2(.23,-.17))+.64*r.x;
    vec3 wide=octave(vec2(dot(p,vec2(1.21,.73)),layer),vec2(.021,0.),12.);
    vec3 fine=octave(vec2(dot(p,vec2(-.97,1.26)),layer-.44*r.x),vec2(.052,0.),6.);
    wide*=smoothstep(550.,1200.,h)*(1.-smoothstep(580.,1400.,d));
    fine*=smoothstep(550.,1200.,h)*(1.-smoothstep(210.,670.,d));
    dh=wide.z+fine.z;
    r.x+=wide.x+fine.x;
    r.yz=r.yz*(1.+.64*wide.z+.2*fine.z)+vec2(1.21,.73)*wide.y+vec2(-.97,1.26)*fine.y+vec2(.23,-.17)*dh;
  }
  return vec4(r,dh);
}
`
