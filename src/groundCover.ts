import { lighting } from './sky.ts'

type Compiler = (gl: WebGL2RenderingContext, vertex: string, fragment: string) => WebGLProgram

export const groundPlacement = `
// Near eye level, extend the treeline beyond the central, evenly spaced
// part of the mesh. Invert only enough of the far grid to find a cell.
vec2 nodeAt(vec2 xy){
  float stepSize=span*(tilt==0.?1.01:2.7)/float(side-1);
  if(tilt==0. || max(abs(xy.x),abs(xy.y))<1.35*inner*span)
    return xy/stepSize+float(side/2);
  vec2 lo=vec2(0.),hi=vec2(side-1);
  for(int j=0;j<10;j++){
    vec2 mid=floor((lo+hi)*.5);
    bvec2 lower=lessThanEqual(offset(mid),xy);
    lo=mix(lo,mid,lower);
    hi=mix(mid,hi,lower);
  }
  return lo+(xy-offset(lo))/(offset(lo+1.)-offset(lo));
}

// Use the same triangle diagonal as the terrain strip. This keeps small
// objects rooted even where the surrounding mesh is relatively coarse.
vec3 floorAt(vec2 node){
  ivec2 ij=ivec2(floor(node));
  vec2 f=fract(node);
  vec2 spacing=offset(vec2(ij+1))-offset(vec2(ij));
  int flip=f.x+f.y>1.?1:0;
  ij+=flip;
  int d=1-2*flip;
  float h=heightAt(ij);
  vec2 rise=vec2(heightAt(ij+ivec2(d,0)),heightAt(ij+ivec2(0,d)))-h;
  return vec3(rise*float(d)/spacing,h+dot(rise,abs(f-float(flip))));
}

`

// Each 128 m latitude band tiles its longitude in blocks of 16 × 16 sites.
// The sites keep their positions and species as the camera moves.
export function groundCover(gl: WebGL2RenderingContext, compile: Compiler, shared: string) {
  const program = compile(gl, `#version 300 es
${shared}
${groundPlacement}
uniform int columns, stride;
out vec3 localPoint, tint, crown, toEye;
out vec2 shadow;
flat out int kind;

uint hash(uint x){
  x=(x^(x>>16u))*0x7feb352du;
  x=(x^(x>>15u))*0x846ca68bu;
  return x^(x>>16u);
}
vec4 traits(uint key){
  return vec4(uvec4(hash(key))>>uvec4(0,8,16,24)&255u)/255.;
}
uint address(ivec2 cell){
  return uint(cell.x)+uint(cell.y)*0x9e3779b1u;
}

void main(){
  gl_Position=vec4(2.,2.,2.,1.);
  const float tau=6.28318530718;
  ivec2 index=ivec2(gl_InstanceID%columns,gl_InstanceID/columns)-columns/2;
  float stepAngle=8./R;
  float lat0=atan(frame[2].y,length(frame[2].xz));
  int row=(int(floor(lat0/(stepAngle*float(stride))))+index.y)*stride;
  float bandLat=float((row&-16)+8)*stepAngle;
  int count=16*max(1,int(round(tau*cos(bandLat)/(16.*stepAngle))));
  float center=atan(frame[2].x,frame[2].z)*float(count)/tau;
  int col=(int(floor(center/float(stride)))+index.x)*stride;
  if(abs(float(col)-center)>=.5*float(count))return;
  // Follow one random child of each square down to an eight-metre site.
  // A coarser view keeps a subset of the same trees. Choosing the child
  // in both dimensions avoids retaining entire rows when thinning.
  ivec2 cell=ivec2((col+count)%count,row);
  bool thin=false;
  for(int s=stride;s>0;s>>=1){
    uint pick=hash(address(cell&(-2*s))^uint(s));
    ivec2 child=ivec2(pick,pick>>8u)&s;
    if(s==stride)thin=any(notEqual(cell&s,child));
    else cell|=child;
  }
  uint key=hash(address(cell));
  vec4 a=traits(key), b=traits(key+1u);
  vec2 spot=vec2(cell)+.5+(a.xy-.5)*1.22;
  float lat=spot.y*stepAngle;
  if(abs(lat)>1.570796)return;
  float lon=tau*spot.x/float(count);
  vec3 p=vec3(sin(lon)*cos(lat),sin(lat),cos(lon)*cos(lat));
  vec2 xy=(p*frame).xy*R;
  float reach=tilt>0.?max(.94*span,210.):.50*span;
  float range=(tilt>0.?length(xy):max(abs(xy.x),abs(xy.y)))/reach;
  if(range>1. || streetAt(xy).a>.2)return;
  vec2 node=nodeAt(xy);
  vec2 uv=(node+.5)/float(side);
  if(textureLod(groundMap,uv,0.).a>.03)return;
  vec3 ground=floorAt(node);
  float h=ground.z, grade=length(ground.xy);
  if(h<.35 || grade>.88)return;
  vec4 site=textureLod(materialMap,uv,0.);
  vec4 grove=field(twist*(R*p)/68.);
  float cold=h+latitudeCooling(p.y);
  float cover=woodland(site.b,cold,grove)
    *(1.-smoothstep(.28,.72,grade))*smoothstep(.35,5.,h);
  bool tree=a.z<cover;
  if(!tree && (cold>3350. || a.w>.053+.21*grade+.11*site.a || span>950.))return;
  float warmth=.96-cold/3700., dry=1.-smoothstep(.31,.67,site.b);
  bool broad=warmth+.13*grove.w+.09*(site.b-.5)+.25*(b.x-.5)-.09*(1.-cover)>.49;
  float tropical=smoothstep(.64,.81,warmth)*smoothstep(.45,.71,site.b);
  // Neighbouring mature trees can interlock over the eight-metre sites.
  // Younger trees occupy the lower storey and the edges of clearings.
  float mature=sqrt(cover)*smoothstep(.06,.22,b.z);
  float height=mix(1.7+9.*b.z,(broad?18.+7.*tropical:23.)+9.*(b.z-.5),mature);
  float size=tree ? height*(1.+.17*grove.z) : .32+1.65*b.z*b.z;
  if(!tree)size*=1.-smoothstep(510.,950.,span);
  if(tilt>0.)size*=1.-smoothstep(.32+.28*b.x,.93+.07*grove.y,range);
  size*=1.-smoothstep(2400.,5000.,span);
  float footprint=reach/.94;
  if(thin)size*=1.-smoothstep(340.+70.*a.w,460.,footprint/float(stride));
  if(size<.14)return;
  float aim;
  vec3 origin=eye(aim);
  if(tilt>0. && origin.z<h+size*1.1 && length(origin.xy-xy)<size*.42)return;
  int id=gl_VertexID;
  if(id<4){
    // Ground shadow under the crown, shifted away from the sun.
    shadow=vec2(id%2,id/2)*2.-1.;
    vec2 shift=-sun.xy/max(.001,length(sun.xy));
    vec2 base=xy+size*(shift*(.38+.77*shadow.x)+vec2(-shift.y,shift.x)*shadow.y*(tree?.33:.85));
    localPoint=position(base,floorAt(nodeAt(base)).z+.085);
    kind=0;
    tint=vec3(.035,.045,.059);
  }else{
    // Five joined strips shape a narrow trunk and a faceted crown.
    // Repeated endpoints separate strips without additional draw calls.
    int band=(id-4)/14, v=clamp((id-4)%14-1,0,11);
    if(band>=5 && !tree)return;
    int ring=band+v%2, edge=(v/2)%5;
    float angle=tau*(.2*float(edge)+b.w);
    vec4 shape=traits(key+uint(edge)+3u);
    vec3 foliage=broad ? mix(vec3(.117,.273,.114),vec3(.372,.486,.198),b.y) :
      mix(vec3(.066,.191,.144),vec3(.228,.36,.19),b.y);
    if(broad)foliage*=vec3(1.)+dry*vec3(.26,.018,-.13)-tropical*vec3(.33,.11,.08);
    // Exposed broadleaf trees spread above a high trunk. In colder
    // stands the lower whorls stay close to the ground.
    float lift=(a.w-.5)*.27-.13*(1.-mature);
    lift=broad?lift+.22*dry+.12*tropical:lift*.56;
    float middle=broad?.65:.36;
    float z,r;
    if(!tree){
      z=float[6](-.65,.03,.38,.63,.78,.85)[ring];
      r=float[6](.61,.91,.85,.58,.35,0.)[ring];
      kind=3;
      tint=mix(vec3(.29,.26,.23),vec3(.57,.53,.44),b.y);
    }else if(band<5){
      z=broad ? float[6](-.08,.42,.33,.60,.85,.96)[ring] : float[6](-.08,.30,.15,.54,.42,1.)[ring];
      r=broad ? float[6](.018,.012,.19,.36,.29,0.)[ring] : float[6](.018,.012,.267,.092,.208,0.)[ring];
      // As sites thin out, one crown represents a small group of trees.
      if(ring>1)r*=(.88+.24*a.w+.15*dry)*mix(1.,clamp(footprint/365.,1.,2.05),cover);
      kind=band==0 ? 1 : 2;
      tint=kind==1 ? vec3(.225,.151,.093) : foliage;
      tint*=.68+.46*z;
    }else{
      // As individual trees resolve, break up the silhouette with
      // three off-center clusters joined to the main crown.
      int branch=(band-5)/2;
      ring=(band-5)%2+v%2;
      vec4 shoot=traits(key+uint(branch)+11u);
      float scale=1.-smoothstep(205.,315.,span);
      float azimuth=2.0944*(float(branch)+shoot.x*.45)+tau*b.w;
      float extent=(broad?.190:.103)*(.86+.31*shoot.w);
      vec2 outwards=vec2(cos(azimuth),sin(azimuth))*extent*scale;
      middle=(broad?.49:.27)+.14*float(branch)+.09*shoot.y;
      z=middle+(float(ring)-1.)*scale*(broad?.22:.18);
      r=ring==1?extent*.92*scale:0.;
      kind=2;
      tint=foliage*(.81+.27*shoot.z);
      xy+=size*outwards*(ring==1?1.:.60);
    }
    if(tree && (ring>0 || band>=5)){
      z+=lift*(1.-z);
      middle+=lift*(1.-middle);
    }
    vec2 radial=vec2(cos(angle),sin(angle))*r*(.84+.37*shape.x);
    vec2 lean=(b.xy-.5)*z*(tree?.13:.45);
    z+=(shape.y-.5)*r*.59;
    crown=vec3(radial,z-middle)*size;
    localPoint=position(xy+size*(radial+lean),h+size*z);
    toEye=tilt>0.?origin-localPoint:vec3(0,0,1);
    shadow=vec2(0.);
  }
  gl_Position=project(localPoint,origin,aim);
  if(tilt==0.)gl_Position.z=-localPoint.z/32768.;
}`, `#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;
uniform sampler3D grain;
uniform vec3 sun;
uniform bool cycle;
${lighting}
in vec3 localPoint, tint, crown, toEye;
in vec2 shadow;
flat in int kind;
out vec4 color;
void main(){
  if(kind==0){
    float alpha=.43*smoothstep(.0,.12,sun.z)*(1.-smoothstep(.0,1.,dot(shadow,shadow)));
    if(alpha<.02)discard;
    color=vec4(tint,alpha);
    return;
  }
  vec3 n=normalize(cross(dFdx(localPoint),dFdy(localPoint)));
  vec3 albedo=tint;
  if(kind==2){
    // Thin the canopy near its silhouette. Keep the gaps between sprays
    // of leaves fixed to each branch, fading them out below pixel size.
    vec3 q=crown/64.+tint;
    vec3 bunch=textureLod(grain,q*1.72,0.).xyz-.5;
    vec3 leaves=textureLod(grain,q*8.+bunch*.035,0.).xyz-.5;
    vec3 facing=normalize(vec3(crown.xy,crown.z*.43));
    float thickness=max(abs(dot(facing,normalize(toEye))),.68*smoothstep(.70,1.,facing.z));
    float detail=1.-smoothstep(.27,1.66,length(fwidth(crown)));
    if(thickness+1.9*bunch.z+1.38*leaves.x < mix(-1.,.43,detail))discard;
    n=normalize(mix(n,facing,.79)+detail*(bunch*.95+leaves*1.13));
    albedo*=1.+detail*(.53*bunch.y+.52*leaves.y+.30*bunch.z);
  }else{
    vec3 q=kind==1 ? vec3(crown.xy*32.,crown.z*2.) : crown*9.;
    vec3 fleck=textureLod(grain,q/64.,0.).xyz-.5;
    albedo*=1.+fleck.x*.45;
    n=normalize(n+fleck*.32);
  }
  float diffuse=max(0.,dot(n,sun));
  vec3 direct=cycle?sunlight(sun.z):vec3(1.);
  if(cycle)albedo*=illumination(sun.z);
  color=vec4(albedo*(vec3(.53,.585,.65)+direct*diffuse*.72),1.);
}`)
  const columns = gl.getUniformLocation(program, 'columns')
  const stride = gl.getUniformLocation(program, 'stride')
  return {
    program,
    draw(span: number, tilt: number) {
      const reach = tilt ? Math.max(.94 * span, 210) : .50 * span
      const step = 2 ** Math.max(0, Math.ceil(Math.log2(reach / (.94 * 460))))
      const width = 2 * Math.ceil(reach / (8 * step)) + 1
      gl.uniform1i(columns, width)
      gl.uniform1i(stride, step)
      if (!tilt) {
        gl.enable(gl.DEPTH_TEST)
        gl.clear(gl.DEPTH_BUFFER_BIT)
      }
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      // One shadow quad, five strips and six optional branch strips.
      const vertices = 14 * (span < 315 ? 11 : 5)
      // Overlapping soft shadows must never hide grass or other shadows.
      gl.depthMask(false)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, width * width)
      gl.depthMask(true)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 4, vertices, width * width)
      gl.disable(gl.BLEND)
      if (!tilt) gl.disable(gl.DEPTH_TEST)
    },
  }
}
