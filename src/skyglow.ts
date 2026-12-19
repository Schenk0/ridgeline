import type { Block, Site } from './cityPlan.ts'
import { common } from './shaders.ts'

// Group buildings in town coordinates so that changing charts doesn't
// move the pools of light. Empty lots, parks and highways don't contribute.
export function cityGlow(site: Site) {
  const pools = new Map<number, { x: number; z: number; level: number; weight: number }>()
  return {
    add(b: Block) {
      const dx = b.x - site.x, dz = b.z - site.z
      const u = Math.round((dx * site.c + dz * site.s) / 1500)
      const v = Math.round((dz * site.c - dx * site.s) / 1500)
      const key = u * 65536 + v
      let p = pools.get(key)
      if (!p) {
        p = { x: 0, z: 0, level: 0, weight: 0 }
        pools.set(key, p)
      }
      const w = 0.45 + b.density
      p.x += b.x * w
      p.z += b.z * w
      p.level += b.level * w
      p.weight += w
    },
    emit(write: (x: number, z: number, level: number, strength: number) => void) {
      for (const { x, z, level, weight } of pools.values()) {
        write(x / weight, z / weight, level / weight, Math.sqrt(weight / 120))
      }
    },
  }
}

// A vertical slice through each pool faces the eye. Depth testing hides
// the glow behind ridges and the existing cloud pass attenuates it.
export const glowVert = common + `
layout(location=0) in vec4 pool;
out vec2 uvGlow;
flat out float glowPower;
void main(){
  vec2 root=pool.xy-origin;
  vec2 ray=root-eye.xz;
  float d=length(ray);
  if(d<1800. || d>=28000. || abs(eye.y-pool.z)>=.56*d){gl_Position=vec4(2.,2.,2.,1.);return;}
  vec3 center=vec3(root.x,pool.z,root.y);
  float slope=abs(eye.y-pool.z)/d;
  float w=min(1.,pool.w);
  glowPower=night(center)*pool.w*smoothstep(1800.,6000.,d)*
    (1.-smoothstep(.18,.56,slope))*(1.-smoothstep(20500.,28000.,d));
  uvGlow=vec2(float(gl_VertexID%2)*2.-1.,float(gl_VertexID/2)*1.12-.12);
  vec2 p=root+vec2(-ray.y,ray.x)/d*uvGlow.x*(1350.+1100.*w);
  gl_Position=vp*vec4(curved(vec3(p.x,pool.z+uvGlow.y*(500.+900.*min(1.4,pool.w)),p.y)),1.);
}`

export const glowFrag = `#version 300 es
precision highp float;
in vec2 uvGlow;
flat in float glowPower;
out vec4 color;
void main(){
  float h=max(0.,uvGlow.y);
  float light=exp(-5.*uvGlow.x*uvGlow.x-4.3*h)*smoothstep(-.12,.02,uvGlow.y);
  light*=1.-smoothstep(.72,1.,max(abs(uvGlow.x),h));
  color=vec4(vec3(1.,.53,.21)*(.092*glowPower*light),0.);
}`
