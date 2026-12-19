import { pavedLength } from './airports.ts'
import { atmosphere, celestial, clouds, lighting, weather } from './sky.ts'
import { latitudeGLSL } from './climate.ts'
import { bases } from './infrastructure.ts'
import { lifetime, samples } from './trails.ts'
import { radiusM } from './chart.ts'
import { iceEdge, iceShading } from './ice.ts'
import { reliefGLSL } from './relief.ts'
import { standRange, silhouetteRange } from './canopy.ts'
import { overlayShader } from './overlays.ts'

// Keep height above sea level for terrain lookups and collision. Only bend
// the geometry at projection time, in a tangent frame under the camera.
export const curvatureGLSL = `
const float radiusM=${radiusM}.;
vec3 arcOffset(vec2 offset){
  vec2 a=offset/radiusM;
  float q=dot(a,a);
  // sin(angle)/angle and cos(angle)-1 without subtracting nearly equal
  // numbers at runway distances. The outermost ring ends below one radian.
  vec2 s=a*(1.-q*(1./6.-q*(1./120.-q*(1./5040.-q/362880.))));
  return vec3(s.x,-q*(.5-q*(1./24.-q*(1./720.-q/40320.))),s.y);
}
vec3 arc(vec2 p){return arcOffset(p-eye.xz);}
vec3 curved(vec3 p){
  return vec3(eye.x,p.y,eye.z)+(radiusM+p.y)*arc(p.xz);
}`

export const common = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D stoneMap;
uniform mat4 vp;
uniform vec3 eye;
// Retain the original fog branch at WebGL's default false. Folding it out
// alters GPU rounding on distant terrain even in ordinary flight.
uniform bool survey;
uniform vec2 origin;
${curvatureGLSL}
uniform vec2 horizon;
uniform mat3 planetFrame;
uniform highp samplerCube planetTerrain;
uniform highp sampler3D planetGrain;
vec3 planetDirection(vec2 p){
  vec3 r=arc(p);
  return planetFrame*vec3(r.x,-r.z,1.+r.y);
}
// Share the two broadest octaves, terrain warp and crest shapes with
// planetTerrain.ts. Local erosion and small channels stop at the cache.
const mat3 twist=mat3(.00,.80,.60, -.80,.36,-.48, -.60,-.48,.64);
vec4 octave3(vec3 p){
  vec3 t=fract(p);
  return textureLod(planetGrain,(floor(p)+t*t*(3.-2.*t)+.5)/64.,0.)*2.-1.;
}
vec4 outerTerrain(vec3 q,out vec4 hill,out vec4 spur){
  vec3 point=twist*(radiusM*q);
  hill=octave3(point/1100.);
  spur=octave3(twist*point/390.+.33*hill.xyz);
  vec4 geo=textureLod(planetTerrain,q+(152.*hill.xyz+57.*spur.xyz)/radiusM,0.);
  float rough=smoothstep(35.,950.,geo.b);
  float mountain=smoothstep(500.,2500.,geo.b)*(.4+.6*smoothstep(60.,1500.,geo.r));
  float gain=1.1+47.*rough+112.*mountain;
  float crest=hill.x*.32+.34-abs(hill.w+.27*spur.y)+.24*spur.w;
  float h=geo.r+gain*mix(.55*hill.x+.24*spur.y,crest,rough);
  return vec4(h,max(0.,geo.r+geo.g),rough,geo.a+.1*spur.x);
}
uniform highp sampler2D field;
uniform highp sampler2D geography;
uniform highp sampler2D distant;
uniform highp sampler2D farWater;
uniform sampler2D runoff;
uniform sampler2D hydrology;
uniform sampler2D grain;
uniform sampler2D climateMap;
${reliefGLSL}
uniform sampler2D shadows;
// A projected airport can straddle chart sectors, especially after recentering.
uniform vec4 fields[32];
vec4 runwayAt(vec2 p,out float number,out float twin){
  twin=0.;
  for(int i=0;i<32;i+=2){
    vec4 a=fields[i], b=fields[i+1];
    if(b.x==0.)break;
    vec2 d=p-a.xy;
    if(max(abs(d.x),abs(d.y))>b.y+1800.)continue;
    vec2 local=vec2(dot(d,a.zw),dot(d,vec2(-a.w,a.z)));
    number=local.y>=0.?b.z:mod(b.z+17.,36.)+1.;
    if(b.w>0.){
      twin=local.x<=.5*b.w?1.:-1.;
      if(twin<0.)local.x=b.w-local.x;
    }
    return vec4(local,b.xy);
  }
  number=0.;
  return vec4(1e6,1e6,0.,0.);
}
bool cleared(vec2 p){
  float number,twin;
  vec4 r=runwayAt(p,number,twin);
  if(twin!=0.)return r.x> -90. && abs(r.y)<r.w+55.;
  return (abs(r.x)<90. && abs(r.y)<r.w+55.) || (r.w>=${pavedLength / 2}. && abs(r.x-145.)<75. && abs(r.y)<191.);
}
uniform vec4 aircraftPos;
uniform float time;

uniform float power;
uniform float jet;
uniform vec3 sun;
${lighting}
${atmosphere}
// The sun is evaluated at the camera. Account for the change in vertical
// across the visible arc before lighting distant terrain.
float solarHeight(vec3 p){
  return sun.y+dot(arc(p.xz),sun);
}
float night(vec3 p){
  return 1.-smoothstep(-.11,.03,solarHeight(p));
}
// Warm reflected light preserves the colour and contrast of the material.
vec3 cityLight(vec3 c,float power,float range){
  return vec3(1.,.58,.23)*(.17+.86*c)*power*exp(-.00016*range);
}
float visibleSun(){
  return sun.y+horizon.x;
}
const float span = 24576.;
const float cell = 24.;
vec2 uv(vec2 xz){return (xz+12.)/span;}
float datum(vec2 bytes){return dot(bytes,vec2(256.,1.))*(255./8.);}
float bankRelief(vec2 p){return .14+.86*textureLod(hydrology,uv(p),0.).g;}
float level(vec4 t){return datum(t.rg)-256.;}
vec2 distantUV(vec2 p){return (p+mod(origin,span*2.)+48.)/(span*2.);}
// Decode before filtering both sides of the shoreline. A step in the
// high byte represents 32 m, enough to split a shallow stream into stripes.
float sampleDatum(highp sampler2D map,vec2 q,int mask){
  ivec2 i=ivec2(floor(q));
  vec2 f=fract(q);
  float a=datum(texelFetch(map,i&mask,0).rg),b=datum(texelFetch(map,(i+ivec2(1,0))&mask,0).rg);
  float c=datum(texelFetch(map,(i+ivec2(0,1))&mask,0).rg),d=datum(texelFetch(map,(i+1)&mask,0).rg);
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
float waterLevel(vec2 p){return sampleDatum(geography,p/cell,1023);}
float bedrock(vec2 p){return sampleDatum(field,p/cell,1023)-256.;}
float distantLevel(highp sampler2D map,vec2 p){return sampleDatum(map,distantUV(p)*512.-.5,511);}
// Interpolating the two packed elevation bytes separately can produce
// whole-cell steps in the lighting. Differentiate a quadratic B-spline
// of the decoded elevations, with continuous slopes across cell edges.
vec3 rowAt(highp sampler2D map,ivec2 i,int mask){
  return vec3(level(texelFetch(map,(i-ivec2(1,0))&mask,0)),
              level(texelFetch(map,i&mask,0)),
              level(texelFetch(map,(i+ivec2(1,0))&mask,0)));
}
vec3 linearWeights(float f){
  return max(vec3(.5-f,1.-abs(.5-f),f-.5),0.);
}
vec2 fallLine(highp sampler2D map,vec2 q,int mask,float spacing,float rounding,out float base){
  ivec2 i=ivec2(floor(q+.5));
  vec2 f=fract(q+.5);
  mat3 h=mat3(rowAt(map,i-ivec2(0,1),mask),rowAt(map,i,mask),rowAt(map,i+ivec2(0,1),mask));
  float linear=dot(linearWeights(f.x),h*linearWeights(f.y));
  vec2 a=.5*(1.-f)*(1.-f), c=.5*f*f, b=1.-a-c;
  base=mix(linear,dot(vec3(a.x,b.x,c.x),h*vec3(a.y,b.y,c.y)),rounding);
  vec3 dx=vec3(1.-f.x,2.*f.x-1.,-f.x);
  vec3 dz=vec3(1.-f.y,2.*f.y-1.,-f.y);
  return vec2(dot(dx,h*vec3(a.y,b.y,c.y)),dot(vec3(a.x,b.x,c.x),h*dz))/spacing;
}
uniform highp usampler2D districtMap;
// Same oriented footprint and apron weights as graded() in foundations.ts.
// Return the nearest lot's local coordinates for its front walk and edging.
vec2 foundation(vec2 p,bool decorate,out vec4 lot,out float kind,out vec4 yard){
  yard=vec4(0.);
  ivec2 at=ivec2(floor(p/24.))&1023;
  uvec4 ids=texelFetch(districtMap,at+ivec2(0,2048),0);
  vec3 sum=vec3(0.);
  float nearest=6.;
  lot=vec4(0.);
  kind=-1.;
  for(int j=0;j<8;j++){
    int id=int((ids[j/2]>>uint((j%2)*16))&65535u)-1;
    if(id<0)break;
    int material=id>>12;
    if(material!=0 && (!decorate||float(material)<yard.w))continue;
    uvec4 pad=texelFetch(districtMap,(at&-64)+ivec2(id&63,3072+((id>>6)&63)),0);
    // Convex blocks, walks and private plots share the local page index.
    if(material!=0){
      vec4 x=vec4(pad&65535u)/16.-512.;
      vec4 z=vec4(pad>>16u)/16.-512.;
      vec4 dx=x.yzwx-x,dz=z.yzwx-z;
      vec2 pt=mod(p,1536.);
      vec4 side=dx*(pt.y-z)-dz*(pt.x-x);
      if(all(greaterThanEqual(side,vec4(0.)))){
        float len=length(vec2(dx.x,dz.x));
        float depth=length(vec2(dx.y,dz.y));
        vec2 q=vec2(dot(pt-vec2(x.x,z.x),vec2(dx.x,dz.x)),side.x)/len;
        yard=vec4(q.x-len*.5,q.y/depth,min(len*.5-abs(q.x-len*.5),min(q.y,depth-q.y)),float(material));
      }
      continue;
    }
    if(j==7){ids=pad;j=-1;continue;}
    vec3 site=vec3(uintBitsToFloat(pad.xy),float(int(pad.z)>>8)/8.);
    vec2 axis=vec2((pad.ww>>uvec2(10,20))&1023u)/511.-1.;
    vec2 uv=mat2(axis.x,-axis.y,axis.y,axis.x)*(p+origin-site.xy);
    vec2 size=vec2(pad.w&31u,(pad.w>>5)&31u);
    if(decorate && (pad.z&7u)>0u){
      float depth=float((pad.z>>3)&31u),v=uv.y-size.y-.05;
      float margin=min(size.x-.4-abs(uv.x),min(v,depth-v));
      if(margin>=0.)yard=vec4(uv.x,v/depth,margin,float(pad.z&7u));
    }
    vec2 gap=abs(uv)-size;
    float edge=max(gap.x,gap.y);
    if(edge<nearest){
      nearest=edge;
      lot=vec4(uv,size);
      kind=float(pad.w>>30);
    }
    if(edge<=.1)return vec2(site.z,1.);
    float w=1.-smoothstep(.1,6.,edge);
    sum.xy+=vec2(site.z,1.)*(w/max(.00001,1.-w));
    sum.z=max(sum.z,w);
  }
  return vec2(sum.x/max(.00001,sum.y),sum.z);
}
float height(vec2 p,float water,out vec3 slope){
  slope=vec3(0.);
  float d=distance(p,eye.xz);
  if(d>=9950.)return distantLevel(distant,p)-256.;
  if(d>=7800.)return mix(bedrock(p),distantLevel(distant,p)-256.,smoothstep(7800.,9950.,d));
  vec4 lot;
  float kind;
  vec4 unused;
  vec2 pad=foundation(p,false,lot,kind,unused);
  if(pad.y>=1.)return pad.x;
  if(d>=2450.)return mix(bedrock(p),pad.x,pad.y);
  float amplitude=textureLod(climateMap,uv(p),0.).a;
  float rounding=smoothstep(.04,.44,amplitude)*(1.-smoothstep(1600.,2450.,d));
  float h;
  if(rounding>0.)fallLine(field,p/cell,1023,cell,rounding,h);
  else h=bedrock(p);
  d=max(d,abs(h-eye.y)*.75);
  if(d<2450.&&amplitude>0.&&h>2.){
    vec4 r=relief(p+origin,d,h)*amplitude*smoothstep(2.,62.,h);
    slope=r.yzw;
    h+=r.x;
  }
  float margin=1.-smoothstep(1.,6.,abs(h-water));
  if(margin>0. && d<2450.){
    vec3 shore=shoreRelief(p+origin,d/124.)*bankRelief(p)*margin*(1.-smoothstep(1600.,2450.,d));
    slope.xy+=shore.yz;
    h+=shore.x;
  }
  slope*=1.-pad.y;
  return mix(h,pad.x,pad.y);
}
float height(vec2 p){vec3 unused;return height(p,waterLevel(p),unused);}
float noise(vec2 p){return texture(grain,p/256.).r;}
vec4 scatter(vec2 cellID){
  uvec2 c=uvec2(ivec2(cellID));
  uint code=(c.x*0x9e3779b1u)^(c.y*0x85ebca77u)^terrainSeed;
  return vec4(scramble(code+uvec4(21,811,72,6543))>>8u)/16777216.;
}
float rockScale(vec4 j,float slope,float d){
  // Keep the entire footprint inside the 2.5 m radius queried below.
  return (.16+1.24*j.w*j.w*j.w)*(.74+.22*slope)*(1.-smoothstep(145.,311.,d));
}
float rockChance(vec2 p,float flow,float slope){
  vec4 plot=uintBitsToFloat(texelFetch(districtMap,ivec2(floor((p+12.)/24.))&1023,0));
  if(plot.z< -10.||plot.w!=0.)return -1.;
  float patchiness=.5+octave(p+origin,vec2(.052,.031),1.).x;
  float bank=bedrock(p)-waterLevel(p);
  float loose=.024+.38*flow*flow+.38*slope+.31*smoothstep(.55,.82,patchiness);
  float shingle=(1.-smoothstep(.3,5.,bank))*smoothstep(.27,.67,patchiness);
  return (loose+.73*shingle)*(1.-smoothstep(.52,.96,slope))*smoothstep(-1.,.08,bank);
}
vec3 skyColor(vec3 ray){
  return atmosphere(max(0.,ray.y+horizon.x),visibleSun(),dot(ray,sun),eye.y);
}
vec3 fog(vec3 col,vec3 p){
  vec3 offset=curved(p)-eye;
  float d=length(offset);
  vec3 ray=offset/d;
  if(survey)d*=.46;
  float haze=exp(-d*.000077*exp(-max(0.,eye.y+p.y)*.000105));
  float altitude=solarHeight(p);
  col*=illumination(altitude);
  vec3 air=mix(vec3(.057,.092,.183),vec3(.334,.516,.711),smoothstep(-.16,.27,altitude));
  float glow=pow(max(0.,dot(ray,sun)),5.);
  air+=glow*vec3(.27,.155,.05)*smoothstep(-.16,.1,altitude);
  float dusk=smoothstep(-.17,-.05,altitude)*(1.-smoothstep(.05,.3,altitude));
  air+=dusk*(vec3(.15,.024,.026)+vec3(.39,.116,.048)*glow);
  col=mix(air,col,haze);
  float mist=exp(-max(0.,p.y)/530.)*smoothstep(600.,6900.,d);
  col=mix(col,air*1.52,.306*mist);
  float fade=length(p.xz-eye.xz)/horizon.y;
  if(fade>.38)col=mix(col,skyColor(ray),smoothstep(.38,1.,fade));
  return col;
}
`

// Ice near the aircraft must use the absolute flight chart, even when
// the camera has moved or the rolling textures have wrapped.
const waterIce = iceShading + `
uniform mat3 chartFrame;
vec3 chartDirection(vec2 p){
  vec3 r=arcOffset(p+origin);
  return chartFrame*vec3(r.x,-r.z,1.+r.y);
}
`
const distantShading = waterIce + latitudeGLSL + `
// Beyond the local mirror, integrate the unresolved ocean slopes
// into a broad highlight around the globe's changing surface normal.
vec3 distantWater(vec3 p,float level,vec3 sea,float footprint){
  if(level>=.5)return sea;
  vec3 ray=normalize(curved(p)-eye);
  vec3 up=arc(p.xz)+vec3(0.,1.,0.);
  // Facets halfway between the viewer and sun form a long path at dawn.
  vec3 halfRay=sun-ray;
  float glint=clamp(dot(up,halfRay)*inversesqrt(max(.0001,dot(halfRay,halfRay))),0.,1.);
  float gust=textureLod(grain,(p.xz+origin)/48000.,log2(max(1.,footprint/130.))).r;
  return sea+sunlight(solarHeight(p))*vec3(.99,.88,.69)*(.55+.55*gust)
    *(.88*pow(glint,362.)+.19*pow(glint,76.));
}
// A one-cell baseline at the planetary resolution keeps the distant
// mountain light continuous even where the mesh crosses a cube edge.
float gradient(vec3 q,vec3 axis){
  vec3 stepDir=axis*(800./radiusM);
  return (textureLod(planetTerrain,q-stepDir,0.).x-textureLod(planetTerrain,q+stepDir,0.).x)/1600.;
}
vec3 outerLand(vec3 p){
  vec3 q=planetDirection(p.xz);
  vec4 hill,spur;
  vec4 geo=outerTerrain(q,hill,spur);
  vec3 point=twist*(radiusM*q);
  vec4 ledge=octave3(point/132.+.47*spur.xyz);
  vec3 surface=vec3(p.x,geo.r+ledge.x*geo.b*24.,p.z);
  vec3 dx=dFdx(surface),dy=dFdy(surface);
  float footprint=max(length(dx.xz),length(dy.xz));
  vec3 n=normalize(vec3(gradient(q,planetFrame[0]),1.,-gradient(q,planetFrame[1])));
  vec3 local=cross(dx,dy);
  // Screen differences resolve only the broad slopes once a pixel
  // spans a ledge. Fall back to the stable planetary gradient there.
  n=normalize(mix(n,normalize(local)*sign(local.y),.65*(1.-smoothstep(24.,151.,footprint))));
  float graininess=.18*hill.w*(1.-smoothstep(600.,1800.,footprint))
    +.22*spur.x*(1.-smoothstep(190.,710.,footprint))+.19*ledge.z*(1.-smoothstep(60.,218.,footprint));
  float temp=.96-(geo.r+latitudeCooling(q.y))/3700.+graininess*.09;
  float wet=geo.a+.07*ledge.x;
  float dry=smoothstep(.29,.55,temp)*(1.-smoothstep(.105,.365,wet));
  vec3 c=mix(vec3(.53,.44,.28),vec3(.15,.26,.15),smoothstep(.29,.72,wet)*smoothstep(.13,.35,temp));
  c=mix(c,vec3(.76,.55,.3),dry);
  c=mix(c,vec3(.36,.34,.31),smoothstep(.04,.21,1.-n.y));
  float snow=(1.-smoothstep(.04,.16,temp))*smoothstep(.61,.85,n.y);
  c=mix(c,vec3(.832,.882,.921),snow);
  c*=vec3(.298,.397,.516)+vec3(1.16,1.04,.936)*sunlight(solarHeight(p))*max(0.,dot(n,sun));
  c*=1.+graininess*.56;
  vec3 sea=mix(vec3(.073,.159,.219),vec3(.105,.373,.435),.7*smoothstep(-212.,0.,geo.r-geo.g));
  if(geo.r<geo.g+2.){
    float cover=iceCover(q,geo.g);
    if(cover>=.5)sea=iceColor(q,cover);
    else sea=distantWater(p,geo.g,sea,footprint);
  }
  c=mix(sea,c,smoothstep(-2.,2.,geo.r-geo.g));
  return fog(c,p);
}
`
export const skyVert =
  common +
  `
uniform mat4 inverseView;
out vec3 direction;
void main(){
  vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
  gl_Position=vec4(p,1.,1.);
  direction=(inverseView*gl_Position).xyz;
}`

export const skyFrag = common + clouds + `
in vec3 direction;
uniform bool mirror;
out vec4 color;
void main(){
  vec3 r=normalize(direction);
  float glare=max(0.,dot(r,sun));
  float altitude=visibleSun();
  float angle=length(r-sun);
  vec3 c=skyColor(r);
  float lightPath=smoothstep(-.045,.012,altitude);
  vec3 glow=mix(vec3(1.,.38,.085),vec3(1.,.81,.55),smoothstep(.01,.26,altitude));
  c+=glow*lightPath*(.14*pow(glare,9.)+.36*exp(-angle*10.)+.84*exp(-angle*64.));
  if(mirror && r.y>0.){
    vec4 bank=cloudBank(r,1e6,true);
    c=c*(1.-bank.a)+bank.rgb;
  }
  color=vec4(c,1.);
}`

export const cloudFrag = common + clouds + `
in vec3 direction;
uniform highp sampler2D sceneDepth;
uniform vec2 viewport;
out vec4 color;
void main(){
  float depth=texture(sceneDepth,gl_FragCoord.xy/viewport).r;
  // Reverse the scenery projection, including oblique rays at the edges.
  float limit=length(direction)/mix(1./1.1,1./240000.,depth);
  vec4 bank=cloudBank(normalize(direction),limit,false);
  float mist=.64*precipitation()*(1.-exp(-limit*.00052));
  // Project broad cloud shadows onto visible scenery at the same reduced
  // resolution, including towns and water. Leave night lights untouched.
  if(limit<22000. && sun.y>0.){
    vec3 p=normalize(direction)*limit;
    float height=length(p+vec3(0.,radiusM+eye.y,0.))-radiusM;
    p+=sun*max(0.,2300.-height)/max(.18,sun.y);
    vec3 q=normalize(planetFrame*vec3(p.x,-p.z,radiusM+eye.y+p.y));
    float shade=smoothstep(.42,.73,humidity(q))*(1.-smoothstep(1800.,3700.,height));
    bank.a+=(1.-bank.a)*.29*shade*smoothstep(0.,.17,sun.y)*(1.-smoothstep(12000.,22000.,limit));
  }
  vec3 air=illumination(visibleSun())*vec3(.54,.62,.71);
  color=mix(bank,vec4(air,1.),mist);
}`

// Reject samples across depth discontinuities so a distant cloud doesn't
// bleed onto a foreground ridge or the edge of a nearby building.
export const scatterFrag = `#version 300 es
precision highp float;
uniform highp sampler2DArray reflection;
uniform highp sampler2D sceneDepth;
in vec2 uv;
out vec4 color;
void main(){
  vec2 size=vec2(textureSize(reflection,0).xy);
  vec2 p=uv*size-.5;
  float z=1.-texture(sceneDepth,uv).r;
  float sum=0.;
  color=vec4(0.);
  for(int i=0;i<4;i++){
    vec2 k=vec2(i&1,i>>1);
    vec2 q=(floor(p)+k+.5)/size;
    float dz=abs(1.-texture(sceneDepth,q).r-z);
    vec2 w=1.-abs(fract(p)-k);
    float weight=w.x*w.y/(1.+dz*12./(z+.00006));
    color+=weight*texture(reflection,vec3(q,2.));
    sum+=weight;
  }
  color/=sum;
}`

export const rainVert = common + weather + latitudeGLSL + `
uniform vec3 velocity;
uniform vec2 viewport;
out vec2 uvDrop;
out vec4 drop;
void main(){
  vec3 up=planetFrame[2];
  float rain=precipitation();
  if(rain<.001){
    gl_Position=vec4(2.,2.,2.,1.);
    return;
  }
  // Fade individual flakes into drops near the climate snowline. Keeping
  // each particle's velocity fixed avoids jumps as the temperature changes.
  vec3 seed=fract(float(gl_InstanceID+1)*vec3(.1031,.11369,.13787));
  seed+=dot(seed,seed.yzx+19.19);
  seed=fract((seed.xxy+seed.yzz)*seed.zyx);
  float snow=smoothstep(2630.,3270.,latitudeCooling(up.y)+eye.y);
  float flake=float(gl_InstanceID&1);
  float weight=mix(1.-snow,snow,flake);
  float age=fract(time*.25+seed.x*17.);
  vec3 fall=3.*cross(vec3(0.,.96,.28),up)-up*mix(10.,1.4,flake)*(.7+.6*seed.z);
  vec3 offset=36.*(fract(seed+age*fall/9.-up*((radiusM+eye.y)/36.))-.5);
  vec3 local=offset*planetFrame;
  vec3 v=fall*planetFrame;
  vec3 p=vec3(local.x,local.z,-local.y);
  vec3 motion=vec3(v.x,v.z,-v.y)-velocity;
  float fade=smoothstep(0.,.1,min(age,1.-age))*(1.-smoothstep(11.,18.,length(p)));
  vec4 a=vp*vec4(eye+p,1.);
  vec4 b=vp*vec4(motion,0.);
  vec2 line=(b.xy-a.xy/max(.1,a.w)*b.w)*viewport;
  vec2 along=normalize(line+vec2(.0001));
  float width=mix(1.65,3.,flake)*(.75+.7*seed.x);
  float extent=width+min(18.*a.w,length(line)*mix(.009,.0013,flake));
  uvDrop=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;
  a.xy+=(uvDrop.x*vec2(-along.y,along.x)*width*a.w+uvDrop.y*along*extent)/viewport;
  gl_Position=a;
  drop=vec4(illumination(visibleSun())*vec3(.86,.92,1.),fade*weight*rain*(.69+.3*flake));
}`
export const rainFrag = `#version 300 es
precision highp float;
in vec2 uvDrop;
in vec4 drop;
out vec4 color;
void main(){
  color=vec4(drop.rgb,drop.a*(1.-smoothstep(.15,1.,dot(uvDrop,uvDrop))));
}`

// Stars and the solar disc stay sharp behind the volume pass.
export const lightsFrag = common + celestial + `
in vec3 direction;
out vec4 color;
void main(){
  vec3 r=normalize(direction);
  float h=r.y+horizon.x;
  vec3 light=disc(length(r-sun),visibleSun())*smoothstep(-.002,.002,h);
  if(visibleSun()<-.055){
    float visibility=(1.-smoothstep(-.22,-.055,visibleSun()))*smoothstep(.0,.22,h);
    light+=stars(planetFrame*vec3(r.x,-r.z,r.y),visibility);
  }
  color=vec4(light,0.);
}`

const terrainSurface = `
// Morph the bed and its shoreline together. One grid can carry every
// water elevation without drawing a second landscape or a plane per lake.
vec2 surface(vec2 p,out vec3 slope){
  float d=distance(p,eye.xz);
  // Blend into the same six faces used for the planet view before the
  // outer edge of the rolling cache. Both water and rock move together.
  vec2 farBed=vec2(0.);
  if(d>15000.){
    vec4 hill,spur;
    farBed=outerTerrain(planetDirection(p),hill,spur).rg;
    if(d>=19500.){
      slope=vec3(0.);
      return vec2(max(farBed.r,farBed.g),farBed.g-farBed.r);
    }
  }
  float water=d<9950.?waterLevel(p):0.;
  if(d>7800.){
    float farLevel=distantLevel(farWater,p);
    water=mix(water,farLevel,smoothstep(7800.,9950.,d));
  }
  float bed=height(p,water,slope);
  vec2 profile=mix(vec2(bed,water),farBed,smoothstep(15000.,19500.,d));
  return vec2(max(profile.r,profile.g),profile.g-profile.r);
}
`

export const groundVert =
  common +
  `
layout(location=0) in vec2 grid;
layout(location=1) in vec3 patchOrigin;
uniform float altitude;
uniform vec2 gridScale;
out vec3 reliefSlope;
out float depth;
${terrainSurface}
out vec3 pos;
void main(){
  float stepSize=patchOrigin.z;
  vec2 xz=patchOrigin.xy+grid*stepSize;
  // Odd grid points first settle onto the parent's triangle. Collapse
  // the redundant edges only once the two surfaces already coincide.
  float edge=max(altitude,max(abs(xz.x-eye.x),abs(xz.y-eye.z)))/stepSize*gridScale.x;
  // The wider outer rings have 192 cells of radius instead of 144.
  if(stepSize<cell*gridScale.x) edge*=gridScale.y;
  else if(stepSize<=4.*cell*gridScale.x) edge*=.75;
  vec2 y=surface(xz,reliefSlope);
  if(edge>100. && any(notEqual(mod(xz/stepSize,2.),vec2(0.)))){
    vec2 parent=floor(xz/(2.*stepSize))*(2.*stepSize);
    vec3 a,b;
    vec2 base=surface(parent,a);
    vec2 mid=.5*(base+surface(2.*xz-parent,b));
    float morph=smoothstep(100.,129.,edge);
    y=mix(y,mid,morph);
    reliefSlope=mix(reliefSlope,.5*(a+b),morph);
    float seam=smoothstep(129.,141.,edge);
    xz=mix(xz,parent,seam);
    y=mix(y,base,seam);
    reliefSlope=mix(reliefSlope,a,seam);
  }
  depth=y.y;
  pos=vec3(xz.x,y.x,xz.y);
  gl_Position=vp*vec4(curved(pos),1.);
}`

// Water distortion and the reduced target resolution hide the fine
// material layers. Keep the terrain silhouette and broad lighting.
export const reflectedFrag =
  common +
  distantShading +
  `
in vec3 pos;
in float depth;
out vec4 color;
void main(){
  if(depth>0.)discard;
  if(distance(pos.xz,eye.xz)>15000.){color=vec4(outerLand(pos),1.);return;}
  vec2 tex=uv(pos.xz);
  vec3 n=normalize(vec3(
    level(textureOffset(field,tex,ivec2(-1,0)))-level(textureOffset(field,tex,ivec2(1,0))),
    48.,
    level(textureOffset(field,tex,ivec2(0,-1)))-level(textureOffset(field,tex,ivec2(0,1)))));
  vec4 climate=texture(climateMap,tex);
  vec3 base=mix(vec3(.237,.287,.175),vec3(.39,.38,.37),smoothstep(.05,.25,1.-n.y));
  base=mix(base,vec3(.76,.49,.28),climate.b);
  base=mix(base,vec3(.88,.9,.98),1.-smoothstep(.04,.16,climate.r+.31*(1.-n.y)));
  vec3 light=vec3(.34,.46,.61)+sunlight(sun.y)*max(0.,dot(n,sun))*texture(field,tex).b;
  color=vec4(fog(base*light,pos),1.);
}`

export const groundFrag = (lit: boolean) =>
  common +
  distantShading +
  (lit ? '\n#define CITY_LIGHTS\n' : '') +
  `
// Project along each axis independently to avoid stretching on cliffs.
// Return a world-space perturbation and a cavity / mineral value.
vec4 strataAt(vec3 p,vec3 w,mat2 r){
  vec3 a=texture(stoneMap,r*p.zy).rgb-.5;
  vec3 b=texture(stoneMap,r*p.xz).rgb-.5;
  vec3 c=texture(stoneMap,r*p.xy).rgb-.5;
  a.xy*=r;b.xy*=r;c.xy*=r;
  return w.x*a.xyxz*vec4(0.,1.,1.,1.)+w.y*b.xyyz*vec4(1.,0.,1.,1.)+w.z*c.xyyz*vec4(1.,1.,0.,1.);
}
in vec3 reliefSlope;
in float depth;
uniform highp sampler2DArray reflection;
uniform float mirrorLevel;
uniform float elapsed;
uniform bool splash;
uniform vec2 viewport;
uniform int overlayIndex;
uniform float opacity;
uniform sampler2D overlayMap;
uniform sampler2D numbers;
in vec3 pos;
ivec2 districtCell(vec2 p){return ivec2(floor((p+12.)/24.)) & 1023;}
#ifdef CITY_LIGHTS
float streetGlow=0.;
#endif
// Round caps overlap at a bend. Taking the minimum first also keeps a
// through road continuous where a second road or farm lane joins it.
vec3 corridor(vec2 pos,vec3 c,vec4 plot,vec2 offset,float pixel,float light){
  if(plot.w==0.)return c;
  uvec4 lines=texelFetch(districtMap,districtCell(pos)+ivec2(0,1024),0);
  bool city=plot.w<0.;
  uint code=uint(max(0.,plot.w)), types=city?uint(-plot.w):code&255u;
  if(code>255u){
    vec2 yard=vec2((uvec2(code)>>uvec2(8,16))&255u)-128.-offset;
    float rim=length(yard)+8.*(noise(pos/17.)-.5);
    c=mix(c,light*mix(vec3(.58,.47,.32),vec3(.29,.38,.16),smoothstep(20.,34.,rim)),1.-smoothstep(35.,41.,rim));
  }
  float sleeper=0.;
  vec3 distances=vec3(225.);
  vec3 streets=vec3(225.);
  for(int j=0;j<4;j++){
    if(types==0u)break;
    vec4 p=vec4((uvec4(lines[j])>>uvec4(0,8,16,24))&255u)-128.;
    vec2 a=offset-p.xy, b=p.zw-p.xy;
    vec2 delta=a-b*clamp(dot(a,b)/max(1.,dot(b,b)),0.,1.);
    int k=int(types&(city?7u:3u))-1;
#ifdef CITY_LIGHTS
    // Reconstruct the nearest streetLamps sample on this encoded segment.
    if(k==3 || k==4){
      float len=length(b), count=round(len/(k==4?39.:65.));
      if(count>0.){
        vec2 axis=b/len;
        float slot=clamp(floor(dot(a,axis)*count/len),0.,count-1.);
        vec2 bulb=(slot+.5)*b/count+vec2(-axis.y,axis.x)*(k==4?8.5:3.8);
        float pool=1.-smoothstep(1.,k==4?19.:14.,length(a-bulb));
        streetGlow=max(streetGlow,pool*(k==4?1.12:.9));
      }
    }
#endif
    if(k==1&&dot(delta,delta)<distances.y)
      sleeper=step(.62,fract(dot(a,b)/max(length(b),1.)*1.35));
    if(k>=3)streets[k-3]=min(streets[k-3],dot(delta,delta));
    else distances[k]=min(distances[k],dot(delta,delta));
    types>>=city?3u:2u;
  }
  vec3 d=sqrt(distances);
  float aa=clamp(pixel*.4,.09,3.5);
  c=mix(c,light*vec3(.59,.48,.326),1.-smoothstep(2.-aa,2.+aa,d.z));
  if(city){
    vec3 gap=sqrt(streets);
    c=mix(c,light*vec3(.76,.67,.53),1.-smoothstep(2.5-aa,2.5+aa,gap.z));
    float curb=min(gap.x-3.2,gap.y-8.);
#ifdef CITY_LIGHTS
    streetGlow+=.38*(1.-smoothstep(-2.,7.,curb));
#endif
    vec3 walk=mix(vec3(.74,.698,.61),vec3(.91,.855,.74),1.-smoothstep(.09,.22+aa,abs(curb-.24)));
    c=mix(c,light*walk,1.-smoothstep(2.85-aa,2.85+aa,curb));
    float stripe=1.-smoothstep(.15,.16+aa,min(gap.y,abs(gap.y-7.5)));
    vec3 pavement=vec3(.245,.254,.26)+stripe*vec3(.59,.51,.28);
    c=mix(c,light*pavement,1.-smoothstep(-aa,aa,curb));
  }
  float stripe=1.-smoothstep(.06,.11+aa,min(d.x,abs(d.x-3.82)));
  vec3 asphalt=vec3(.24,.25,.255)+.28*stripe*(1.-smoothstep(.45,2.,aa));
  c=mix(c,light*asphalt,1.-smoothstep(4.5-aa,4.5+aa,d.x));
  float rail=1.-smoothstep(.12,.12+aa,abs(d.y-.88));
  vec3 ballast=vec3(.518,.463,.404);
  if(d.y<1.53)ballast-=.2*mix(.4,sleeper,1.-smoothstep(.1,.45,aa));
  ballast=mix(ballast,vec3(.21,.22,.23),rail);
  return mix(c,light*ballast,1.-smoothstep(3.1-aa,3.1+aa,d.y));
}
vec3 developLand(vec3 c,vec4 plot,vec2 offset,vec3 useMask,float pixel,float light,float fleck,
                 float season,float water){
  vec3 turf=light*vec3(.31,.445,.182)*(1.+fleck);
  float distantLots=smoothstep(4.,9.,pixel);
  if(plot.z < -24.){
    float angle=plot.z+16.*floor(-plot.z/16.+.5),a=cos(angle),b=sin(angle);
    vec2 p=plot.xy+mat2(a,-b,b,a)*offset;
    vec2 q=abs(p);
    if(plot.z< -72.){
      int plan=int(round(-plot.z/16.))-5;
      vec2 extent=vec2[](${bases.map(({u,v}) => `vec2(${u}.,${v}.)`).join(',')})[plan];
      float rim=max(q.x-extent.x,q.y-extent.y);
      vec3 yard=vec3(.38,.424,.29);
      float lane=min(abs(rim+10.),q.y);
      if(plan>0)lane=min(lane,abs(q.y-48.));
      if(plan==2)lane=min(lane,abs(q.y-94.));
      if(lane<5.)yard=vec3(.247,.255,.24);
      if(plan>0){
        vec2 pad=abs(vec2(plan==2?q.x-48.:p.x+23.,p.y));
        float r=length(pad);
        if(r<37.)yard=vec3(.45,.46,.441);
        if(abs(r-30.)<1.5 || pad.y<14. && (abs(pad.x-8.)<2. || pad.x<8.&&pad.y<2.))
          yard=vec3(1.,.88,.5);
      }
      c=mix(c,light*yard*(1.+fleck*.32),1.-smoothstep(0.,8.,rim));
    }else if(plot.z< -56.){
      float rim=max(q.x-82.,q.y-45.);
      c=mix(c,light*vec3(.56,.53,.46),1.-smoothstep(0.,6.,rim));
    }else{
      c=mix(c,light*vec3(.46,.395,.33),1.-smoothstep(245.,280.,length(q)));
    }
  }else if(plot.z < -10.){
    float angle=plot.z+16.,a=cos(angle),b=sin(angle);
    vec2 extent=round(plot.xy/2048.);
    vec2 at=plot.xy-2048.*extent+mat2(a,-b,b,a)*offset;
    float rim=max(abs(at.y)-extent.y,-at.x-extent.x);
    float road=length(vec2(at.x+29.,max(0.,abs(at.y)-extent.y+10.)));
    float seam=step(.95,fract(at.y/20.));
    vec3 pavement=vec3(.46,.456,.42)*(1.-.06*seam+.22*fleck);
    c=mix(c,light*pavement,1.-smoothstep(0.,2.,rim));
    c=corridor(pos.xz,c,plot,offset,pixel,light);
    if(road<7. && rim<0.){
      bool stripe=road<.25 && fract(at.y*.08)<.6 || abs(road-6.)<.36;
      bool entry=abs(at.y)<6. && at.x< -28.;
      vec3 lane=stripe&&!entry?vec3(.94,.74,.28):vec3(.24,.25,.255);
      c=mix(c,light*lane,1.-smoothstep(6.,7.,road));
    }
    return c;
  }else if(max(useMask.x,useMask.y)>.03){
    float phase=floor((plot.z+4.)/16.), angle=plot.z-phase*16.;
    float a=cos(angle), b=sin(angle);
    vec2 u=plot.xy+mat2(a,-b,b,a)*offset;
    float aa=clamp(.42*pixel,.16,4.);
    if(useMask.x>.03){
      // Survey blocks bend gently with the land. Split each into holdings,
      // then divide each holding into its own strips or broad parcels.
      vec2 fieldPos=u+1000.*vec2(mod(phase,32.),floor(phase/32.));
      vec2 at=fieldPos+195.*(vec2(noise(fieldPos/910.),noise(fieldPos/1150.+61.))-.5);
      vec2 span=vec2(920.,770.), block=floor(at/span);
      vec2 xy=fract(at/span), split=.28+.44*scatter(block).xy;
      vec2 side=step(split,xy), size=mix(split,1.-split,side);
      vec2 id=block*2.+side;
      vec4 plan=scatter(id+181.);
      vec2 n=1.+floor(plan.xy*vec2(3.9,2.4));
      if(plan.z<.24)n=vec2(1.,4.+floor(plan.w*4.));
      vec2 q=(xy-side*split)*n/size;
      vec2 edge=(.5-abs(fract(q)-.5))*span*size/n;
      float inner=min(edge.x,edge.y);
      vec4 field=scatter(id*9.+floor(q));
      float t=field.x;
      vec3 crop=t<.21?mix(vec3(.363,.259,.16),vec3(.69,.535,.315),t*4.76):
        mix(vec3(.194,.315,.112),vec3(.81,.698,.361),(t-.21)*1.27);
      float row=plan.z<.5?u.y:u.x;
      float orchard=step(.93,field.z);
      float bands=cos(row*mix(1.7,.74,orchard))*(1.-smoothstep(.7,3.+orchard*4.,pixel));
      crop*=1.+(.05+.13*orchard)*bands+.26*fleck;
      vec3 hedge=plan.w<.18?vec3(.61,.514,.345):vec3(.138,.213,.094);
      crop=mix(hedge,crop,smoothstep(.15-aa,1.+field.y*3.+aa,inner));
      c=mix(c,crop*light,smoothstep(.18,.58,useMask.x)*.97);
    }
    // Keep the soil and snow under open lots. Use the filtered block
    // mask at every distance so the last house has no hard lawn edge.
    c=mix(c,turf,useMask.y*season*water);
    c=mix(c,light*vec3(.555,.53,.49),distantLots*smoothstep(.62,1.,useMask.y));
  }
  if(useMask.z>.01){
    float pit=useMask.z+.044*noise((plot.xy+offset)/65.)+.035*fleck;
    float bench=fract(pit*8.);
    vec3 soil=mix(vec3(.63,.454,.301),vec3(.269,.228,.209),pit);
    soil*=(.73+.38*step(.22,bench)+fleck)*light;
    c=mix(c,soil,smoothstep(.04,.16,pit));
  }
  if(pixel<9.){
    vec3 ground=c;
    vec4 lot;
    float kind;
    vec4 yard;
    vec2 pad=foundation(pos.xz,true,lot,kind,yard);
    float aa=clamp(pixel*.4,.08,1.4);
    vec2 seam=abs(fract((pos.xz+origin)/1.35)-.5);
    float tile=(1.-smoothstep(.41,.5,max(seam.x,seam.y)))*(1.-smoothstep(.2,1.4,pixel));
    vec3 stone=light*vec3(.748,.715,.653)*(.89+.105*fleck+.11*tile);
    if(yard.w==8.){
      float bars=step(.49,fract(yard.y*9.));
      return mix(corridor(pos.xz,c,plot,offset,pixel,light),vec3(.92,.9,.845)*light,bars*(1.-smoothstep(.48,2.,pixel)));
    }
    if(yard.w>0.){
      float x=abs(yard.x),y=yard.y;
      c=yard.w==2.?stone*.925:stone;
      if(yard.w>=4.){
        vec3 lawn=mix(ground,turf,season*(.18+.82*water));
        c=mix(lawn,stone,smoothstep(.78,.93,1.-x*.2));
        if(yard.w==5. && x>1.3 && yard.z>1.1){
          float row=smoothstep(.3,.52,fract(y*5.));
          vec3 bed=mix(vec3(.402,.282,.15),vec3(.285,.475,.13),row*(.48+.52*water));
          c=mix(ground,bed*light,season);
        }
        if(yard.w==6. && y<.47)c=stone;
        if(yard.w==7.){
          float line=min(min(abs(yard.z-1.),x),abs(length(vec2(x,(y-.5)*16.))-2.8));
          c=light*mix(vec3(.81,.8,.69),vec3(.55,.264,.14),smoothstep(.09,.12+aa,line));
        }
        if(yard.w==9.){
          c=light*vec3(.416,.412,.397)*(.95+.22*fleck);
          if(kind==3.){
            float bay=abs(lot.y)-lot.w;
            if(bay>0. && bay<7. && abs(lot.x)<lot.z && (abs(bay-6.5)<.28 || abs(fract(lot.x/5.)-.5)<.055))
              c=light*vec3(.91,.725,.341);
          }
        }
        if(yard.w==10.){
          float line=min(abs(mod(x+2.5,5.)-2.5),yard.z);
          c=light*mix(vec3(.908,.849,.639),vec3(.279,.301,.311),smoothstep(.15,.26+aa,line));
        }
      }
    }
    if(kind>=0.){
      vec2 gap=abs(lot.xy)-lot.zw;
      float edge=max(gap.x,gap.y);
      // A coarse terrain triangle can cross the pad between mesh vertices.
      if(edge<-.05 && pos.y>pad.x+.04 && distance(pos.xz,eye.xz)<6000.)discard;
      float path=min(edge-(kind==0.?.9:1.55),abs(lot.x)-1.);
      if(yard.w<4.)c=mix(c,stone,(1.-smoothstep(-aa,aa,path))*(1.-smoothstep(5.,6.,edge)));
    }
    c=mix(c,ground,distantLots);
  }
  return corridor(pos.xz,c,plot,offset,pixel,light);
}

// Distance to the yellow taxiway centre line. Two quarter circles
// join the parallel taxiway to the thresholds, with two apron exits.
float taxiDistance(vec4 r){
  float x=r.x, z=abs(r.y);
  // Small strips feed the apron directly instead of paving a full parallel taxiway.
  if(r.w<800.)return length(vec2(max(0.,x-112.),z-125.));
  float turn=r.w-90.;
  vec2 arc=vec2(x-49.,z-turn);
  float line=length(vec2(x-73.,max(0.,z-turn)));
  if(arc.x>0. && arc.y>0.)line=min(line,abs(length(arc)-24.));
  line=min(line,length(vec2(max(x-49.,0.),z-turn-24.)));
  return min(line,length(vec2(max(0.,abs(x-92.5)-19.5),z-125.)));
}
vec3 runwayPaint(vec3 ground,vec4 r,float number,float twin,vec2 p,float graininess,float wet,float dry,float light){
  float x=abs(r.x), z=abs(r.y), end=r.w-z;
  float apron=twin==0.?max(abs(r.x-145.)-60.,z-175.):max(85.-r.x,z-334.);
  float border=max(x-80.,-end-44.);
  if(r.w>=${pavedLength / 2}.)border=min(border,apron-17.);
  if(border>45.)return ground;
  vec2 pixel=max(fwidth(r.xy),vec2(.02));
  float grain=graininess+.35*(noise(p*7.9)-.5);
  vec3 turf=mix(vec3(.56,.51,.306),vec3(.321,.434,.196),smoothstep(.15,.74,wet));
  turf=mix(turf,vec3(.727,.56,.365),dry);
  turf*=.96+.48*graininess+.028*sin(.46*r.x);
  vec3 base=mix(turf*light,ground,smoothstep(-6.,44.,border+graininess*64.));
  if(r.w<${pavedLength / 2}.){
    float edge=max(x-r.z,-end)+grain*3.;
    float track=exp(-abs(x-1.3)*1.6);
    vec3 earth=vec3(.62,.463,.312)*(.95+.22*grain+.08*track);
    return mix(earth*light,base,smoothstep(-1.,2.+pixel.x,edge));
  }
  float taxi=taxiDistance(r);
  float asphalt=max(x-r.z,-end);
  float apronLine=abs(r.x-112.);
  if(twin!=0.)taxi=min(taxi,length(vec2(max(73.-r.x,0.),z-300.)));
  if(r.x>0. && (taxi<10. || apron<0.)){
    vec3 pavement=vec3(.28,.29,.292)+.09*grain;
    if(apron<0.){
      vec2 joint=abs(fract(r.xy/6.)-.5);
      float seam=(1.-smoothstep(.002,.013,min(joint.x,joint.y)))*(1.-smoothstep(.12,1.,max(pixel.x,pixel.y)));
      pavement=vec3(.497,.49,.465)+.114*grain-.081*seam;
      taxi=min(apronLine, max(taxi,r.x-112.));
      if(r.x>112. && r.x<148.)taxi=min(taxi,abs(mod(z+25.,50.)-25.));
      if(twin!=0. && r.x>112.)taxi=min(taxi,abs(z-300.));
    }
    float paint=1.-smoothstep(.12,.22+min(.42,pixel.x*.6),taxi);
    if(abs(r.x-47.)<.56 && (r.w<800. || z>r.w-76.))paint=1.;
    base=mix(pavement,vec3(.98,.73,.208),paint)*light;
  }
  if(asphalt>1.)return base;
  float wear=smoothstep(56.,170.,end)*(1.-smoothstep(215.,460.,end));
  float streaks=noise(vec2(1.63*x,r.y*.031))*.69+.31*noise(vec2(x*4.3,r.y*.082));
  vec3 road=vec3(.226,.233,.236)+.103*grain-.019*exp(-abs(x-r.z+.6));
  road-=wear*exp(-abs(x-2.6)*.57)*(.036+.096*streaks);
  // Filter thin paint separately along and across the landing direction.
  float aa=clamp(pixel.x*.56,.025,1.35);
  float edge=1.-smoothstep(.34-aa,.34+aa,abs(x-r.z+1.35));
  float dash=(1.-smoothstep(.4-aa,.4+aa,x))*step(twin==0.?91.:124.,end)*step(13.,mod(z+11.,38.));
  float bars=step(9.,end)*step(end,39.)*step(1.6,x)*step(x,r.z-3.)*step(1.4,mod(x,3.3));
  float aim=step(abs(end-min(300.,r.w*.32)),19.)*step(abs(x-r.z*.55),2.6);
  float paint=max(max(edge,dash),max(aim,bars));
  float side=twin*sign(r.y);
  float lateral=side==0.?sign(r.y)*r.x:side*r.x;
  if(abs(end-64.)<16. && x<10.){
    vec2 uv=vec2(lateral/20.,(64.-end)/32.)+.5;
    float n=number-1.;
    uv=(uv+vec2(mod(n,6.),floor(n/6.)))/6.;
    paint=max(paint,textureLod(numbers,uv,clamp(log2(max(pixel.x*6.4,pixel.y*4.)),0.,4.)).a);
  }
  // The left and right designations swap when approaching from the other end.
  if(twin!=0. && abs(end-101.)<11. && x<6.){
    float y=end-101.;
    bool letter=lateral< -3.;
    if(side>0.)letter=letter || y< -8.;
    else letter=letter || y>8. || abs(y)<1.5 || (y>0.?lateral>3.:abs(lateral+.52*y)<1.6);
    if(letter)paint=1.;
  }
  road=mix(road,vec3(.93,.921,.88)+grain*.08,paint*(.98-.18*wear));
  return mix(road*light,base,smoothstep(-aa,aa,asphalt));
}
uniform vec3 ramp[20];
uniform int stops;
uniform bool discrete;
uniform bool cellCentered;
out vec4 color;
// A steep local crease can break up a rock face, but cannot turn
// a level bench into exposed bedrock. Use the same rule to the horizon.
float outcrops(float grade,float variation) {
  return smoothstep(.135,.32,grade+clamp(variation,-.058,.058));
}
// Fade folded ridges before a pixel can straddle both lit and shaded
// faces. Use the same filter on either side of the regional transition.
vec3 rockSlope(vec2 p,float h,float footprint){
  float d=footprint*137.;
  return d<2450.?relief(p,d,h).yzw:vec3(0.);
}
vec3 skyline(vec3 pos,float footprint){
  vec2 tex=distantUV(pos.xz);
  vec4 farTex=texture(distant,tex);
  float base;
  vec2 slope=fallLine(distant,tex*512.-.5,511,4.*cell,0.,base);
  vec3 land=normalize(vec3(slope.x,1.,slope.y));
  vec2 p=pos.xz+origin;
  vec3 detail=vec3(0.);
  if(dot(slope,slope)>.0225)
    detail=rockSlope(p,base,footprint)*smoothstep(.15,.83,length(slope));
  vec2 grad=slope*(1.+detail.z)-detail.xy;
  vec3 n=normalize(vec3(grad.x,1.,grad.y));
  vec2 warp=vec2(noise(p*.008),noise(mat2(.8,.6,-.6,.8)*p*.009+31.))-.5;
  float temp=farTex.b;
  float mid=noise(p*.012+warp);
  float broad=noise((p+warp*140.)*.0025);
  float loading=3700.*(.1-temp)+210.*(broad-.5)+128.*(mid-.5);
  float incline=1.-land.y;
  float ridge=outcrops(incline,.17*(mid-.5)+.22*(land.y-n.y));
  float mineral=smoothstep(.04,.21,incline+.055*smoothstep(-460.,120.,loading));
  float balance=(255.*farTex.a-128.)/127.;
  float wet=.365+.635*max(0.,balance);
  float dry=smoothstep(.26,.96,-balance);
  vec3 c=mix(vec3(.549,.455,.283),vec3(.193,.304,.15),smoothstep(.19,.62,wet)*smoothstep(.12,.38,temp));
  // Beyond the planting cache only regional moisture and warmth remain.
  // Break the treeline into stands on sheltered, soil-bearing slopes.
  float stands=smoothstep(.43,.69,wet+.25*(broad-.5)+.14*(mid-.5))*
    smoothstep(.17,.34,temp)*(1.-smoothstep(.05,.21,incline))*
    smoothstep(0.,310.,2250.+900.*temp-base);
  c=mix(c,vec3(.13,.229,.134)*(.58+.84*mid),stands);
  c=mix(c,vec3(.48,.445,.385),mineral);
  c=mix(c,mix(vec3(.254,.245,.242),vec3(.454,.431,.41),broad),ridge);
  c=mix(c,mix(vec3(.79,.581,.329),vec3(.562,.312,.174),ridge),dry);
  float snow=max(1.-smoothstep(.036,.122,temp+.054*(mid-.5)+.07*(broad-.5)),smoothstep(-143.,47.,loading-58.*n.y));
  snow*=1.-smoothstep(.155,.39,incline+.18*(mid-.5)-.0001*clamp(loading,-350.,800.));
  c=mix(c,vec3(.832,.882,.921),snow);
  n=normalize(mix(n,land,.55*snow));
  // Sheltered gullies see less sky than convex ridges. Keep the
  // illumination of these shapes beyond the near-field shadows.
  vec2 stepUV=vec2(4./512.,0.);
  float shelter=level(texture(distant,tex+stepUV))+level(texture(distant,tex-stepUV))
    +level(texture(distant,tex+stepUV.yx))+level(texture(distant,tex-stepUV.yx))-4.*base;
  float sky=clamp(1.-shelter*.00093,.48,1.21);
  float occlusion=0.;
  vec3 ray=sun/max(.06,length(sun.xz));
  for(float d=96.;d<=2304.;d*=2.2){
    float above=level(textureLod(distant,tex+ray.xz*d/(span*2.),0.))-base-ray.y*d;
    occlusion=max(occlusion,smoothstep(-13.,12.+d*.09,above));
  }
  c*=sky*vec3(.298,.397,.516)+vec3(1.16,1.04,.936)*sunlight(solarHeight(pos))*max(0.,dot(n,sun))*(1.-occlusion*.9);
  c*=1.+.34*(mid-.5)+.266*(broad-.5);
  c*=mix(1.,.72+.35*n.y+.12*dot(n.xz,vec2(.81,-.59)),ridge);
  return fog(c,pos);
}
// Submerged gravel, silt and sand share a grain pattern with the exposed bank.
vec3 sediment(float bars,float grit,float sand,float marsh){
  vec3 shingle=mix(vec3(.315,.292,.239),vec3(.513,.471,.396),bars);
  shingle=mix(shingle,vec3(.73,.649,.494),sand);
  return mix(shingle,vec3(.297,.288,.17),marsh*.84)*(.77+.46*grit);
}
// A wind ripple can be several pixels wide across the view but far
// smaller than one pixel along the ray. Average it before tilting the
// reflection, including where adjacent fragments land on a dry bank.
float waveNoise(vec2 p,float width){
  return textureLod(grain,p/256.,log2(max(1.,width*1.6))).r-.5;
}
// Water can finish shading before the land pass. Project the same
// silhouette onto either surface, including the shallow shoreline blend.
float aircraftShadow(){
  float gap=aircraftPos.y-pos.y;
  if(elapsed>=0. || gap<=0. || gap>=140. || sun.y<=.01)return 0.;
  vec2 shadow=pos.xz-aircraftPos.xz+sun.xz*gap/sun.y;
  float a=aircraftPos.w;
  shadow=mat2(cos(a),-sin(a),sin(a),cos(a))*shadow;
  float blur=.09+gap*.019;
  float x=abs(shadow.x), z=shadow.y;
  float wing=max(abs(shadow.x)-5.65,abs(shadow.y+.18)-.83+.115*smoothstep(4.,5.65,abs(shadow.x)));
  float body=max(abs(shadow.x)-.56+.4*smoothstep(.72,4.,shadow.y),abs(shadow.y-.65)-3.22);
  float tail=max(abs(shadow.x)-1.61,abs(shadow.y-4.)-.5);
  if(jet==3.){
    float aft=x<4.?8.05-.65*x:x<6.8?2.85+.65*x:x<13.1?11.69-.65*x:
      x<22.2?.65*x-5.34:23.52-.65*x;
    wing=body=tail=max(.655*x-10.6-z,z-aft);
  }else if(jet>1.){
    float sweep=1.87*x-5.22;
    float flare=6.14-.027*pow(max(0.,6.15-z),2.);
    float shoulder=max(max(x-flare,4.27-x),.54-z);
    wing=max(x-8.46,max(min(sweep-z,shoulder),z-12.92+.207*x));
    body=max(x-1.84+1.71*smoothstep(9.,16.8,abs(z+1.)),abs(z+1.35)-15.99);
    tail=max(abs(x-4.27)-.94,abs(z-5.95)-5.78);
  }else if(jet>0.){
    wing=max(max(x-6.796,.9*x-3.55-z),max(z-6.32+.315*x,z-9.852+.9*x));
    body=max(x-2.04+1.91*smoothstep(1.9,10.,-z),abs(z+.85)-9.16);
    tail=max(x-4.54,max(3.43+.75*x-z,z-7.65-.28*x));
  }
  float silhouette=1.-smoothstep(-blur,blur,min(min(body,wing),tail));
  return .52*silhouette*(1.-smoothstep(29.,140.,gap));
}
vec3 waterColor(float waterDepth,float range,float surfaceLevel,float footprint){
  vec3 ray=normalize(pos-eye);
  vec2 p=pos.xz+origin;
  vec2 tex=uv(pos.xz);
  vec2 climate=texture(climateMap,tex).rg;
  vec2 bed=texture(hydrology,tex).rg;
  float lake=bed.r;
  float ocean=(1.-lake)*(1.-smoothstep(.485,.544,texture(geography,tex).b))*(1.-smoothstep(.5,8.,pos.y));
  float river=1.-lake-ocean;
  float warmth=smoothstep(.22,.78,climate.r);
  float organic=smoothstep(.67,.97,climate.g)*smoothstep(.21,.68,climate.r)*(1.-ocean);
  float silt=river*(.29+.59*smoothstep(.12,.68,climate.r))*(1.-smoothstep(80.,415.,pos.y));
  // Long bands of wind roughen patches of otherwise calm water.
  mat2 wind=mat2(.84,.543,-.543,.84);
  vec2 q=wind*p;
  vec2 drift=time*vec2(.24,.14);
  float gust=.5+waveNoise(q*vec2(.003,.012)-drift*.07,.012*footprint);
  float swell=waveNoise(q*vec2(.033,.162)-drift,.162*footprint);
  float chop=waveNoise((p+gust*16.)*vec2(.132,.073)+time*vec2(.18,-.086),.132*footprint);
  float wave=waveNoise(q*vec2(.154,.73)-drift*2.+swell*.56+chop*.55,.73*footprint);
  float ripple=waveNoise(p*vec2(.81,2.4)-drift*4.1,2.4*footprint);
  float roughness=(.26+1.12*gust)*(.64+.55*ocean+.16*river);
  vec2 slope=vec2(.049*chop+.027*swell+.044*ripple,.167*wave+.056*swell+.056*ripple)*roughness;
  // Crossing deep-water swells. Longer waves travel faster. Bend the
  // fronts in wind patches and lose them in the shallows and inland.
  float sea=ocean*smoothstep(1.,24.,waterDepth);
  vec3 k=vec3(.077,.149,.33);
  vec3 phase=q.x*vec3(.024,-.027,.149)+q.y*vec3(.073,.147,.294)
    -time*sqrt(9.81*k)+gust*vec3(3.,4.,8.);
  vec3 roll=sin(phase)*(1.-smoothstep(.38,2.6,k*footprint))*sea;
  slope+=vec2(dot(roll,vec3(.008,-.006,.009)),dot(roll,vec3(.024,.025,.018)));
  slope*=wind;
  vec3 n=normalize(vec3(slope.x,1.,slope.y));
  float facing=clamp(-dot(ray,n),0.,1.);
  // Refracted light travels farther through water at oblique angles.
  // Shelving beds keep a visible bottom farther out than steep shores.
  float path=waterDepth*inversesqrt(.44+.56*facing*facing);
  float bars=noise(p*.008+noise(p*.026)*.51);
  float gravel=noise(p*.12+slope);
  float sand=ocean*smoothstep(.19,.89,bars+.31*warmth);
  float shelf=1.-bed.g;
  float weeds=(1.-ocean)*shelf*smoothstep(.53,.8,bars+.31*(gravel-.5)+.23*organic);
  float shallows=1.-smoothstep(.4,3.8,waterDepth);
  float detail=1.-smoothstep(70.,790.,length(pos-eye));
  vec3 bottom=sediment(bars,mix(.5,gravel,.14+.86*detail),sand,organic);
  bottom=mix(bottom,vec3(.196,.237,.105),weeds*shallows);
  bottom*=mix(.69,.9,shelf)*(.96+.08*gravel+.12*wave);
  bottom*=vec3(.86,.95,.93);
  // Clear water absorbs red first. Suspended sediment, organic matter
  // and submerged vegetation shorten the visible path in lowland reaches.
  vec3 deep=mix(vec3(.037,.166,.196),vec3(.028,.115,.184),ocean);
  deep=mix(deep,vec3(.039,.176,.227),lake);
  deep=mix(deep,vec3(.186,.242,.178),silt);
  deep=mix(deep,vec3(.094,.174,.113),organic*.59);
  vec3 scatter=mix(vec3(.124,.327,.296),vec3(.126,.378,.359),ocean*warmth);
  scatter=mix(scatter,vec3(.209,.291,.187),clamp(.65*organic+.74*silt,0.,1.));
  float sedimentLoad=.27*silt+.16*organic;
  float scatterDepth=.119-.045*ocean+.15*sedimentLoad;
  vec3 c=mix(deep,scatter,exp(-path*scatterDepth)*(.61+.29*bars+.1*gust));
  vec3 absorption=mix(vec3(.72,.42,.338),vec3(.74,.376,.283),ocean)+sedimentLoad;
  c=mix(c,bottom,exp(-path*absorption));
  float light=texture(field,tex).b;
  float shade=textureLod(shadows,(pos.xz+sun.xz*12.)/span,1.8).r;
  c*=mix(.51,1.,light)*(.93+.129*gust+.14*wave+.07*ripple)*(1.-.52*shade*shallows*daylight(sun.y));
  // Only short broken swashes where wind reaches ocean shoals.
  float runup=waterDepth+.39*swell+.25*wave+.12*ripple;
  float wash=ocean*smoothstep(.53,.85,gust+.38*wave+.16*swell)*(1.-smoothstep(.06,.68,runup));
  c=mix(c,vec3(.72,.79,.78),wash*.67);
  float fresnel=.049+.91*pow(1.-facing,4.3);
  // Project the wind-tilted ray into the mirror camera. Fade deflection
  // near contact so a ripple cannot reflect the bank behind the viewer.
  vec3 bounce=reflect(ray,n);
  vec4 projected=vp*vec4(bounce.x,-bounce.y,bounce.z,0.);
  vec2 screen=gl_FragCoord.xy/viewport;
  vec2 offset=.5+.5*projected.xy/max(.2,projected.w)-screen;
  float blur=smoothstep(.15,5.,footprint);
  vec2 reflected=screen+clamp(offset,vec2(-.084),vec2(.084))*(.49-.42*shallows)*(1.-.56*blur);
  // A river under the camera can be far above the sea in view. Fade
  // its mirrored banks out as the water leaves that plane, keeping sky
  // and wave distortion continuous. The land layer clears to transparent.
  vec3 sky=texture(reflection,vec3(reflected,0.)).rgb;
  // The land mirror is a third of the scenery resolution. Filter its
  // premultiplied silhouette before compositing it over the sky.
  vec2 tap=vec2(2.,2.)*blur/viewport;
  vec4 land=.25*(texture(reflection,vec3(reflected+tap,1.))
    +texture(reflection,vec3(reflected-tap,1.))
    +texture(reflection,vec3(reflected+vec2(tap.x,-tap.y),1.))
    +texture(reflection,vec3(reflected+vec2(-tap.x,tap.y),1.)));
  float weight=1.-smoothstep(1.,5.,abs(surfaceLevel-mirrorLevel));
  vec3 refl=sky*(1.-weight*land.a)+weight*land.rgb;
  c=mix(fog(c,pos),refl,fresnel*(1.-smoothstep(3300.,7800.,range)));
  float glint=max(0.,dot(bounce,sun));
  c+=sunlight(sun.y)*vec3(.99,.88,.69)*light*(mix(.77,.39,blur)*pow(glint,mix(470.,225.,blur))+.09*pow(glint,49.));
  if(splash){
    float d=distance(pos.xz,aircraftPos.xz);
    float radius=2.+14.*(1.-exp(-1.6*elapsed))+3.*elapsed;
    float wake=d-radius+1.6*wave+.8*ripple;
    float crest=1.-smoothstep(.15,1.7,abs(wake));
    float churn=1.-smoothstep(-6.,1.,wake);
    float foam=.5+wave+.6*ripple+.5*(noise(p*4.)-.5);
    c=mix(c,vec3(.83,.96,1.),clamp((crest+churn*.64)*foam,0.,1.)*exp(-.38*elapsed));
    c+=vec3(1.,.38,.055)*exp(-d*.12-elapsed*3.)*(1.9+wave);
  }
  if(range>6500.){
    vec3 farColor=distantWater(pos,surfaceLevel,vec3(.072,.157,.216),footprint);
    c=mix(c,fog(farColor,pos),smoothstep(6500.,9900.,range));
  }
  return c;
}
void main(){
  vec4 t=texture(field,uv(pos.xz));
  float footprint=max(length(dFdx(pos)),length(dFdy(pos)));
  float range=distance(pos.xz,eye.xz);
  if(range>=19500.){color=vec4(outerLand(pos),1.);return;}
  // A triangle can span a whole cove. Resolve sub-grid spits from the
  // same bed and signed displacement used for the contact surface.
  float waterDepth=depth;
  float surfaceLevel=0.;
  if(range>7800.){
    surfaceLevel=distantLevel(farWater,pos.xz);
    float shore=surfaceLevel-(distantLevel(distant,pos.xz)-256.);
    waterDepth=mix(depth,shore,smoothstep(7800.,9900.,range));
  }
  if(range>=9900.){
    vec3 c;
    if(waterDepth>0.){
      vec3 q=chartDirection(pos.xz);
      bool berg=surfaceLevel>=${iceEdge} && surfaceLevel<85. && abs(q.y)>.85 && waterDepth-surfaceLevel>60.;
      float cover=berg?1.:iceCover(q,surfaceLevel);
      vec3 sea=cover>=.5?iceColor(q,cover):distantWater(pos,surfaceLevel,vec3(.072,.157,.216),footprint);
      c=fog(sea,pos);
    }else c=skyline(pos,footprint);
    if(range>15000.)c=mix(c,outerLand(pos),smoothstep(15000.,19500.,range));
    color=vec4(c,1.);
    return;
  }
  float distanceToEye=length(pos-eye);
  vec4 plot=uintBitsToFloat(texelFetch(districtMap,districtCell(pos.xz),0));
  vec2 lotOffset=mod(pos.xz+12.,24.)-12.;
  float contact=1.-smoothstep(8.,24.,distanceToEye);
  vec3 beachSlope=vec3(0.);
  if(range<9900.){
    float localWater=waterLevel(pos.xz);
    surfaceLevel=mix(localWater,surfaceLevel,smoothstep(7800.,9900.,range));
    float shore=localWater-bedrock(pos.xz);
    if(abs(shore)<6.){
      beachSlope=shoreRelief(pos.xz+origin,footprint)*bankRelief(pos.xz)*(1.-smoothstep(1.,6.,abs(shore)));
      shore-=beachSlope.x;
    }
    // The quay footing overrides the interpolated seabed under the wall.
    if(plot.z>= -10. || plot.z< -24.)
      waterDepth=mix(waterDepth,shore,smoothstep(42.,225.,distanceToEye)*(1.-smoothstep(7800.,9900.,range)));
    if(contact>0. && abs(depth)<1. && iceCover(chartDirection(pos.xz),surfaceLevel)<.5){
      // Resolve the last few centimetres between mesh vertices. Use the
      // same stone grains as the wet ground on the other side of the edge.
      float grit=texture(stoneMap,mat2(1.25,1.,-1.,1.25)*pos.xz).a-.5;
      waterDepth+=contact*(1.-smoothstep(.48,1.,abs(depth)))*
        (.13*grit+.066*(noise((pos.xz+origin)*3.2)-.5)+.011*sin(time*2.7+dot(pos.xz+origin,vec2(.76,1.1))));
    }
  }
  float aircraftShade=aircraftShadow();
  vec3 water=vec3(0.);
  float transmission=0.;
  if(waterDepth>0.){
    vec3 q=chartDirection(pos.xz);
    bool floating=surfaceLevel>0. && texture(hydrology,uv(pos.xz)).a>0.;
    bool berg=floating && surfaceLevel>=${iceEdge};
    float cover=berg?1.:iceCover(q,floating?0.:surfaceLevel);
    if(berg){
      float base;
      vec2 slope=fallLine(geography,pos.xz/cell,1023,cell,0.,base);
      vec3 n=normalize(vec3(slope.x,1.,slope.y));
      water=fog(bergColor(q,surfaceLevel,n.y,dot(n,sun)),pos);
    }else if(cover>=.5){
      float light=mix(.66+.34*t.b,1.,smoothstep(7600.,9900.,range));
      water=fog(iceColor(q,cover)*light,pos);
    }else{
      water=waterColor(waterDepth,range,surfaceLevel,footprint);
      // At walking height keep the actual lit bed visible through thin water.
      transmission=contact*(1.-smoothstep(.0,.54,waterDepth));
    }
    water*=1.-daylight(solarHeight(pos))*aircraftShade;
    if(overlayIndex!=0 && discrete && !cellCentered && range<9900.){
      float category=texture(overlayMap,uv(pos.xz)).r*float(stops-1);
      water=mix(water,ramp[int(round(category))],opacity*(1.-smoothstep(4200.,10500.,range)));
    }
    if(transmission<=0. || overlayIndex!=0){
      color=vec4(water,1.);
      return;
    }
  }
  vec2 p=pos.xz+origin;
  vec4 climate=texture(climateMap,uv(pos.xz));
  float temp=climate.r, wet=climate.g, dry=climate.b;
  float flow=texture(runoff,uv(pos.xz)).r;
  vec2 tex=uv(pos.xz);
  vec2 region=texture(geography,tex).ba;
  float coast=1.-smoothstep(.495,.55,region.x);
  float volcanic=region.y;
  float bank=-waterDepth;
  float close=1.-smoothstep(230.,1100.,distanceToEye);
  float baseY;
  float rounding=smoothstep(.04,.44,climate.a)*(1.-smoothstep(1600.,2450.,range));
  vec2 broadSlope=fallLine(field,pos.xz/cell,1023,cell,rounding,baseY);
  vec3 localSlope=reliefSlope;

  float highland=smoothstep(.12,.77,climate.a);
  // Once ledges shrink below a triangle, their slope still catches
  // light. Filter the very same displaced surface by pixel footprint.
  if(highland>0.) {
    vec3 fine=rockSlope(p,baseY,footprint)*climate.a*smoothstep(2.,62.,baseY);
    localSlope=mix(localSlope,fine,highland);
  }
  if(bank<6.)localSlope.xy=mix(localSlope.xy,beachSlope.yz,smoothstep(42.,225.,distanceToEye));
  vec2 grad=broadSlope*(1.+localSlope.z)-localSlope.xy;
  vec3 normal=normalize(vec3(grad.x,1.,grad.y));
  float steepness=1.-inversesqrt(1.+dot(broadSlope,broadSlope));
  float slope=1.-normal.y;
  float exposed=smoothstep(.65,.9,t.a);
  mat2 rot=mat2(.8,.6,-.6,.8);
  vec2 warp=vec2(noise(p*.008),noise(rot*p*.009+31.))-.5;
  float broad=noise((p+warp*140.)*.0025);
  float mid=noise(rot*(p+warp*27.)*.017);
  float grit=noise(p*.12);
  float detail=noise(rot*p*.54);
  float fleck=.38*grit+.4*detail+.22*mid-.5;

  // Tilt the beds through the mountain at the same angle as the ledges
  // in the mesh. Fracture coordinates stay independent of slope and LOD.
  vec3 weights=normal*normal;
  weights*=weights;
  weights/=dot(weights,vec3(1.));
  vec3 rockPosition=vec3(p.x,pos.y,p.y);
  vec3 bedding=rockPosition+vec3(warp.x*34.,dot(p,vec2(.23,-.17))+broad*38.+mid*2.,warp.y*29.);
  float layer=bedding.y+fleck*9.+(mid-.5)*14.;
  float band=noise(vec2(layer*.017,dot(p,vec2(.014,.007))+broad*3.));
  float seam=noise(vec2(layer*.166,dot(p,vec2(-.024,.071))+mid*4.6));
  float ridge=band*.25+seam*.13+mid*.41+broad*.21;

  // Treeline, talus and the snowline all respond to the local climate.
  // Sheltered aspects keep their soil and snow longer than the sunlit ribs.
  vec3 land=normalize(vec3(broadSlope.x,1.,broadSlope.y));
  float loading=3700.*(.1-temp)+210.*(broad-.5)+128.*(mid-.5)+89.*fleck;
  float variation=.12*(mid-.5)+.18*fleck+.22*(slope-steepness)+.076*(t.a-.65);
  float stony=steepness+clamp(variation,-.058,.058);
  float alpine=smoothstep(-430.,190.,loading);
  float tundra=1.-smoothstep(.17,.34,temp);
  float tropical=smoothstep(.65,.82,temp);
  float canopy=textureLod(shadows,pos.xz/span,2.5).r;
  float trees=(1.-smoothstep(-295.,25.,loading))*(1.-smoothstep(.08,.27,stony))*
    smoothstep(.43,.69,wet+.1*(broad-.5)+.14*(mid-.5))*(1.-tundra);
  float growth=smoothstep(.1,.77,wet+.25*(mid-.5)+.3*(broad-.5)-.14*exposed+.21*fleck);
  vec3 meadow=mix(vec3(.596,.491,.299),vec3(.32,.39,.19),growth);
  float steppe=smoothstep(.16,.41,wet)*(1.-smoothstep(.38,.54,wet))*(1.-tundra);
  meadow=mix(meadow,mix(vec3(.544,.435,.259),vec3(.429,.418,.201),mid),steppe*.66);
  meadow=mix(meadow,vec3(.23,.34,.145),tropical*growth);
  vec3 heath=mix(vec3(.45,.365,.261),vec3(.373,.396,.251),growth);
  meadow=mix(meadow,heath,max(tundra,alpine));
  vec3 forest=mix(vec3(.148,.224,.16),vec3(.246,.309,.16),smoothstep(.35,.66,temp));
  forest=mix(forest,vec3(.095,.239,.133),tropical);
  vec3 c=mix(meadow,forest,max(.53*trees,.85*canopy));
  float marsh=smoothstep(.76,.94,wet)*(1.-smoothstep(.5,8.,bank))*(1.-tundra);
  c=mix(c,mix(vec3(.29,.267,.16),vec3(.47,.489,.18),mid),marsh);

  float mineral=smoothstep(.049,.176,stony+.072*alpine);
  float stone=outcrops(steepness,variation);
  float scree=mineral*(1.-stone);
  float tone=clamp(.81*ridge+.19*broad+.32*(t.a-.6)+.21*fleck,0.,1.);
  vec3 granite=mix(vec3(.195,.183,.182),vec3(.53,.487,.427),tone);
  vec3 basalt=mix(vec3(.13,.144,.158),vec3(.35,.245,.188),smoothstep(.43,.88,tone));
  vec3 sand=mix(vec3(.82,.531,.245),vec3(.969,.747,.438),.7*broad+.3*mid);
  vec3 mesa=mix(vec3(.42,.202,.125),vec3(.79,.489,.267),ridge);
  float talus=smoothstep(.26,.69,mid+.32*fleck+.22*(broad-.5));
  c=mix(c,vec3(.46,.416,.356),scree*(.72+.28*talus));
  float desert=smoothstep(.26,.96,dry);
  c=mix(c,sand,desert);
  stone=mix(stone,smoothstep(.19,.36,stony)*highland,desert);
  c=mix(c,basalt*(.96+.12*mid),volcanic);
  c=mix(c,mix(mix(granite,mesa,desert),basalt,volcanic),stone);
  c*=1.+stone*(.36+.64*dry)*((seam-.5)*.24+(band-.5)*.15);

  // Deposition is local. Vegetation reaches the water on sheltered
  // banks, with pocket beaches on flats and exposed rock on steep cuts.
  float shore=0.;
  if(bank<6.){
    float bars=noise(p*.008+noise(p*.026)*.51);
    float pocket=smoothstep(.21,.78,.62*bars+.38*broad+.23*tropical+.086*fleck)*(1.-smoothstep(.003,.033,steepness));
    float shelf=1.-texture(hydrology,tex).g;
    float deposit=coast*pocket*(1.-marsh*.8)*shelf;
    float bar=(1.-coast)*shelf*smoothstep(.22,.74,bars+.24*fleck)*(1.-smoothstep(.002,.021,steepness));
    float sedge=(1.-coast)*smoothstep(.52,.92,wet+.2*(mid-.5))*(1.-tundra);
    float edgeHeight=bank+(.43*fleck+.31*(mid-.5))*(1.+.65*(1.-shelf));
    shore=(1.-smoothstep(.04,.4+1.8*deposit+1.5*bar+.67*bars,edgeHeight))*(1.-smoothstep(.016,.094,steepness));
    vec3 beach=sediment(bars,mix(.5,grit,.32+.68*close),deposit+.37*bar,marsh);
    beach=mix(beach,vec3(.284,.332,.144),sedge*smoothstep(.23,.74,mid+.32*fleck));
    c=mix(c,mix(beach,basalt,volcanic),shore);
    float damp=1.-smoothstep(.02,.46+.35*bars,edgeHeight);
    c*=1.-damp*.21;
  }
  float frozen=1.-smoothstep(.036,.122,temp+.054*(mid-.5)+.07*(broad-.5)+.05*fleck);
  float pack=loading+123.+244.*(.56-t.a)+109.*(wet-.45)-88.*land.y;
  float drift=.17*(mid-.5)+.25*fleck;
  float support=mix(slope,steepness,.57)+drift-.000072*clamp(pack,-500.,1200.);
  float snow=max(frozen,smoothstep(-9.,87.,pack))*(1.-smoothstep(.156,.345,support));
  snow*=1.-smoothstep(.39,.73,steepness+.13*(ridge-.5));
  vec3 ice=mix(vec3(.558,.693,.742),vec3(.848,.894,.924),smoothstep(.29,.66,t.a+.21*fleck));
  float thickness=texture(hydrology,tex).b*255.;
  if(thickness>5.){
    float sheet=smoothstep(5.,32.,thickness);
    ice=mix(ice,glacierColor(chartDirection(pos.xz),thickness,footprint),sheet);
    snow=max(snow,sheet);
  }
  c=mix(c,ice*(.937+.116*mid),snow);
  normal=normalize(mix(normal,land,.63*snow));

  float skyLight=.54+.69*normal.y+.24*dot(normal.xz,vec2(.81,-.59));
  float occlusion=mix(1.,clamp(skyLight,.46,1.24),highland*.78);
  vec4 reliefMap=vec4(0.);
  float outcrop=stone*(1.-snow);
  if(close>0.){
    // Use independent rotations for the fractures, slabs and loose
    // stones. Only the near field needs the centimetre-scale surface.
    vec3 surface=rockPosition+vec3(mid,grit,detail)*.17;
    vec4 plates=strataAt((bedding+vec3(mid,grit,mid)*1.5)*vec3(.033,.051,.041),weights,mat2(.96,-.28,.28,.96));
    vec4 shards=strataAt(surface*.103,weights,mat2(.68,.733,-.733,.68));
    float crevice=max(0.,-.35*plates.a-.5*shards.a);
    occlusion*=1.-close*outcrop*min(.32,.87*crevice);
    reliefMap+=close*(plates*.63+shards*.68);
    vec4 soil=texture(stoneMap,rot*(p+warp*7.)*.057)-.5;
    vec4 gravel=texture(stoneMap,rot*rot*surface.xz*.287)-.5;
    float turf=soil.a+.65*gravel.a+.27*gravel.b;
    float grassMask=close*(1.-dry)*(1.-mineral)*(1.-snow)*(1.-shore);
    float grassPatch=smoothstep(.29,.72,.39*mid+.32*grit+.29*detail+soil.a*.33);
    c*=mix(vec3(1.),mix(vec3(1.09,1.,.92),vec3(.72,.86,.75),grassPatch),grassMask);
    float bare=smoothstep(.613,.81,.34*grit+.29*detail+.37*mid+.25*turf);
    c=mix(c,mix(vec3(.55,.418,.253),vec3(.287,.219,.146),wet),grassMask*bare);
    float ripplePhase=dot(surface.xz,vec2(21.,9.))+11.*grit+23.*mid+13.*detail;
    float ripples=(1.-smoothstep(.3,2.7,fwidth(ripplePhase)))*dry*(1.-stone);
    c*=1.+.092*ripples*smoothstep(.22,.74,mid+.32*soil.a)*sin(ripplePhase);
    vec2 crumbs=gravel.rg*.26+soil.rg*.12;
    float near=1.-smoothstep(28.,175.,distanceToEye);
    if(near>0.){
      vec4 grains=strataAt(surface*.657,weights,mat2(.355,-.935,.935,.355));
      reliefMap+=near*grains*.45;
      // These rotations tile over the floating origin's 24,576 m
      // wrap, keeping millimetre detail stable far from the start.
      vec2 soilPos=pos.xz+.29*vec2(grit,detail);
      vec4 gritMap=texture(stoneMap,mat2(1.25,1.,-1.,1.25)*soilPos)-.5;
      float litter=texture(stoneMap,mat2(.4375,-.25,.25,.4375)*soilPos).a-.5;
      turf+=near*(.25*gritMap.b+.77*gritMap.a);
      crumbs+=near*.24*gritMap.rg;
      c*=1.+near*grassMask*litter*.97;
      c+=near*grassMask*vec3(.21,.14,.08)*smoothstep(.2,.48,litter);
    }
    normal=normalize(normal+vec3(crumbs.x,0.,crumbs.y)*close*(1.-outcrop)*(1.-snow*.84));
    c*=1.+close*clamp(.51*turf,-.46,.41)*(1.-outcrop)*(1.-snow*.83);
  }
  vec3 bump=reliefMap.xyz-normal*dot(reliefMap.xyz,normal);
  normal=normalize(normal+1.37*outcrop*bump);
  c*=1.+outcrop*clamp(.95*reliefMap.a,-.58,.44);
  // Concentrated runoff exposes gravel and cuts dark tracks in stone.
  // Cross-slope samples give the two banks of each gully opposing
  // lighting. Keep the centreline tied to the simulated drainage field.
  vec2 across=vec2(grad.y,-grad.x)*inversesqrt(dot(grad,grad)+.01);
  vec2 drainUV=tex+(warp*22.+(mid-.5)*8.)/span;
  float bed=texture(runoff,drainUV).r;
  float sideA=texture(runoff,drainUV+across*14./span).r;
  float sideB=texture(runoff,drainUV-across*14./span).r;
  float incised=smoothstep(.03,.24,steepness)*(1.-.77*snow)*(1.-desert);
  normal=normalize(normal+vec3(across.x,0.,across.y)*(sideA-sideB)*incised*.51);
  float channel=smoothstep(.05,.4,bed-.5*(sideA+sideB)+.105*fleck);
  c*=1.+incised*(.14*(ridge-.5)-.28*channel);
  float stream=smoothstep(.33,.64,.36*flow+.64*bed+.23*(mid-.5)+.32*fleck);
  c=mix(c,vec3(.59,.538,.416),stream*(1.-stone)*.5*(1.-snow));
  c*=1.-.235*stream*stone;
  // Trace the current solar azimuth, with wider spacing and softer
  // penumbrae on distant ridges. Stay inside the rolling height cache.
  vec3 ray=sun/max(.06,length(sun.xz));
  float occluded=0.;
  float altitude=solarHeight(pos);
  if(altitude>-.009){
    for(float d=24.;d<1500.;d*=1.9){
      float above=level(textureLod(field,tex+ray.xz*d/span,0.))-baseY-ray.y*d;
      occluded=max(occluded,smoothstep(1.,5.+.065*d,above));
    }
    if(altitude<.55){
      for(float d=2100.;d<11000.;d*=1.65){
        float ridge=level(textureLod(distant,distantUV(pos.xz+ray.xz*d),0.));
        float above=ridge-baseY-d*(ray.y+d/(2.*radiusM));
        occluded=max(occluded,smoothstep(0.,d*.045,above)*(1.-smoothstep(.35,.55,altitude)));
      }
    }
  }
  float exposure=daylight(altitude)*(1.-.95*occluded);
  float diffuse=max(0.,dot(normal,sun)+fleck*.11+warp.x*.038)*exposure;
  vec3 ambient=mix(vec3(.31,.397,.514),vec3(.416,.539,.68),snow)*(.245+1.125*t.a);
  c*=occlusion*ambient+vec3(1.153,1.061,.942)*sunlight(altitude)*diffuse*(1.-.19*snow);
  c*=1.-.14*stone*(1.-snow);
  c*=1.+(fleck*.34+.13*(ridge-.5)+.14*(mid-.5))*(1.-.86*snow)*(1.-.4*highland)*(1.-.7*desert);
  // Resolve the same planted crowns as sunlit clumps over darker gaps
  // when individual branches shrink below a pixel. Filter grazing views
  // by ground footprint so the pattern stays still through a bank.
  float aerial=smoothstep(1250.,2450.,distanceToEye);
  float lod=clamp(log2(max(footprint,1.)/6.),0.,2.5);
  float leaves=textureLod(shadows,pos.xz/span,lod).r;
  // Buildings also write to the shadow map. Leave developed lots clear.
  vec3 useMask=texture(runoff,tex).gba;
  float stand=smoothstep(.015,.42,.71*canopy+.29*leaves)*(1.-smoothstep(.03,.2,useMask.y));
  vec3 woodland=forest*(.36+.32*mid+.28*exposure+.45*diffuse+.46*fleck+.55*(leaves-canopy));
  c=mix(c,woodland,aerial*(1.-snow)*stand);
  float season=(1.-tundra)*(1.-snow);
  float supply=smoothstep(.2,.52,wet)*(1.-dry);
  c=developLand(c,plot,lotOffset,useMask,footprint,.63+.54*diffuse,fleck,season,supply);
  vec2 shift=sun.xz*(6./max(.17,sun.y));
  float shadow=texture(shadows,pos.xz/span).r;
  shadow=max(shadow,texture(shadows,(pos.xz+shift)/span).r);
  shadow=max(shadow,texture(shadows,(pos.xz+2.*shift)/span).r);
  shadow*=exposure;
  c*=1.-.45*shadow*(1.-smoothstep(950.,2520.,distanceToEye));
  float number,twin;
  vec4 fieldPos=runwayAt(pos.xz,number,twin);
  if(abs(fieldPos.x)<275. && abs(fieldPos.y)<fieldPos.w+100.){
    float light=.63+.39*diffuse;
    c=runwayPaint(c,fieldPos,number,twin,p,fleck,wet,dry,light);
  }
  if(distanceToEye<311. && pos.y>1.){
    // Reconstruct nearby stone footprints on the actual curved terrain.
    vec2 corner=floor(p/5.-.5);
    for(int k=0;k<4;k++){
      vec2 id=corner+vec2(k%2,k/2);
      vec4 j=scatter(id+314.);
      vec2 base=(id+j.xy)*5.-origin;
      if(cleared(base))continue;
      float incline=textureLod(climateMap,uv(base),0.).a;
      float size=rockScale(j,incline,distanceToEye);
      vec2 delta=(pos.xz-base)/max(.001,size);
      if(dot(delta,delta)>5.)continue;
      if(j.z>rockChance(base,textureLod(runoff,uv(base),0.).r,incline))continue;
      vec2 shade=delta+sun.xz*.52;
      shade.y*=1.24;
      c*=.56+.44*smoothstep(.42,1.65,length(shade));
    }
  }
  // The blast lights and scorches the ground where the aircraft shadow was.
  if(elapsed>=0.){
    float d=distance(aircraftPos.xyz,pos);
    float scorch=1.-smoothstep(2.,7.,d+2.5*noise(pos.xz));
    if(!splash)c*=1.-.77*scorch;
    c+=vec3(1.,.38,.055)*exp(-d*.14-elapsed*3.)*2.;
  }else c*=1.-exposure*aircraftShade;
  // Compress bright snow gently so grooves remain visible in direct light.
  vec3 highlights=max(vec3(0.),c-.74);
  c=min(c,vec3(.74))+.26*(1.-exp(-highlights/.26));
  vec3 shaded=fog(c,pos);
#ifdef CITY_LIGHTS
  // The filtered land-use channel already holds the planner's block density.
  // Include adjacent lots at street edges, then fade with the terrain cache.
  float dark=night(pos);
  if(dark>0. && waterDepth<=0.){
    vec2 stepUV=vec2(cell/span,0.);
    float around=textureLod(runoff,tex+stepUV,0.).b+textureLod(runoff,tex-stepUV,0.).b+
                 textureLod(runoff,tex+stepUV.yx,0.).b+textureLod(runoff,tex-stepUV.yx,0.).b;
    float density=.48*useMask.y+.13*around;
    shaded+=cityLight(c,dark*(.52*density+streetGlow),distanceToEye);
  }
#endif
  if(transmission>0.){
    float glancing=1.-clamp((eye.y-pos.y)/distanceToEye,0.,1.);
    float bed=transmission*(1.-smoothstep(0.,.09,waterDepth)*(.26+.52*pow(glancing,4.)));
    shaded=mix(water,shaded*mix(vec3(1.),vec3(.59,.83,.85),smoothstep(.0,.36,waterDepth)),bed);
  }
  if(overlayIndex!=0){
    float value=texture(overlayMap,cellCentered?pos.xz/span:uv(pos.xz)).r;
    ${overlayShader}
    float axis=clamp(value,0.,1.)*float(stops-1);
    int idx=min(int(axis),stops-2);
    vec3 tint=discrete && cellCentered?ramp[int(round(axis))]:mix(ramp[idx],ramp[idx+1],axis-float(idx));
    // Keep relief legible at intermediate opacity. Full strength shows raw colors.
    float shade=mix(.62+max(0.,dot(normal,sun))*.45,1.,smoothstep(.85,1.,opacity));
    vec3 dataColor=mix(tint*shade,skyColor(normalize(pos-eye)),smoothstep(4200.,10500.,survey?range:distanceToEye));
    shaded=mix(shaded,dataColor,opacity);
  }
  if(range>7600.)shaded=mix(shaded,skyline(pos,footprint),smoothstep(7600.,9900.,range));
  color=vec4(shaded,1.);
}`

// Resolve terrain edges before compositing the independently sampled
// aircraft. Keep the nearest depth so colour filtering never moves a cliff.
export const presentVert = `#version 300 es
out vec2 uv;
void main(){
  uv=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
  gl_Position=vec4(uv*2.-1.,0.,1.);
}`
export const presentFrag = (withDepth: boolean) => `#version 300 es
precision highp float;
uniform highp sampler2D scenery;
uniform highp sampler2D sceneDepth;
in vec2 uv;
out vec4 color;
float luma(vec3 c){return dot(c,vec3(.25,.625,.125));}
vec3 resolveScene(){
  vec2 stepUV=1./vec2(textureSize(scenery,0));
  vec3 center=texture(scenery,uv).rgb;
  vec3 nw=textureLod(scenery,uv+vec2(-.5,.5)*stepUV,0.).rgb;
  vec3 ne=textureLod(scenery,uv+.5*stepUV,0.).rgb;
  vec3 sw=textureLod(scenery,uv-.5*stepUV,0.).rgb;
  vec3 se=textureLod(scenery,uv+vec2(.5,-.5)*stepUV,0.).rgb;
  float a=luma(nw),b=luma(ne),c=luma(sw),d=luma(se);
  float low=min(min(a,b),min(c,d)),high=max(max(a,b),max(c,d));
  // Restore local contrast in low-contrast rock and foliage. At silhouettes
  // integrate along the edge tangent instead of sharpening stair steps.
  vec3 average=.25*(nw+ne+sw+se);
  // A subpixel sliver can hit only the centre sample. Don't amplify it
  // as texture detail when all four neighbours agree against it.
  float outlier=smoothstep(.044,.145,abs(luma(center-average)));
  vec3 crisp=mix(center+.42*(center-average),average,outlier);
  float edge=smoothstep(.022,.095,high-low);
  if(edge==0.)return crisp;
  vec2 axis=vec2((a+b)-(c+d),(a+c)-(b+d));
  vec2 span=stepUV*clamp(axis/(min(abs(axis.x),abs(axis.y))+.035),-6.,6.);
  vec3 inner=.5*(textureLod(scenery,uv-span/6.,0.).rgb+textureLod(scenery,uv+span/6.,0.).rgb);
  vec3 outer=.5*inner+.25*(textureLod(scenery,uv-span*.5,0.).rgb+textureLod(scenery,uv+span*.5,0.).rgb);
  float y=luma(outer);
  return mix(crisp,y<low||y>high?inner:outer,edge*(1.-outlier));
}
void main(){
  color=vec4(resolveScene(),1.);
  ${withDepth ? 'gl_FragDepth=texture(sceneDepth,uv).r;' : ''}
}`

export const planeVert =
  common +
  `
layout(location=0) in vec3 vertex;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 paint;
uniform mat4 model;
uniform float wheels;
uniform vec2 propSpin;
out vec3 n;
out vec3 c;
out vec3 p;
out vec3 local;
flat out float glass;
void main(){
  vec3 point=vertex;
  vec3 direction=normal;
  if(paint.r<0.)point.y*=wheels;
  if(paint.g<0.){
    float angle=propSpin.x+.88-float(gl_InstanceID)*propSpin.y;
    mat2 spin=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
    point.xy=spin*(point.xy-vec2(0.,.04))+vec2(0.,.04);
    direction.xy=spin*direction.xy;
  }
  p=(model*vec4(point,1.)).xyz;
  n=mat3(model)*direction;
  c=abs(paint);
  glass=float(paint.b<0.);
  local=point;
  gl_Position=vp*vec4(p,1.);
}`
export const planeFrag =
  common +
  `
in vec3 n;
in vec3 c;
in vec3 p;
in vec3 local;
flat in float glass;
uniform mat4 model;
out vec4 color;

// Paint in airframe coordinates so insignia and panel lines follow the
// curved skin without coplanar decal polygons or a texture download.
float band(float distanceToLine,float width,float aa){
  return 1.-smoothstep(width-aa,width+aa,abs(distanceToLine));
}
float box(vec2 p,vec2 size){
  vec2 d=abs(p)-size;
  return max(d.x,d.y);
}
float roundel(vec2 p,float aa){
  float a=atan(p.x,p.y+.00001);
  float sector=mod(a+.62832,1.25664)-.62832;
  float star=length(p)*cos(abs(sector)-1.25664)-.268;
  float bars=min(length(p)-1.,box(p,vec2(1.95,.32)));
  float cutout=min(star,box(vec2(abs(p.x)-1.47,p.y),vec2(.385,.076)));
  return 1.-smoothstep(-aa,aa,max(bars,-cutout));
}
// Grey-on-grey markings follow the swept edges in plan view.
vec3 raptorPaint(vec3 base,vec3 q,float aa){
  float x=abs(q.x),y=q.y,z=q.z;
  vec3 trim=vec3(.62,.635,.649);
  vec3 ink=vec3(.153,.17,.19);
  vec3 paint=vec3(.464,.478,.492);
  vec3 camoGrey=vec3(.332,.346,.37);
  float grain=sin(5.*x+3.1*z)*cos(3.*x-4.1*z);
  if(y>1.0 && x>1.6){
    float border=min(z-2.0-.784*y,7.77-.528*y-z);
    float field=min(border-.325,min(y-1.23,3.072-y));
    vec3 fin=mix(paint,camoGrey,smoothstep(.04,.31,field+.092*sin(4.*z+5.*y)));
    fin*=1.-.33*band(z+.526*y-7.415,.017,aa);
    if(base.r>.59 || base.r<.32)fin=base;
    if(dot(n,model[0].xyz)*q.x<0.)return fin;
    vec2 t=vec2((4.907-z)*sign(q.x),y-1.947);
    // Twin F stencil and small serial below it.
    vec2 f=vec2(t.x-.303*sign(t.x),t.y);
    float code=min(box(f+vec2(.165,0),vec2(.055,.308)),
      min(box(f-vec2(.016,.253),vec2(.233,.055)),box(f-vec2(-.024,.033),vec2(.191,.048))));
    vec2 d=t-vec2(.089,-.534);
    float zero=abs(box(d+vec2(.278,0.),vec2(.077,.099)))-.022;
    float four=min(box(d-vec2(.051,0.),vec2(.021,.12)),box(d+vec2(.009,.036),vec2(.092,.02)));
    if(d.y>-.036)four=min(four,abs(d.x+.069-.65*d.y)-.025);
    d.x-=.271;
    float two=min(box(vec2(d.x,abs(d.y)-.098),vec2(.093,.02)),box(d,vec2(.093,.019)));
    two=min(two,box(vec2(d.x-.073*sign(d.y),d.y),vec2(.02,.098)));
    float mark=min(code,min(two,min(zero,four)));
    return mix(fin,ink,1.-smoothstep(-aa,aa,mark));
  }
  if(y<-.256 || (x>2.27 && dot(n,model[1].xyz)<-.25)){
    float joint=box(vec2(x-.783,z-.236),vec2(.656,1.93));
    return base*(1.-.235*band(joint,.012,aa));
  }
  if(z< -7.94 || base.r<.35 || (z>5.85 && x<1.934))return base;
  if(x>1.7 && z>5.42 && z>6.315-.301*x){
    float rim=min(min(x-1.811,4.449-x),min(z-max(6.34-.294*x,1.074*x+2.123),
      min(6.25+x,9.97-.334*x)-z));
    vec3 tail=mix(trim,paint,smoothstep(.226-aa,.226+aa,rim));
    return mix(tail,camoGrey,smoothstep(.373,.521,rim+.133*grain));
  }
  if(x>2.26 && z> -1.67){
    float lead=z-.9*x+3.55;
    float trail=min(6.32-.315*x-z,9.852-.9*x-z);
    float rim=min(min(lead*.743,trail),6.796-x);
    float field=rim-.532;
    float lobe=length(vec2(x-3.94,.76*(z-2.31)))-1.289;
    float camo=min(field+.104*grain,-lobe+.349*sin(2.4*z)+.27*grain);
    camo=max(camo,min(field+.053*cos(7.*x),.524-length(vec2(x-5.34,z-2.91))));
    vec3 wing=mix(paint,camoGrey,smoothstep(-.086,.1,camo));
    wing=mix(wing,trim,1.-smoothstep(.247-aa,.247+aa,rim));
    float flap=z+.306*x-5.55;
    float line=min(abs(lead-.43),abs(trail-.126));
    if(x<5.94)line=min(line,abs(flap));
    if(flap>0.)line=min(line,min(abs(x-4.326),abs(x-5.94)));
    wing*=1.-.53*band(line,.014,aa);
    float tip=box(vec2(x-5.32,z+.306*x-5.337),vec2(.286,.031));
    wing=mix(wing,ink,1.-smoothstep(-aa,aa,tip));
    if(q.x<0. && dot(n,model[1].xyz)>0.){
      vec2 uv=vec2(x-4.996,z-2.788)/.261;
      if(abs(uv.x)<2.1&&abs(uv.y)<1.1)wing=mix(wing,trim,roundel(uv,aa/.261)*.77);
    }
    return wing;
  }
  if(base.r>.596)return base;
  float shoulder=abs(x-1.416+.121*sin(2.7*z))-.311+.117*grain;
  vec3 body=mix(paint,camoGrey,(1.-smoothstep(-.16,.225,shoulder))*smoothstep(-5.4,-2.36,z));
  body+=.037*exp(-x*x*4.);
  vec2 vent=vec2(x-1.27,z+4.016+.77*(x-1.27));
  float stencil=box(vent,vec2(.172,.054));
  float hatch=box(vec2(x-.624,z+3.45),vec2(.245,.298));
  hatch=max(hatch,abs(x-.624)+abs(z+3.45)-.468);
  float access=abs(x-1.797)+abs(z+.87)-.263;
  float joint=min(abs(hatch),abs(access));
  body=mix(body,trim,1.-smoothstep(-aa,aa,access));
  stencil=min(stencil,access+.126);
  if(abs(z+.75)<.824 && x<.471){
    float stripe=abs(x-.199+.117*(z+.311))-.036;
    if(z<-.42 && z> -1.372)stencil=min(stencil,stripe);
    if(x<.131)stencil=min(stencil,box(vec2(x,mod(z+.03,.299)-.149),vec2(.091,.027)));
  }
  float centre=box(vec2(x,z-.113),vec2(.188,.393));
  centre=max(centre,x+abs(z-.113)-.467);
  if(z>.52 && z<1.761 && x>.33 && x<.985){
    float zig=abs(fract(x*4.)-.5)*.242;
    joint=min(joint,abs(mod(z+zig,.652)-.28));
  }
  joint=min(joint,abs(centre));
  float slot=box(vec2(x-.698,z-2.395),vec2(.172,.305));
  stencil=min(stencil,max(slot,x-.87+max(z-2.58,0.)));
  if(x>1.77 && z> -3.4 && z<2.64)joint=min(joint,abs(x-1.966));
  body*=1.-.34*band(joint,.014,aa);
  body*=1.-.175*(1.-smoothstep(-aa,aa,min(hatch,centre)));
  return mix(body,ink,1.-smoothstep(-aa,aa,stencil));
}
// The same narrow stencil appears in full on the fins and as 972
// on the forward nacelles. Coordinates read left to right on both sides.
float serial(vec2 p,float aa){
  vec2 q=vec2(mod(p.x+.5,1.)-.5,p.y);
  float digit=floor(p.x+.5);
  float bar=box(vec2(q.x,q.y-.53),vec2(.34,.075));
  float upright=box(q-vec2(.265,.265),vec2(.075,.27));
  float mark;
  if(digit==0.){
    mark=min(box(q,vec2(.075,.605)),box(q+vec2(.097,-.453),vec2(.15,.077)));
  }else if(digit==1. || digit==3.){
    mark=min(bar,max(abs(q.x-.47*q.y)-.083,abs(q.y)-.6));
  }else{
    mark=min(bar,min(upright,box(q,vec2(.34,.071))));
    float side=digit==2.?1.:-1.;
    mark=min(mark,box(q-vec2(.265*side,-.27),vec2(.075,.31)));
    if(digit==2.)mark=min(mark,box(q+vec2(.265,-.27),vec2(.075,.27)));
    else mark=min(mark,box(q+vec2(0.,.53),vec2(.34,.075)));
  }
  return 1.-smoothstep(-aa,aa,mark);
}
vec3 blackbirdPaint(vec3 base,vec3 q,float aa){
  float x=abs(q.x), y=q.y, z=q.z;
  vec3 red=vec3(.69,.112,.063), ink=vec3(.59,.58,.54);
  float side=sign(q.x), up=dot(n,model[1].xyz);
  if(y>1.41 && x>3.){
    float edge=min(z-6.04-.87*y,12.13-.2*y-z);
    base*=1.-.33*band(min(edge-.18,y-1.59),.014,aa);
    if(dot(n,model[0].xyz)*side>0.){
      vec2 t=vec2((10.03-z)*side,y-2.27)/.361;
      t.x+=2.;
      if(t.x>-.5 && t.x<4.5 && abs(t.y)<.8)
        base=mix(base,ink,serial(t,aa/.361));
    }
    return base;
  }
  // Wrap the panel breaks and banks of louvres around the cylinders.
  if(abs(x-4.27)<1.001 && z> -1.33){
    if(z<.24 || z>10.49 || base.r<.05)return base;
    float angle=atan(x-4.27,y-min(.326,.09+.025*z));
    float arc=abs(angle);
    float joint=min(min(abs(z-1.21),abs(z-4.85)),min(abs(z-8.42),abs(z-10.22)));
    float vent=box(vec2(arc-.82,z-2.05),vec2(.56,.155));
    vent=min(vent,box(vec2(arc-.79,z-3.19),vec2(.164,.486)));
    if(arc<.231)vent=min(vent,abs(z-3.19)-.486);
    float port=box(vec2(arc-.56,z-9.31),vec2(.22,.279));
    joint=min(joint,min(abs(port),abs(vent)-.025));
    base*=1.-.47*band(joint,.016,aa);
    float slat=.24+.36*smoothstep(.011,.026,abs(mod(z,.068)-.034))*(1.-smoothstep(.012,.04,aa));
    base*=mix(slat,1.,smoothstep(-aa,aa,min(vent,port)));
    vec2 t=vec2((.81-z)*side,1.42-angle)/.202;
    t.x+=3.;
    if(x>5.04 && t.x>1.5 && t.x<4.5 && abs(t.y)<.8)base=mix(base,ink,serial(t,aa/.202));
    return base;
  }
  if(y<-.69)return base;
  if(z< -1.72){
    float seam=min(abs(z+14.13),abs(z+9.16));
    if(x>.79)seam=min(seam,abs(mod(z+.3,1.42)-.71));
    base*=1.-.38*band(seam,.012,aa);
    if(y>.86 && z> -9.){
      float hatch=box(vec2(x,z+6.78),vec2(.283,.516));
      float lens=length(vec2(x,z+8.23))-.131;
      base*=1.-.68*(1.-smoothstep(-aa,aa,hatch));
      base=mix(base,ink,band(lens,.039,aa));
      base=mix(base,red,band(hatch,.027,aa));
    }
    if(y>.18 && z< -10.){
      float stencil=box(vec2(x-.688,z+12.624),vec2(.061,.201));
      base=mix(base,red,band(stencil,.014,aa));
      base=mix(base,vec3(.96,.65,.14),1.-smoothstep(.053-aa,.053+aa,length(vec2(x-.697,z+13.))));
    }
    return base;
  }
  if(x<1.04){
    float hatch=box(vec2(x,z-7.03),vec2(.281,.568));
    base*=1.-.41*band(min(abs(hatch),abs(z-10.45)),.017,aa);
    return base;
  }
  bool outer=x>5.;
  float lead=z-(outer?1.875*x-5.37:1.86*x-5.2);
  float aft=outer?10.86:10.55;
  float seam=min(abs(z-aft),abs(z-aft+.495));
  if(lead>0. && lead<1.48 && (!outer || x>6.14)){
    float tooth=abs(fract(x*2.09)-.5);
    seam=min(seam,min(abs(lead-1.23),abs(tooth-.43*(lead-.073))));
  }
  if(z>aft)seam=min(seam,abs(mod(x,.91)-.455));
  base*=1.-.38*band(seam,.016,aa);
  if(up<0.)return base;
  // Red walk boundaries enclose the longitudinal corrugations. Fade
  // the ridges before they become narrower than a pixel.
  float field=outer?min(x-5.43,min(lead-1.29,10.38-z)):
    min(min(x-1.39,3.124-x),min(min(z+.8,z-1.57*x+3.26),9.67-z));
  float ribs=smoothstep(.0,.11,field)*(1.-smoothstep(.012,.053,aa));
  base+=ribs*(.014+.022*cos(73.*x));
  return outer?base:mix(base,red,band(field,.029,aa));
}
float stripe(vec2 p,vec2 a,vec2 b){
  vec2 v=b-a;
  return length(p-a-v*clamp(dot(p-a,v)/dot(v,v),0.,1.));
}
vec3 spiritPaint(vec3 base,vec3 q,float aa){
  float x=abs(q.x),y=q.y,z=q.z;
  if(base.r<.1 || y< -1.2)return base;
  vec2 p=vec2(x,z);
  float lead=z+10.6-.655*x;
  float aft=x<13.1?11.69-.65*x:.65*x-5.34;
  float seam=abs(lead-.77);
  if(x>7.2 && x<22.2){
    seam=min(seam,abs(aft-z-1.4));
    if(z>aft-1.4)seam=min(seam,min(abs(x-13.1),abs(x-17.1)));
    base*=1.-.12*smoothstep(-aa,aa,z-aft+1.4);
  }
  base*=.98+.017*sin(2.4*x+z)*cos(3.*z-.5*x);
  base*=.88+.12*smoothstep(.72,.8,lead);
  base*=1.-.52*band(seam,.022,aa);
  if(y<0.){
    float doors=min(abs(box(p-vec2(3.95,1.56),vec2(.71,1.27))),
      abs(box(p+vec2(0.,5.55),vec2(.46,1.25))));
    return base*(1.-.45*band(doors,.019,aa));
  }
  vec3 ink=vec3(.69,.694,.675);
  // Soot-dark troughs converge at the two notches.
  float u=abs(x-4.);
  float trough=max(u-1.38,3.54-.55*u-z);
  if(trough<aa){
    float lining=band(u-.70,.46,aa)*(1.-.85*band(u-.7,.04,aa));
    vec3 metal=vec3(.056,.05,.054)+lining*vec3(.18,.139,.11)*smoothstep(3.3,6.6,z);
    base=mix(metal,base,smoothstep(-aa,aa,trough));
  }
  // Walk boundaries wrap around the intake lip.
  float hatch=abs(box(p-vec2(4.,-.33),vec2(1.09,.22)));
  hatch=min(hatch,abs(box(p-vec2(.54,-5.95),vec2(.39,.46))));
  if(z< -3.4){
    float nose=min(stripe(p,vec2(3.2,-4.95),vec2(3.2,-5.78)),
      stripe(p,vec2(3.2,-5.78),vec2(4.04,-6.33)));
    nose=min(nose,stripe(p,vec2(4.04,-6.33),vec2(7.78,-3.88)));
    nose=min(nose,stripe(p,vec2(3.2,-4.95),vec2(5.28,-4.95)));
    nose=min(nose,stripe(p,vec2(5.28,-4.95),vec2(5.73,-4.64)));
    hatch=min(hatch,nose);
    base*=1.-.4*band(max(x-.55,-9.76-z)+.06,.08,aa)*band(z+9.62,.13,aa);
  }
  base=mix(base,ink,.47*band(hatch,.021,aa));
  if(x>5.4){
    // Double walkway outlines follow both sweeps and turn at the clipped tip.
    float walk=min(stripe(p,vec2(5.88,5.08),vec2(12.88,.5)),
      stripe(p,vec2(12.88,.5),vec2(21.94,6.43)));
    walk=min(walk,stripe(p,vec2(21.94,6.43),vec2(22.84,5.05)));
    walk=min(walk,stripe(p,vec2(5.88,5.08),vec2(5.88,2.1)));
    walk=min(walk,stripe(p,vec2(5.88,2.1),vec2(7.7,.93)));
    walk=min(walk,stripe(p,vec2(7.7,.93),vec2(7.7,-2.62)));
    walk=min(walk,stripe(p,vec2(7.7,-2.62),vec2(8.43,-3.73)));
    float mark=abs(walk-.21);
    mark=min(mark,abs(box(p-vec2(6.41,-.59),vec2(.64,.2))));
    base=mix(base,ink,.52*band(mark,.025,aa));
    if(q.x<0.)base=mix(base,ink,roundel((p-vec2(18.14,3.05))/.31,aa/.31));
    float light=length(p-vec2(23.2,6.47));
    base*=1.-.8*band(light,.14,aa);
    return mix(base,vec3(1.,.73,.39),band(light,.065,aa));
  }
  // Small side stencils on the crown.
  vec2 t=vec2(sign(q.x)*(z-.53),x-1.17);
  float code=min(abs(box(t+vec2(.14,0.),vec2(.096,.14)))-.027,
    min(abs(abs(t.x)-.425)-.032,max(abs(t.x-.14+.53*t.y)-.035,t.x-.28)));
  code=min(code,box(t-vec2(.14,-.138),vec2(.117,.028)));
  base=mix(base,ink,1.-smoothstep(-aa,aa,max(code,abs(t.y)-.17)));
  float triangle=max(abs(x-1.02)+.58*(z+6.65),-6.87-z);
  base=mix(base,vec3(.68,.095,.043),band(triangle,.031,aa));
  return base;
}
// The glass paint encodes the centre, instrument and scale in seat space.
// Keep the markings attached to each bezel when looking across the panel.
uniform vec4 gauges; // speed fraction, altitude in km, climb in m/s, true heading
vec3 display(vec3 q){
  float instrument=floor(c.b);
  vec2 p=(q.xy-vec2(c.r-1.,-c.g))/fract(c.b);
  float aa=clamp(.55*length(fwidth(p)),.008,.1);
  vec3 mint=vec3(.39,.92,.79),dark=vec3(.017,.046,.054),gold=vec3(1.,.72,.24);
  if(instrument==1.){
    float horizon=dot(p,vec2(model[0].y,model[1].y))-2.3*model[2].y;
    vec3 screen=mix(vec3(.24,.15,.08),vec3(.045,.23,.36),smoothstep(-aa,aa,horizon));
    screen=mix(screen,mint,band(horizon,.012,aa));
    float bars=max(abs(mod(horizon+.25,.5)-.25),abs(p.x)-.24);
    screen=mix(screen,mint,.7*band(max(bars,0.),.011,aa));
    return mix(screen,gold,band(max(abs(p.y),abs(abs(p.x)-.38)-.2),.031,aa));
  }
  if(instrument==2. || instrument==8.){
    if(instrument==8.)p.x*=.5;
    float lane=abs(mod(p.x+.8,.4)-.2);
    if(abs(p.x)>(instrument==8.?.4:.8) || abs(p.y)>.78)return dark;
    if(lane>.108)return mix(dark,mint,.5*band(mod(p.y+.1,.2)-.1,.008,aa));
    float level=p.y+.78-1.56*power;
    vec3 fill=mix(mint*.6,vec3(.058,.12,.13),smoothstep(-aa,aa,level));
    return mix(fill,mint,band(level,.023,aa));
  }
  float radius=length(p);
  float angle=atan(p.x,p.y+.00001);
  bool compass=instrument==3.;
  if(compass && radius>.94)return dark;
  float dial=compass?angle+gauges.w:angle;
  float stepAngle=6.283185/(compass?36.:40.);
  float tick=abs(mod(dial+stepAngle*.5,stepAngle)-stepAngle*.5);
  float major=stepAngle*(compass?3.:4.);
  float inner=abs(mod(dial+major*.5,major)-major*.5)<.065?.65:.77;
  vec3 ink=compass?mint:vec3(.92,.9,.77);
  vec3 screen=mix(dark,ink,band(tick,.028,aa)*smoothstep(inner-aa,inner+aa,radius));
  if(compass){
    screen=mix(screen,mint*.6,band(radius-.62,.015,aa));
    if(cos(dial)>.993 && radius>.62)return gold;
    float wings=box(p,vec2(.26,.022));
    return mix(screen,ink,band(max(0.,min(wings,box(p,vec2(.022,.32)))),.01,aa));
  }
  float needle=instrument==4.?gauges.x*5.-2.5:instrument==5.?fract(gauges.y)*6.283185:
    instrument==6.?clamp(gauges.z*.065,-2.5,2.5):power*5.-2.5;
  float line=dot(p,vec2(cos(needle),-sin(needle)));
  if(cos(angle-needle)>0. && radius<.81)screen=mix(screen,ink,band(line,.039,aa));
  return mix(screen,gold,1.-smoothstep(.085,.085+aa,radius));
}
vec3 livery(vec3 base){
  if(jet<0.)return base;
  float x=abs(local.x),y=local.y,z=local.z;
  float aa=clamp(.5*length(fwidth(local)),.002,.1);
  if(jet==0.){
    if(y>.75 && x>.46 && x<5.06 && z>-.83 && z<.73){
      float ribs=band(mod(x,.39)-.195,.012,aa);
      base*=1.-.065*ribs;
      if(x<4.32){
        base*=1.-.31*band(z-.16,.008,aa);
        if(z>.16)base*=1.-.29*band(x-1.84,.009,aa);
      }
    }
    return base;
  }
  if(jet==1.)return raptorPaint(base,local,aa);
  if(jet==3.)return spiritPaint(base,local,aa);
  return blackbirdPaint(base,local,aa);
}
void main(){
  vec3 r=normalize(p-eye);
  vec3 normal=normalize(n);
  vec3 reflected=reflect(r,normal);
  float direct=daylight(visibleSun());
  float k=max(0.,dot(normal,sun));
  float rim=pow(clamp(1.+dot(r,normal),0.,1.),3.);
  vec3 surface=livery(c);
  vec3 lit=surface*(.60+.19*normal.y+vec3(.53,.48,.43)*sunlight(visibleSun())*k);
  float highlight=max(0.,dot(reflected,sun))*direct;
  vec3 sky=mix(vec3(.085,.105,.135),skyColor(reflected),smoothstep(-.24,.42,reflected.y));
  if(jet<0. && glass>0.)lit=display(local);
  else if(glass>0.){
    lit=c*(.55+.33*k*direct)+sky*(.36+.5*rim);
    lit+=vec3(.34,.32,.28)*exp(-abs(reflected.y)*16.);
    if(jet>1.)lit+=sky*.17;
    if(jet==1.){
      float crown=dot(normal,model[1].xyz);
      lit=mix(vec3(.057,.053,.058),vec3(.303,.149,.054),pow(rim,.62));
      lit+=vec3(.49,.314,.161)*exp(-abs(reflected.y-.38)*5.);
      lit+=sky*(.094+.335*smoothstep(.64,.99,crown));
    }
    lit+=pow(highlight,150.);
  }else{
    lit+=vec3(1.,.89,.71)*.23*pow(highlight,51.);
    if(jet>0.)lit+=sky*(.055+.26*rim);
    if(jet==1. && c.r>.35){
      float sheen=pow(max(0.,dot(normal,normalize(sun-r))),7.);
      lit+=vec3(.182,.176,.17)*sheen*direct;
      lit*=.94+.08*reflected.y;
    }
    if(jet>1. && c.r<.2){
      float sheen=max(0.,dot(normal,normalize(sun-r)));
      lit+=vec3(.224,.211,.193)*pow(sheen,12.)*direct;
      lit+=vec3(.064,.073,.089)*smoothstep(.21,.93,reflected.y);
    }
    if(jet==3. && c.r<.2)lit*=.48+.52*smoothstep(.04,.18,surface.r);
    if(c.r>1.3)lit=mix(vec3(.64,.225,.07),c,smoothstep(.15,.88,power));
  }
  if(jet==3. && local.y>.8 && local.z< -6.){
    // Wrap the two front panes around the nose and rake the side posts.
    float x=abs(local.x),z=local.z,y=local.y;
    float post=z+7.37+.5*(y-1.3);
    float front=max(max(.064-x,post+.069),z+7.72-.26*x*x);
    float side=max(max(.069-post,z+6.33-.22*(y-1.3)),1.29-.18*(y-1.3)-x);
    float window=max(min(front,side),1.01+.045*x-y);
    float aa=max(.002,.5*fwidth(window));
    lit=mix(lit,vec3(.41,.44,.47),1.-smoothstep(.055-aa,.055+aa,window));
    vec3 pane=vec3(.018,.029,.045)+sky*(.16+.42*rim);
    pane+=vec3(.24,.23,.21)*exp(-abs(reflected.y)*13.)+pow(highlight,145.);
    lit=mix(lit,pane,1.-smoothstep(-aa,aa,window));
  }
  if(c.r<1.3 && !(jet<0. && glass>0.))lit*=illumination(visibleSun());
  color=vec4(lit,1.);
}`

export const firVert =
  common +
  `
layout(location=0) in vec3 pine;
layout(location=1) in vec3 broadleaf;
layout(location=2) in vec3 spray;
layout(location=3) in vec4 instance;
uniform bool nearTree;
uniform bool reflectedTree;
uniform float treeRange;
out vec3 tint;
out vec2 leaf, plan;
flat out vec2 species;
flat out float transition;
flat out float overhead;
flat out float trunk;
void main(){
  vec2 root=eye.xz+mod(instance.xy-eye.xz+span*.5,span)-span*.5;
  float horizontal=distance(eye.xz,root);
  bool skyline=fract(instance.w*16.)<.125;
  float limit=skyline && !reflectedTree?${silhouetteRange}.:${standRange}.;
  if(horizontal>(nearTree?280.*treeRange:limit)){gl_Position=vec4(2.,2.,2.,1.);return;}
  // The coarse clip test does not need the precise contact elevation.
  float ground=level(textureLod(field,uv(root),0.));
  vec4 clip=vp*vec4(root.x,ground,root.y,1.);
  if(abs(clip.x)>clip.w+200. || abs(clip.y)>clip.w+200. ||
     abs(eye.y-ground)>(nearTree?360.:limit+80.)){gl_Position=vec4(2.,2.,2.,1.);return;}
  float y=height(root);
  vec3 pos=vec3(root.x,y,root.y);
  float d=distance(pos,eye);
  // Stagger the handoff within each grove. Keep the remaining trees
  // tall enough to break up ridgelines even at a grazing angle.
  float fade=d/limit+.13*fract(instance.w*43.);
  float scale=instance.z*(1.-smoothstep(.81,1.,fade));
  float start=154.+66.*fract(instance.w*67.51);
  transition=reflectedTree?1.:smoothstep(start,start+60.,d/treeRange);
  if(reflectedTree)scale*=1.-smoothstep(165.,360.,(eye.y-waterLevel(root))/treeRange);
  if((nearTree?transition>=1.:transition<=0.) || scale<.1 || y<=waterLevel(root)){
    gl_Position=vec4(2.,2.,2.,1.);
    return;
  }
  float broad=step(1.,instance.w), trait=fract(instance.w);
  trunk=0.;
  overhead=0.;
  vec2 climate=textureLod(climateMap,uv(root),0.).rg;
  float humid=smoothstep(.64,.81,climate.r)*smoothstep(.45,.71,climate.g);
  float warm=smoothstep(.22,.62,climate.r), dry=1.-smoothstep(.31,.67,climate.g);
  // Cold slopes favor low, tapering spruce. Warmer sites mix in open
  // pines, and dry broadleaf woodland develops spreading umbrella crowns.
  float chance=mix(.06+.36*warm+.26*dry,.08+.65*dry+.09*humid,broad);
  float raised=step(fract(trait*4.9),chance);
  species=vec2(nearTree?broad:2.+broad+2.*raised,6.+broad);
  float width=.86+.53*fract(trait*9.7)+.18*raised-.18*humid;
  float light;
  float a=instance.w*6.283185;
  mat2 spin=mat2(cos(a),sin(a),-sin(a),cos(a));
  vec2 lean=(fract(instance.w*vec2(4.5,2.8))-.5)*mix(.057,.155,broad);
  if(nearTree){
    vec3 limb=mix(pine,broadleaf,broad);
    if(limb.y>0.)limb.y+=raised*.48*(1.-limb.y)*(1.+(1.-broad)*limb.y);
    limb.xz=spin*limb.xz;
    float facing=daylight(sun.y)*dot(limb.xz,sun.xz)*inversesqrt(dot(limb.xz,limb.xz)+.0001);
    float exposure=.68+.48*max(0.,facing)+.27*limb.y;
    trunk=float(spray.z<0.);
    light=exposure*abs(spray.z);
    leaf=spray.xy;
    limb.xz*=width;
    limb.xz+=limb.y*lean;
    pos+=limb*scale;
  }else{
    float side=gl_VertexID%2==1?1.:-1.;
    float top=gl_VertexID>=2?1.:0.;
    // Incline the cutout toward the eye as the camera climbs. An overhead
    // projection replaces the side profile before it collapses to a line.
    vec3 toEye=(eye-pos)/d;
    vec3 right=horizontal<.001?vec3(1.,0.,0.):normalize(vec3(toEye.z,0.,-toEye.x));
    vec3 up=cross(toEye,right);
    overhead=smoothstep(.38,.86,abs(toEye.y));
    float breadth=width*mix(.69,1.06,broad)*(1.+.23*smoothstep(220.,930.,d));
    float tall=mix(1.02,1.11,broad);
    float center=mix(.49,.59+.22*raised,overhead);
    pos.y+=scale*center;
    pos.xz+=scale*center*lean;
    pos+=scale*(right*(.5*side*breadth)+up*((top-.5)*mix(tall,breadth,overhead)));
    leaf=vec2(.5+side*(trait>.5 ? .5 : -.5),top);
    // Express the overhead image in the same fixed axes as the limbs.
    // The projected quad can turn through the pole without spinning the
    // pattern of branches or rotating the gradient of light across them.
    vec2 radial=right.xz*(.5*side)+vec2(right.z,-right.x)*(top-.5);
    plan=.5+radial*spin;
    vec3 normal=mix(right*side+up*(top-.5),vec3(2.*radial.x,.42,2.*radial.y),overhead);
    light=mix(.48+.68*top,.92,overhead)+.36*daylight(sun.y)*dot(normal,sun);
  }
  vec3 pineColor=mix(vec3(.069,.165,.141),vec3(.218,.341,.204),trait);
  pineColor+=vec3(.055,.014,-.044)*warm;
  vec3 leaves=mix(vec3(.091,.20,.101),vec3(.32,.425,.187),trait);
  leaves*=vec3(1.)+dry*vec3(.24,.012,-.15)-humid*vec3(.38,.09,-.03);
  vec3 c=trunk>.5?vec3(.275,.18,.115):mix(pineColor,leaves,broad);
  float litBySun=smoothstep(-.01,.12,sun.y)*textureLod(field,uv(root),0.).b;
  tint=fog(c*light*mix(vec3(.55,.65,.76),vec3(1.13,1.07,.99),litBySun),pos);
  gl_Position=vp*vec4(curved(pos),1.);
}`
export const firFrag =
  common +
  `
uniform bool nearTree;
uniform highp sampler2DArray canopy;
in vec3 tint;
in vec2 leaf, plan;
flat in vec2 species;
flat in float transition;
flat in float overhead;
flat in float trunk;
out vec4 color;
void main(){
  float threshold=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  if(nearTree?threshold<transition:threshold>=transition)discard;
  if(trunk>.5){
    float bark=texture(stoneMap,leaf*vec2(.47,1.8)).b;
    color=vec4(tint*(.44+.91*bark),1.);
    return;
  }
  vec2 mask=texture(canopy,vec3(leaf,species.x)).rg;
  if(overhead>0.)mask=mix(mask,texture(canopy,vec3(plan,species.y)).rg,overhead);
  if(mask.g<.32)discard;
  float detail=mask.r/mask.g;
  color=vec4(tint*(.26+1.34*detail),1.);
}`

// A tight layer fills the gaps between coarser stands around the camera.
// Both use world-space cells so moving across an origin wrap preserves plants.
export const groundCoverVert =
  common +
  `
out vec3 blade;
void main(){
  bool fine=gl_InstanceID<16384;
  float spacing=fine?.22:.68;
  float reach=fine?13.5:42.;
  vec2 id=floor((eye.xz+origin)/spacing)+vec2(gl_InstanceID%128-64,(gl_InstanceID/128)%128-64);
  vec4 j=scatter(id+(fine?0.:317.));
  vec2 p=(id+j.xy)*spacing-origin;
  vec4 climate=textureLod(climateMap,uv(p),0.);
  if(distance(p,eye.xz)>reach || climate.a>.55 || cleared(p)){
    gl_Position=vec4(2.,2.,2.,1.);return;
  }
  float base=bedrock(p);
  vec4 clip=vp*vec4(p.x,base,p.y,1.);
  float margin=4.+climate.a*80.;
  if(abs(clip.x)>clip.w+margin || abs(clip.y)>clip.w+margin || abs(eye.y-base)>reach+margin){
    gl_Position=vec4(2.,2.,2.,1.);return;
  }
  float tuft=.5+octave(p+origin,vec2(.155,.218),1.).x;
  float patchiness=.5+octave(p+origin,vec2(-.061,.039),1.).x;
  float growth=.35+.72*tuft+.56*patchiness-1.11*climate.b-.68*climate.a;
  float highland=1.-smoothstep(.12,.28,climate.r);
  if(j.z>growth*(1.-highland)){
    gl_Position=vec4(2.,2.,2.,1.);return;
  }
  float y=height(p);
  float bank=y-waterLevel(p);
  vec3 root=vec3(p.x,y,p.y);
  float d=distance(root,eye);
  float reeds=smoothstep(.65,.94,climate.g+.36*(patchiness-.5))*(1.-smoothstep(.2,3.8,bank));
  float edge=mix(.48+1.57*(1.-patchiness),-.19,smoothstep(.02,.85,reeds));
  if(d>reach || bank<edge){
    gl_Position=vec4(2.,2.,2.,1.);return;
  }

  // Five vertices give each blade a curved profile and a tapered tip.
  int corner=gl_VertexID%5;
  float tip=corner<2?0.:corner<4?.56:1.;
  float side=corner%2==0?-1.:1.;
  float i=float(gl_VertexID/5);
  float a=i*2.4+j.x*6.28;
  vec2 direction=vec2(cos(a),sin(a));
  float spread=fract(i*.682+j.y);
  float cold=1.-smoothstep(.1,.32,climate.r);
  float h=(.17+.34*j.w)*(.55+.92*tuft)*(1.+2.1*reeds-.46*cold);
  h*=(fine?.8:1.13)*(1.-smoothstep(reach*.49,reach,d));
  float width=(fine?.031:.053)*(1.-.66*reeds+.24*climate.b)*(.68+.56*spread);
  float cant=fract(i*.427+j.z);
  float bend=tip*(.18+.82*tip);
  vec3 pt=root+vec3(0.,-.038+h*tip*(1.17-.61*spread-.2*bend*cant),0.);
  pt.xz+=direction*h*(spread*.34+(.24+.43*cant)*bend)*(1.-.61*reeds)
         +vec2(-direction.y,direction.x)*h*width*side*(1.-tip*tip);
  pt.x+=h*(.09+.16*j.z)*bend;
  vec3 straw=mix(vec3(.59,.47,.246),vec3(.29,.397,.145),smoothstep(.19,.7,climate.g+.4*(patchiness-.5)));
  straw=mix(straw,vec3(.235,.344,.133),smoothstep(.64,.81,climate.r)*smoothstep(.53,.73,climate.g));
  straw=mix(straw,vec3(.53,.325,.167),cold*(.52+.4*patchiness));
  straw=mix(straw,vec3(.45,.44,.18),reeds);
  float shade=textureLod(shadows,p/span,0.).r;
  straw=mix(straw,vec3(.62,.49,.266),smoothstep(.72,.99,cant)*.53);
  blade=illumination(sun.y)*straw*(.19+.23*j.z+.28*spread+.83*tip)*(.55+.45*textureLod(field,uv(p),0.).b)*(1.-.47*shade);
  gl_Position=vp*vec4(curved(pt),1.);
}`
export const groundCoverFrag =
  common +
  `
in vec3 blade;
out vec4 color;
void main(){color=vec4(blade,1.);}
`

// Expanding fire and smoke, followed by ballistic sparks and tumbling fragments.
export const blastVert =
  common +
  `
uniform float elapsed;
uniform bool splash;
uniform vec2 projectionScale;
out vec2 uvBlast;
flat out vec4 particle;
void main(){
  float t=elapsed;
  int i=gl_InstanceID;
  vec4 u=scatter(vec2(i,17));
  vec3 dir=normalize(u.xyz*2.-1.);
  vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;
  uvBlast=q;
  vec3 p;
  if(i<64){
    float expand=1.-exp(-5.*t);
    p=dir*expand*(2.+u.w*4.);
    p.y=abs(p.y)*.65+t*(2.+6.*u.y);
    p.x+=t*t;
    q*=.9+expand*(1.9+u.z*1.6)+t*1.4;
    particle=vec4(u.xy,u.w,0.);
  }else if(splash && i>=224){
    // Each jet of spray breaks into a misty plume and smaller, faster droplets.
    bool mist=i<352;
    vec4 jetDir=scatter(vec2(i%32,23));
    float angle=6.283*jetDir.x+.18*(u.x-.5);
    // The tallest plumes fan out across the wingspan.
    float side=abs(cos(angle-aircraftPos.w));
    vec2 spread=vec2(cos(angle),sin(angle))*(7.+9.*jetDir.y);
    vec3 reach=vec3(spread.x,(4.+10.*jetDir.z)*(.25+.85*side),spread.y);
    reach*=(.48+.65*u.y)*(mist?1.:1.3);
    float drag=exp(-2.8*t);
    p=reach*(1.-drag);
    p.y-=4.9*t*t;
    vec3 direction=mist?reach:reach*2.8*drag-vec3(0.,9.8*t,0.);
    vec2 axis=normalize((vp*vec4(direction,0.)).xy+vec2(0.,.001));
    float size=mist?.65+u.w*1.1:.04+u.w*.09;
    q*=size*vec2(2.4,1.)*min(1.,.16+4.*t);
    q=mat2(axis,vec2(-axis.y,axis.x))*q;
    float opacity=smoothstep(0.,.8,p.y)*(1.-smoothstep(1.35,2.4,t));
    particle=vec4(u.xy,opacity*(mist?.12+.25*side:.9),mist?3.:4.);
  }else{
    bool spark=i<224;
    vec3 v=dir*(spark?40.:21.)*(.44+.56*u.w);
    v.y=abs(v.y)*(spark?.73:.51);
    float flight=spark?t:min(t,v.y/4.9);
    p=v*flight;
    p.y+=.18-4.9*flight*flight;
    vec2 axis=normalize((vp*vec4(v-vec3(0.,9.8*t,0.),0.)).xy);
    if(!spark){
      float floorY=height(aircraftPos.xz+p.xz)-aircraftPos.y+.12;
      p.y=mix(max(p.y,floorY),floorY,smoothstep(flight,flight+.2,t));
      float angle=flight*17.+float(i);
      axis=vec2(cos(angle),sin(angle));
    }
    q*=spark?vec2(.65,.058):vec2(.18+.65*u.w,.11+.22*u.x);
    q=mat2(axis,vec2(-axis.y,axis.x))*q;
    particle=vec4(u.xyz,spark?1.:2.);
  }
  gl_Position=vp*vec4(aircraftPos.xyz+p,1.);
  gl_Position.xy+=q*projectionScale;
}`
export const blastFrag =
  common +
  `
uniform float elapsed;
in vec2 uvBlast;
flat in vec4 particle;
out vec4 color;
void main(){
  vec2 q=uvBlast;
  float t=elapsed;
  float r=length(q);
  if(particle.w==0.){
    vec2 p=q*4.+particle.xy*180.-vec2(0.,t*3.);
    float billow=.54*noise(p)+.28*noise(2.6*p)+.13*noise(6.7*p)+.05*noise(16.*p);
    float edge=r+.85*(billow-.5);
    float heat=1.35+.48*particle.z-1.42*t-.72*edge-.53*billow;
    vec3 smoke=vec3(.09,.08,.08)+vec3(.32,.31,.3)*billow;
    vec3 flame=mix(vec3(1.,.22,.015),vec3(1.,.98,.65),smoothstep(.24,1.,heat));
    vec3 c=mix(smoke,flame,smoothstep(-.1,.35,heat));
    color=vec4(c,(1.-smoothstep(.38,1.,edge))*(1.-smoothstep(.85,2.4,t)));
  }else if(particle.w==1.){
    color=vec4(1.,.56+particle.x*.4,.15,(1.-smoothstep(.3,1.,r))*(1.-smoothstep(.25,1.1,t)));
  }else if(particle.w>=3.){
    float mist=particle.w==3.?1.:0.;
    vec2 p=q*vec2(7.,3.)+particle.xy*180.;
    float froth=.62*noise(p)+.38*noise(p*3.7);
    float edge=r+mist*(froth-.5);
    vec3 spray=mix(vec3(.48,.73,.85),vec3(1.),froth+.25);
    color=vec4(spray,particle.z*(1.-smoothstep(.18,1.,edge)));
  }else{
    if(abs(q.y+.27*q.x)>.67-.33*q.x)discard;
    color=vec4(vec3(.08+.27*particle.y)+vec3(.94,.24,.02)*max(0.,1.-t*1.6),1.);
  }
}`

export const trailVert =
  common +
  `
uniform vec4 points[${3 * samples}];
uniform int lastPoint;
out vec4 plume;
vec3 position(int i){
  vec3 p=points[3*i+gl_InstanceID].xyz;
  // Rebase older samples when the aircraft wraps around the local map.
  p.xz-=span*round((p.xz-aircraftPos.xz)/span);
  vec4 drift=points[3*i+2];
  return p+drift.xyz*(time-drift.w);
}
void main(){
  int i=gl_VertexID/2;
  float edge=gl_VertexID%2==0?-1.:1.;
  float birth=points[3*i+2].w;
  float age=clamp((time-birth)/${lifetime},0.,1.);
  float density=points[3*i+gl_InstanceID].w;
  vec3 p=position(i);
  vec3 tangent=position(min(i+1,lastPoint))-position(max(0,i-1));
  vec3 axis=cross(eye-p,tangent);
  axis/=max(length(axis),.0001);
  float radius=(.092+.25*sqrt(age)+.53*age)*(.68+.32*density);
  gl_Position=vp*vec4(p+axis*radius*edge,1.);
  plume=vec4(edge,age,density,birth*105.+121.*float(gl_InstanceID));
}`

export const trailFrag =
  common +
  `
in vec4 plume;
out vec4 color;
void main(){
  float age=plume.y;
  // Anchor the breakup to release time so it stays with the shed vapor.
  vec2 q=vec2(plume.w,plume.x);
  float curl=noise(q*vec2(.65,.8))-.5;
  float wisps=noise(q*vec2(2.3,3.8));
  float spread=smoothstep(.0,.115,age);
  float x=plume.x+spread*(.54*curl+.18*(wisps-.5));
  float core=exp(-19.*x*x);
  float mist=exp(-4.*x*x);
  float density=plume.z*(1.-smoothstep(.0,1.,age));
  density*=1.+spread*(.86*curl+.56*(wisps-.5));
  float opacity=mix(.36*core+.26*mist,.32*mist,sqrt(age));
  color=vec4(illumination(visibleSun())*vec3(.94,.97,1.),density*opacity*(1.-smoothstep(.72,1.,abs(plume.x))));
}`

export const exhaustVert =
  common +
  `
uniform mat4 model;
out vec3 local;
flat out vec3 camera;
flat out float side;
void main(){
  side=gl_InstanceID%2==0?1.:-1.;
  bool fast=jet>1.1;
  // Outward-wound box bounding the exhaust volume.
  const int strip[14]=int[14](1,0,3,2,6,0,4,1,5,3,7,6,5,4);
  int id=strip[gl_VertexID];
  local=vec3(float(id&1)*2.-1.,float(id&2)-1.,float(id>>2));
  vec3 start=fast?vec3(4.27*side,.326,11.52):vec3(.933*side,.061,7.36);
  float len=.55+2.6*power+(fast?7.4:4.7)*smoothstep(.53,1.04,power);
  vec3 size=vec3(fast?vec2(1.05):vec2(.88,.52),len);
  if(jet==3.){
    start=vec3(4.*side,.65,3.43);
    size=vec3(1.82,1.12,3.+8.*power);
  }
  camera=(transpose(mat3(model))*(eye-model[3].xyz)-start)/size;
  gl_Position=vp*model*vec4(start+local*size,1.);
}`
export const exhaustFrag =
  common +
  `
in vec3 local;
flat in vec3 camera;
flat in float side;
uniform sampler2D behind;
uniform vec2 viewport;
out vec4 color;
void main(){
  if(!gl_FrontFacing)discard;
  // Integrate emission from the front face to the exit along the view ray.
  // Local coordinates span [-1,1] across the nozzle and [0,1] downstream.
  vec3 ray=normalize(local-camera);
  vec3 wall=mix(vec3(-1.,-1.,0.),vec3(1.),step(vec3(0.),ray));
  vec3 dist=abs(wall-local)/max(abs(ray),vec3(.00001));
  float path=min(dist.x,min(dist.y,dist.z));
  if(jet==3.){
    // Refract the rendered wing and landscape through the hot air. Each
    // pair of streams merges and fades as it moves away from the outlets.
    vec2 shift=vec2(0.);
    for(int i=0;i<8;i++){
      vec3 p=local+ray*path*((float(i)+.5)/8.);
      float t=p.z;
      vec2 d=vec2(abs(p.x)-.36,p.y-.19*t);
      float plume=length(d/vec2(.34+.37*t,.22+.62*t));
      float phase=31.*t-9.*time+4.*side;
      vec2 eddy=sin(p.xy*15.+phase+sin(p.yx*9.-phase*.53));
      shift+=eddy*(1.-smoothstep(.2,1.,plume))*(1.-smoothstep(.1,1.,t))*smoothstep(0.,.065,t);
    }
    vec2 offset=shift*path*power*clamp(viewport.y*.0035,1.3,4.);
    vec2 pixel=clamp(gl_FragCoord.xy+offset,vec2(.5),viewport-.5);
    color=texture(behind,pixel/vec2(textureSize(behind,0)));
    return;
  }
  const int samples=20;
  vec3 stepRay=ray*(path/float(samples));
  vec3 pos=local+.5*stepRay;
  float burn=smoothstep(.53,.98,power);
  float phase=time*11.+2.7*side;
  vec3 flame=jet>1.1?vec3(1.,.51,.151):vec3(1.,.65,.32);
  vec3 light=vec3(0.);
  for(int i=0;i<samples;i++,pos+=stepRay){
    float t=pos.z;
    vec2 p=pos.xy;
    float ripple=sin(t*32.-phase+p.x*4.)*sin(t*17.-phase*.7+p.y*5.);
    float cell=cos(t*mix(7.,jet>1.1?31.:25.,burn)+ripple*.29);
    float radius=.72*(1.-.55*t)+(.038+.14*t)*ripple+.062*cell*burn;
    vec2 d=p*p;
    float r2=mix(sqrt(dot(d,d)),d.x+d.y,jet>1.1?1.:smoothstep(.0,.37,t));
    float core=max(0.,1.-r2/(radius*radius));
    float halo=max(0.,1.-r2);
    float heat=core*(.4+.6*core+burn*.248*cell);
    vec3 rim=vec3(.123,.33,.94)*halo*halo*(1.-core*.87);
    light+=(flame*heat+rim*(.28+.17*burn))*(1.-t)*(1.-t*t);
  }
  float intensity=.065+.69*power+.856*burn;
  // A rear view sees farther into the hot core than a broadside view.
  color=vec4(light*(path/float(samples))*intensity*(1.+.82*abs(ray.z)),1.);
}`
// Low faceted outcrops collect in the same drainage paths as gravel.
export const rockVert =
  common +
  `
out vec3 surface;
out vec3 tint;
out vec3 n;
void main(){
  vec2 id=floor((eye.xz+origin)/5.)+vec2(gl_InstanceID%128-64,gl_InstanceID/128-64);
  vec4 j=scatter(id+314.);
  vec2 p=(id+j.xy)*5.-origin;
  if(distance(p,eye.xz)>312.||abs(eye.y-bedrock(p))>340.){
    gl_Position=vec4(2.,2.,2.,1.);
    return;
  }
  float flow=textureLod(runoff,uv(p),0.).r;
  vec4 climate=textureLod(climateMap,uv(p),0.);
  float chance=rockChance(p,flow,climate.a);
  if(j.z>chance || cleared(p)){
    gl_Position=vec4(2.,2.,2.,1.);
    return;
  }
  float y=height(p);
  vec3 center=vec3(p.x,y,p.y);
  float d=distance(center,eye);
  if(d>=312.||y<waterLevel(p)-.39){
    gl_Position=vec4(2.,2.,2.,1.);
    return;
  }
  // Two irregular six-sided rings and a sloping cap. Sink the base
  // further into steeper slopes so outcrops meet the ground.
  int corner=gl_VertexID%6;
  bool base=gl_VertexID<6;
  float angle=float(corner)*1.047198+6.283*j.y;
  vec2 dir=vec2(cos(angle),sin(angle));
  float scale=rockScale(j,climate.a,d);
  float crag=fract(j.x*31.+float(corner)*.472);
  float cap=.29+.5*j.x;
  vec3 v=vec3(dir.x,0.,dir.y);
  v.xz*=vec2(1.,.51+.46*j.y)*(base?1.06:.48+crag*.33);
  v.y=base?-.48-1.6*climate.a:cap*(.45+.53*crag);
  if(gl_VertexID==12)v=vec3(j.y*.42-.24,cap,.11);
  n=normalize(vec3(v.x,base?-.07:v.y*1.37,v.z));
  vec3 rock=mix(vec3(.32,.33,.32),vec3(.61,.55,.49),fract(4.*j.y));
  rock=mix(rock,vec3(.68,.42,.25),climate.b);
  tint=rock*(base?.3:1.)*(.46+.54*textureLod(field,uv(p),0.).b);
  vec3 pt=center+scale*v;
  surface=vec3(pt.x+origin.x,pt.y,pt.z+origin.y);
  gl_Position=vp*vec4(curved(pt),1.);
}`
export const rockFrag =
  common +
  `
in vec3 surface;
in vec3 tint;
in vec3 n;
out vec4 color;
void main(){
  vec2 q=surface.xz+surface.y*vec2(.37,.84);
  vec3 stone=texture(stoneMap,q*.184).rgb-.5;
  float grainy=texture(stoneMap,q*1.39).a-.5;
  vec3 normal=normalize(n+vec3(stone.x,grainy,stone.y)*.52);
  vec3 c=tint*(1.+stone.b*.87+grainy*.35);
  color=vec4(illumination(sun.y)*c*(vec3(.39,.5,.68)+sunlight(sun.y)*max(0.,dot(normal,sun))),1.);
}`

// Indexed rings share terrain samples across walls, terraces and roofs.
export const houseModel = `
layout(location=0) in vec4 lot;
layout(location=1) in vec4 building;
layout(location=2) in vec4 roof;
out vec3 model;
out vec3 where;
flat out vec4 dimensions;
flat out vec4 lighting;
flat out vec2 climateTint;
flat out vec4 upper;
void main(){
  vec2 root=lot.xy-origin;
  float d=distance(root,eye.xz);
  float style=building.w;
  if(d>=(style==24.?640.:style>=13.?1350.:9900.)){gl_Position=vec4(2.,2.,2.,1.);return;}
  // Street furniture, like houses, is placed relative to the terrain.
  // Use that same reference for culling so a high town keeps its details.
  bool grounded=style<5.||style>=13.;
  float y=grounded?bedrock(root):style>=9.?building.z:0.;
  vec4 clip=vp*vec4(curved(vec3(root.x,y,root.y)),1.);
  if(abs(clip.x)>clip.w+230. || abs(clip.y)>clip.w+230.){
    gl_Position=vec4(2.,2.,2.,1.);return;
  }
  int id=gl_VertexID, k=id%6;
  vec2 corner=k<3?vec2(k-1,-1):vec2(4-k,1);
  if(style==4.75 && abs(corner.x)>.5)corner.y*=.54;
  if(style>=18.&&style<20.)corner*=inversesqrt(1.+.45*min(abs(corner.x),abs(corner.y)));
  vec2 offset=corner*lot.zw;
  float top=building.z;
  float h=id<6?-9.:style<4.24?roof.w:top;
  if(style>4. && style<4.04)h=id<6?8.5:top;
  if(id>=12){
    vec2 side=vec2(id%4==0||id%4==3?-1:1,id%4<2?-1:1);
    offset=style>=9.&&style<13.?side*lot.zw:side*roof.xy+vec2(roof.z,0.);
    if(style<1.68)h=top+(style<1.?.46:.33)*(roof.x>0.?lot.w:lot.z);
    else if(id>=16 || (style>=4. && style<4.24))h=top;
  }
  float shrink=1.-smoothstep(8100.,9900.,d);
  if(style<9.){
    if(id>=6 && (style<2. || style>=3.))h*=shrink;
    else if(style>=8.)h=30.*shrink;
  }else{
    bool beam=style>11.&&style<12.;
    // Close the underside of elevated decks with the first ring.
    if(style<13. && id<6)offset=vec2(0.);
    float depth=style==12.5?100.:style>12.5?(style-12.5)*1024.:beam?.85:1.4;
    h=style<13.&&id<12?top-depth:top;
    if(style<11.||beam)h+=offset.x*tan((fract(style)-.5)*3.14159265);
    if(style>=13. && id<6){
      bool canopy=style>=17.&&style<18.||style>=19.&&style<20.;
      h=canopy?top-.42:style==21.?top-3.:-2.;
    }
  }
  mat2 axis=mat2(building.xy,-building.y,building.x);
  vec2 p=root+axis*offset;
  float base=grounded?height(style>=13.&&style<14.?p:root):0.;
  where=vec3(p.x,base+h,p.y);
  model=vec3(offset.x,h,offset.y);
  dimensions=vec4(lot.zw,top,style);
  upper=style<4.24?roof:vec4(0.,0.,0.,top);
  float density=style<5. && sun.y<.07?textureLod(runoff,uv(root),0.).b:0.;
  lighting=vec4(sun.xz*axis,.6+.4*textureLod(field,uv(root),0.).b,density*shrink);
  vec2 site=textureLod(climateMap,uv(root),0.).rg;
  climateTint=1.-smoothstep(vec2(.12,.22),vec2(.45,.48),site.yx);
  gl_Position=vp*vec4(curved(where),1.);
}`

export const houseVert = common + houseModel
const windows = `
// Filter lit suites in building space, so grazing facades keep their rows
// even when the individual panes are narrower than a pixel.
float suites(vec2 p,float seed){
  vec2 i=floor(p),f=smoothstep(.15,.85,fract(p));
  vec4 a=fract((i.x+vec4(0,1,0,1))*.1031);
  vec4 b=fract((i.y+vec4(0,0,1,1))*.103);
  float c=fract(seed*.0973);
  vec4 h=a*(b+33.33)+b*(c+33.33)+c*(a+33.33);
  vec4 rooms=fract((a+b+2.*h)*(c+h));
  return mix(mix(rooms.x,rooms.y,f.x),mix(rooms.z,rooms.w,f.x),f.y);
}
vec4 towerFacade(vec3 model,vec3 n,float style,float pixel,float border){
  float t=fract(style), tone=fract(t*13.);
  float seed=t*107.+dot(round(n.xz),vec2(.23,.46));
  vec2 p=vec2(abs(n.x)>.7?model.z:model.x,model.y);
  float broad=suites(p/vec2(17.,8.),seed);
  float rooms=suites(p/vec2(5.,3.7),seed+1.);
  float rows=abs(fract(p.y/3.7)-.5);
  float band=1.-.7*smoothstep(.22,.5,rows)*(1.-smoothstep(1.3,3.7,pixel));
  float occupied=mix(rooms,broad,smoothstep(2.4,8.,pixel));
  // Corner piers and unlit service floors separate overlapping silhouettes.
  float frame=smoothstep(0.,2.8,border);
  float service=abs(fract(p.y/25.9+t)-.5);
  band*=mix(.32,1.,smoothstep(.015,.13,service));
  float lit=smoothstep(.41,.86,occupied)*band*frame;
  vec3 glass=mix(vec3(.12,.22,.29),vec3(.54,.62,.65),tone);
  glass*=(.79+.52*occupied)*(.7+.3*band)*(.68+.32*frame);
  return vec4(glass,(.016+.39*lit)*smoothstep(0.,5.,p.y));
}
vec3 windowLight(float style,vec3 p){
  float tone=style>=2. && style<3.?fract(fract(style)*13.):.12;
  vec3 glow=mix(vec3(1.,.59,.23),vec3(.76,.87,1.),tone);
  float range=length(p-eye);
  return glow*night(p)*(1.+.66*smoothstep(750.,3200.,range))*exp(-range*.000085);
}
`
export const houseFrag = common + windows + `
in vec3 model;
in vec3 where;
flat in vec4 dimensions;
flat in vec4 lighting;
flat in vec2 climateTint;
flat in vec4 upper;
out vec4 color;
void main(){
  float style=dimensions.w, t=fract(style), tone=fract(t*13.);
  float cold=climateTint.y, dry=climateTint.x*(1.-cold);
  float range=distance(where,eye);
  vec3 dx=dFdx(model),dy=dFdy(model);
  vec3 n=normalize(cross(dx,dy));
  if(!gl_FrontFacing)n=-n;
  float light=(.5+.68*max(0.,dot(n.xz,lighting.xy)+n.y*sun.y)*smoothstep(-.01,.1,sun.y))*lighting.z;
  bool side=abs(n.x)>.7, roof=n.y>.2;
  vec3 local=roof?vec3(model.xz,1.):vec3(side?model.z:model.x,model.y,0.);
  if(style>=9. && roof)local.xy=vec2(model.z,dimensions.y);
  if(style>=13.)local.xy=model.xz/dimensions.xy;
  // Fade fine trim first, then blend subpixel windows into the wall.
  float pixel=max(length(dx),length(dy));
  float fine=1.-smoothstep(.06,.3,pixel);
  float detail=1.-smoothstep(.65,2.4,pixel);
  float lamp=0.;
  vec3 c;
  if(style<4. || style>=4.9 && style<5.){
    bool tower=style>=2. && style<3., mill=style>=3. && style<4., clinic=style>=4.9;
    bool crown=model.y>upper.w+.01 && style>=1.68;
    vec2 size=crown?upper.xy:dimensions.xy;
    float height=crown?dimensions.z:upper.w;
    float base=crown?upper.w:0.;
    float level=model.y-base;
    vec3 paint=mix(vec3(.94,.857,.69),vec3(.69,.32,.21),tone);
    if(tower)paint=mix(vec3(.26,.39,.45),vec3(.88,.85,.77),tone);
    if(style<2. && tone<.24)paint=vec3(.74,.796,.77);
    if(style<2.){
      paint=mix(paint,mix(vec3(.99,.913,.764),vec3(.758,.498,.302),tone),dry);
      paint=mix(paint,mix(vec3(.74,.76,.74),vec3(.42,.215,.154),tone),cold);
    }
    if(mill)paint=t<.28?vec3(.55,.243,.152):t<.62?vec3(.216,.344,.403):vec3(.479,.473,.411);
    if(clinic)paint=vec3(.855,.86,.81);
    if(roof){
      vec2 edge=size-abs(local.xy-vec2(crown?upper.z:0.,0.));
      float rim=min(edge.x,edge.y);
      if(style<1.68){
        vec2 tile=upper.x>0.?local.yx:local.xy;
        c=tone<.32?vec3(.22,.27,.31):mix(vec3(.48,.16,.085),vec3(.85,.38,.18),fract(t*7.));
        c=mix(c,mix(vec3(.89,.755,.541),vec3(.625,.304,.172),tone),dry);
        c=mix(c,mix(vec3(.215,.251,.285),vec3(.426,.465,.482),tone),cold);
        c*=1.+fine*(.055*sin(tile.y*22.)-.14*step(.85,fract(abs(tile.x)*2.5)));
        if(rim<.19)c*=1.-.5*detail;
        if(abs(tile.x)<.17 && abs(tile.y)<max(upper.x,upper.y))c*=1.+.27*detail;
      }else{
        c=mix(paint,vec3(.57,.56,.52),.68);
        if(!crown && !clinic){
          vec2 gap=abs(local.xy-vec2(upper.z,0.))-upper.xy;
          c*=.64+.36*smoothstep(0.,1.7,max(gap.x,gap.y));
        }
        if(mill && crown && rim>.6){
          float skylight=mix(.88,step(fract((local.x+local.y)*.4),.88),detail);
          c=mix(c,vec3(.22,.36,.42),skylight);
          lamp=.29*skylight;
        }
        if(!mill && !clinic && crown && rim>1.){
          vec2 unit=abs(local.xy-vec2(upper.z,0.));
          if(unit.x<2.3 && unit.y<1.6){
            c*=1.-.36*detail;
            if(length(unit-vec2(1.15,0.))<.89)c*=1.-.54*detail+.19*fine*sin(unit.x*24.);
          }
        }
        if(rim<.42)c=mix(c,paint*1.22,detail);
        if(clinic && style>4.95 && abs(local.x)<6. && abs(local.y)<7. && (abs(local.x)>3. || abs(local.y)<1.5))c=vec3(.12,.35,.72);
      }
    }else{
      float floors=max(1.,round((height-base)/(tower?3.7:3.25)));
      float band=(height-base)/floors;
      float w=side?size.y:size.x, x=local.x-(crown&&!side?upper.z:0.);
      float bays=tower?round(2.*w/2.5):2.*floor(w/3.25)+1.;
      vec2 grid=vec2((x/w+1.)*.5*bays,level/band);
      vec2 pane=abs(fract(grid)-.5);
      float top=height-model.y;
      float border=w-abs(x);
      vec3 glass=mix(vec3(.085,.15,.19),vec3(.31,.47,.56),tone);
      vec2 opening=tower?vec2(.45,.37):vec2(.265,.27);
      if(tower && tone<.42)opening=vec2(.47,.46);
      if(tower && tone>.72)opening=vec2(.32,.435);
      if(clinic)opening=vec2(.46,.22);
      vec2 aa=clamp(pixel*.4*vec2(.5*bays/w,1./band),.004,.16);
      vec2 paneMask=1.-smoothstep(opening-aa,opening+aa,pane);
      float mask=paneMask.x*paneMask.y;
      if(mill){
        paint=mix(paint,vec3(.84,.8,.71),step(5.,level)*.68);
        mask=step(pane.x,.43)*step(.55,top)*step(top,2.15);
        if(!crown && level<4.6 && abs(fract(x/5.)-.5)>.15)paint=vec3(.23,.24,.25)*(1.+fine*.13*sin(level*23.));
      }
      // Hash whole rooms, including the face, so lights stay put in flight.
      vec3 key=fract(vec3(floor(grid),t*107.+dot(round(n.xz),vec2(.23,.46)))*vec3(.1031,.103,.0973));
      key+=dot(key,key.yzx+33.33);
      float room=fract((key.x+key.y)*key.z);
      float seed=fract(key.x*key.y);
      glass*=.92+.54*(room-.5)*detail+.32*model.y/dimensions.z;
      if(top>=0. && (style<2. || clinic)){
        vec3 trim=vec3(.93,.88,.76);
        if(pane.x<opening.x+.037 && pane.y<opening.y+.038)paint=mix(paint,trim,fine);
        if(style<2.){
          float mullion=step(min(pane.x,pane.y),.021)*fine;
          glass=mix(glass,trim,.76*mullion);
          mask*=1.-.75*mullion;
          if(tone>.53 && pane.x>.31 && pane.x<.42 && pane.y<.3)paint=mix(paint,vec3(.14,.25,.23),fine);
        }
      }
      float coverage=mill?.12:4.*opening.x*opening.y;
      c=mix(paint,glass,mix(coverage,mask,detail));
      lamp=mix(coverage*.28,mask*step(.57,room)*(.46+.52*seed),detail);
      if(tower){
        vec4 facade=towerFacade(model,n,style,length(vec2(dx.y,dy.y)),border);
        c=mix(facade.rgb,c,detail);
        lamp=mix(facade.a,lamp,detail);
        if(tone>.42 && border<.65){
          c=mix(c,paint,detail);
          lamp*=1.-detail;
        }
        if(tone<.42 && mod(floor(grid.y),7.)==0.){
          c*=1.-.35*detail;
          lamp*=1.-.9*detail;
        }
      }else if(!mill){
        if(pane.y>.46)c*=1.-.17*detail;
        if(!side && !crown && abs(x)<1.14 && level<min(2.6,.94*band)){
          c=abs(x)>.85 || level>2.32?vec3(.84,.765,.635):vec3(.24,.155,.105);
          if(level>1.4 && level<2.1 && abs(x)<.61){
            c=glass;
            lamp=.52;
          }else lamp=0.;
        }
      }
      if(top<0.){
        c=paint;
        lamp=0.;
        if(length(vec2(x,top+1.1))<.44)c=vec3(.14,.2,.24);
      }else if(top<.38){
        c=mix(c,paint*.58,detail);
        if(tower && top<.22 && crown)lamp=mix(lamp,.65,detail);
      }
      if(level<0.){c=paint;lamp=0.;}
      c*=.72+.28*smoothstep(.0,2.,level);
    }
  }else if(style<4.24){
    float x=local.x, y=model.y, top=upper.w-y;
    float w=side?dimensions.y:dimensions.x;
    bool turret=style>4.08;
    bool gate=style>4.04 && !turret;
    // Stagger the stone courses and pick out the dressed corners and coping.
    vec2 stone=local.xy*vec2(.93,1.9);
    stone.x+=.5*mod(floor(stone.y),2.);
    vec2 seam=fract(stone);
    c=vec3(.73,.65,.52)*(.94+fine*(.18*suites(floor(stone),0.)-.19*step(min(seam.x,seam.y),.08)));
    if(roof){
      if(turret){
        c=style<4.13?vec3(.25,.32,.39):vec3(.59,.215,.105);
        c*=.93+fine*(.17*fract(y*2.7)-.14*step(.91,fract((local.x+local.y)*3.)));
      }
    }else{
      c*=.69+.31*smoothstep(-1.,4.,y);
      if(w-abs(x)<.9-.3*mod(floor(stone.y),2.))c*=1.+.18*detail;
      if(top<.56)c*=1.17;
      else if(top<1.)c*=.59;
      if(turret || gate){
        float row=floor((top-1.)/5.);
        float bay=2.*w/round(w*.5);
        float u=abs(fract((x+w)/bay)-.5)*bay;
        float v=mod(top-1.,5.)-1.6;
        float arch=length(vec2(u,min(v,0.)));
        bool entrance=side && (gate || w>10.);
        if(y>3. && top>1. && v<1.6 && arch<.85 && !(entrance && y<9. && abs(x)<5.)){
          c*=1.23;
          if(arch<.57 && v<1.35){
            c=vec3(.086,.098,.096);
            lamp=step(.24,fract(row*.38+floor((x+w)/bay)*.62+style*17.))*(1.-fine*step(u,.07));
          }
        }
        float door=length(vec2(x,max(0.,y-4.)));
        if(entrance && door<4.6){
          c*=1.24;
          if(door<3.65){
            c=vec3(.28,.155,.083)*(.78+.36*fract(x*2.));
            if(abs(x)<.11 || abs(y-2.2)<.18 || abs(y-4.9)<.18)c*=.32;
          }
        }
      }else if(style==4. && abs(y-6.)<1. && abs(fract(x/5.)-.5)<.055)c*=.22;
    }
  }else c=mix(vec3(.52,.384,.264),vec3(.777,.657,.511),local.z);
  if(style>4.3 && style<4.7){
    vec3 paint=t<.4?vec3(.83,.34,.19):t<.5?vec3(.18,.58,.55):t<.6?vec3(.97,.68,.26):vec3(.67,.29,.21);
    if(local.z>.5)c=local.y< -5.?mix(paint,vec3(.96,.87,.71),step(.5,fract(local.x*.4))):paint;
    else if(local.y>0.){
      float glass=mix(.68,step(.12,fract(local.x*.33))*step(.15,fract(local.y/3.)),detail);
      c=mix(vec3(.94,.83,.67),vec3(.14,.26,.29),glass);
      if(local.y>2.6 && local.y<3.4){
        c=mix(paint,vec3(.96,.87,.71),step(.5,fract(local.x*.4))*detail);
        glass=0.;
      }
      lamp=glass*(local.y<3.?1.:.28)*(1.-smoothstep(800.,3300.,range));
    }
  }
  if(style>4.8&&style<4.9){
    c=roof?vec3(.32,.363,.245):vec3(.565,.543,.431);
    if(!roof&&model.y>dimensions.z-2.6&&model.y<dimensions.z-.6)c=vec3(.13,.21,.23);
    if(!roof&&side&&style<4.82&&abs(model.z)<10.)c=vec3(.25,.275,.25);
  }
  if(style>=5.)c=vec3(.47,.481,.467);
  if(style==5. && roof){
    c*=1.-.12*step(dimensions.y-.12,abs(model.z));
    float edge=dimensions.x>12.?dimensions.x-model.x:dimensions.y-abs(model.z);
    if(abs(edge-1.5)<.44)c=vec3(.94,.74,.28);
  }
  if(style>=6. || style>4.24 && style<4.3){
    float tone=style<5.?(t-.25)*25.:t;
    c=tone<.2?vec3(.713,.218,.094):tone<.46?vec3(.195,.347,.44):tone<.7?vec3(.828,.62,.208):vec3(.31,.49,.43);
    if(local.z<.5)c*=.72+.28*step(.08,fract(local.y/3.));
  }
  if(style==4.75)c=local.z>.5 && length(local.xy)<3. || local.z<.5 && fract(local.y/9.)<.18?
    vec3(.693,.216,.127):vec3(.859,.862,.81);
  if(style>=7.)c=vec3(.991,.577,.071);
  if(style>=9.){
    c=vec3(.57,.54,.49);
    if(local.z>.5 && abs(local.x)<local.y-.58){
      c=style>=10.?vec3(.42,.36,.3):vec3(.24,.25,.255);
      if(abs(abs(local.x)-(style>=10.?.88:0.))<.15)c+=.35;
    }
  }
  if(style>=11.){
    c=vec3(.47,.44,.38);
    if(local.z>.5){
      c=vec3(.55,.38,.23);
      if(abs(local.x)>local.y-.75)c*=.65;
    }
  }
  if(style>11.&&style<12.)c=vec3(.748,.196,.096);
  if(style>12.5&&style<13.)c=dimensions.x<.3?vec3(.23,.25,.26):vec3(.71,.225,.12);
  if(style==12.5)c=vec3(.532,.511,.465);
  if(style>=13.){
    vec3 border=mix(vec3(.175,.312,.082),vec3(.692,.53,.356),dry);
    border=mix(border,vec3(.39,.354,.301),cold);
    c=style<14.?border:style<15.?mix(vec3(.48,.31,.16),vec3(.22,.257,.244),local.z):vec3(.58,.349,.17);
    if(style>=16.)c=local.z>.5&&max(abs(local.x),abs(local.y))<.84?border*1.2:vec3(.65,.571,.47);
    if(style>=17.){
      c=t<.2?vec3(.9,.298,.165):t<.45?vec3(.16,.555,.542):t<.7?vec3(.976,.633,.185):vec3(.416,.606,.74);
      c=mix(c,vec3(.98,.926,.796),.86*step(.5,fract(local.x*3.)));
    }
    if(style>=18.&&style<19.)c=length(local.xy)<.77?vec3(.178,.549,.625):vec3(.82,.764,.65);
    if(style>=20.)c=style>=21.?vec3(.42,.295,.235):vec3(.51,.349,.23);
    if(style==24.)c=vec3(.21,.23,.26);
    else if(style>=22.){
      c=t<.21?vec3(.67,.221,.109):t<.48?vec3(.19,.328,.443):vec3(.86,.85,.77);
      if(style>=23.&&local.z<.5)c=vec3(.142,.193,.209);
    }
  }
  vec3 shaded=fog(c*light,where)+lamp*windowLight(style,where);
  if(lighting.w>0.){
    float spill=lighting.w*night(where)*(.42-.24*smoothstep(8.,75.,model.y));
    shaded+=cityLight(c*light,spill,range);
  }
  color=vec4(shaded,1.);
}`

// Share the terrain's cache transitions and spherical projection. In particular
// never wrap the local height texture onto a town beyond the loaded pages.
const settlement = common + terrainSurface + `
vec2 groundAt(vec2 p){
  vec3 unused;
  return surface(p,unused);
}
`

export const blockVert = settlement + `
layout(location=0) in vec4 lot;
layout(location=1) in vec4 building;
out vec3 pos;
out vec3 model;
flat out vec4 material;
void main(){
  vec2 root=lot.xy-origin;
  float d=distance(root,eye.xz);
  float style=building.w;
  bool road=style<0.;
  bool tower=style>=2. && style<3.;
  if(d<(tower?9900.:7800.) || d>=28000. || (road && d>16500.)){
    gl_Position=vec4(2.,2.,2.,1.);return;
  }
  vec2 corner=vec2(gl_VertexID%2,gl_VertexID/2%2)*2.-1.;
  float fade=(tower?1.:smoothstep(7800.,9750.,d))*(1.-smoothstep(19000.,28000.,d));
  vec2 axis=building.xy;
  vec2 offset=mat2(axis,-axis.y,axis.x)*(corner*lot.zw);
  vec2 p=root+offset;
  vec2 ground=style>=5.?vec2(0.):groundAt(road?root+corner.x*axis*lot.z:root);
  // A coarse shoreline can cut through a dry block. Keep decks over water.
  if(!road && ground.y>0.){gl_Position=vec4(2.,2.,2.,1.);return;}
  float h=gl_VertexID<4?-18.:building.z*fade;
  if(road){
    fade*=1.-smoothstep(11500.,16500.,d);
    h=gl_VertexID<4?-3.:2.;
  }
  if(style< -2.) {
    ground.x=building.z+(style+3.)*corner.x*lot.z;
    h=gl_VertexID<4?-1.4:0.;
  }
  if(style>=8. && gl_VertexID<4)h=30.*fade;
  pos=vec3(p.x,ground.x+h,p.y);
  model=vec3(corner.x*lot.z,h,corner.y*lot.w);
  material=vec4(style,fade,lot.zw);
  gl_Position=vp*vec4(curved(pos),1.);
}`

export const blockFrag = common + windows + `
in vec3 pos;
in vec3 model;
flat in vec4 material;
out vec4 color;
void main(){
  vec3 n=normalize(cross(dFdx(pos),dFdy(pos)));
  float style=material.x;
  vec3 c=style<0.?vec3(.31,.30,.28):style<1.?vec3(.61,.39,.29):
    style<2.?vec3(.78,.68,.54):style<3.?vec3(.47,.59,.65):vec3(.63,.60,.55);
  vec3 dx=dFdx(model),dy=dFdy(model);
  float lit=style>=0. && style<4.?.08:0.;
  if(style>=2. && style<3. && abs(n.y)<.5){
    vec3 face=normalize(cross(dx,dy));
    vec2 gap=material.zw-abs(model.xz);
    vec4 facade=towerFacade(model,face,style,length(vec2(dx.y,dy.y)),max(gap.x,gap.y));
    c=facade.rgb;
    lit=facade.a;
  }else c*=.85+.27*fract(style*13.);
  c*=.47+.19*abs(n.y)+.65*sunlight(sun.y)*max(0.,dot(n,sun));
  c=fog(c,pos)+lit*(1.-abs(n.y))*windowLight(style,pos);
  color=vec4(c,material.y);
}`

export const lampVert = settlement + `
// Height above the local surface, followed by road, street, avenue,
// truck headlight, locomotive, wagon marker or rear lamp.
layout(location=0) in vec4 lamp;
uniform vec2 viewport;
out vec3 glow;
void main(){
  vec2 p=lamp.xy-origin;
  float d=distance(p,eye.xz),kind=lamp.w;
  if(d>=28000.){gl_Position=vec4(2.,2.,2.,1.);return;}
  vec3 pos=vec3(p.x,lamp.z<0.?-lamp.z:groundAt(p).x+lamp.z,p.y);
  vec3 q=curved(pos);
  float r=distance(q,eye);
  float power=night(pos)*(1.-smoothstep(20500.,28000.,d));
  vec3 tint=kind==2.?vec3(1.,.8,.53):vec3(1.,.55,.18);
  float size=6.;
  if(kind<3.){
    power*=(kind==0.?1.36:kind==1.?.67:1.16)/(1.+r*.00016);
  }else{
    bool truck=kind==3.||kind==7.;
    float reach=truck?11000.:20000.;
    power*=(1.-smoothstep(.72*reach,reach,d))/(1.+r*.000086);
    tint=kind>=6.?vec3(1.,.065,.01):vec3(1.,.94,.76);
    size=kind==4.?12.:kind==5.?5.5:7.;
    power*=kind==4.?3.6:kind==5.?1.12:2.;
  }
  // Keep the integrated glow stable as the scenery buffer scales.
  float scale=clamp(viewport.y/900.,.45,2.);
  glow=tint*power*min(1.,scale);
  gl_PointSize=(size+min(11.,550./max(1.,r)))*max(scale,sqrt(scale));
  gl_Position=vp*vec4(q,1.);
}`
export const lampFrag = `#version 300 es
precision highp float;
in vec3 glow;
out vec4 color;
void main(){
  vec2 p=gl_PointCoord*2.-1.;
  float r=dot(p,p);
  color=vec4(glow*(exp(-r*11.)+.23*exp(-r*3.6)),0.);
}`
