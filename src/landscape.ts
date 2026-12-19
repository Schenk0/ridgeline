import { buildingBatch } from './buildings.ts'
import { iceEdge, iceRelief } from './ice.ts'
import { latitudeGLSL } from './climate.ts'
import { regionalSpan, surfaceMap } from './surfaceMap.ts'
import { groundPlacement, groundCover } from './groundCover.ts'
import { rock, type Planet, type Vector } from './geology.ts'
import type { View } from './globe.ts'
import { atmosphere, celestial, lighting } from './sky.ts'
import { perspective } from './planetCamera.ts'
import { radius } from './sphere.ts'
import { riverMap } from './riverSurface.ts'
import { random, smooth } from './noise.ts'

const R = radius * 1000

// Mirror cubemap.bed in flight. On an edge fold the off-face sample
// onto the adjacent face, keeping it at the center of the next texel.
export const regionalGLSL = `
uniform samplerCube inlets;
bool flooded(vec4 cell){return cell.x<=0. || cell.y>0.;}
vec3 foldEdge(vec3 q,vec3 normal,float edge){
  vec3 onFace=clamp(q,-edge,edge);
  vec3 over=q-onFace;
  // A missing fourth corner samples the mean of the three faces.
  return dot(over,over)>.25?onFace:onFace-normal*length(over);
}
vec4 interpolate(samplerCube data,vec3 p,bool bed){
  float edge=float(textureSize(data,0).x)*.5;
  vec3 a=abs(p);
  float major=max(a.x,max(a.y,a.z));
  vec3 du=a.x==major?vec3(0,0,1):vec3(1,0,0);
  vec3 dv=a.y==major&&a.x!=major?vec3(0,0,1):vec3(0,1,0);
  vec3 normal=sign(p)*(1.-du-dv);
  vec3 q=p*(edge/major);
  vec2 uv=vec2(dot(q,du),dot(q,dv));
  vec2 start=floor(uv-.5)+.5;
  vec2 f=uv-start;
  vec3 base=normal*edge+du*start.x+dv*start.y;
  vec4 A=textureLod(data,foldEdge(base,normal,edge),0.);
  vec4 B=textureLod(data,foldEdge(base+du,normal,edge),0.);
  vec4 C=textureLod(data,foldEdge(base+dv,normal,edge),0.);
  vec4 D=textureLod(data,foldEdge(base+du+dv,normal,edge),0.);
  vec4 value=mix(mix(A,B,f.x),mix(C,D,f.x),f.y);
  if(!bed || min(abs(start.x+.5),abs(start.y+.5))==edge)return value;
  bool along=flooded(A);
  if(along!=flooded(D) || along==flooded(B) || along==flooded(C))return value;
  float w=f.x*f.y;
  vec2 banks=along?f-w:vec2(1.-f.x-f.y+w,w);
  // Use the same weights for the bed and signed lake depth. Their
  // sum stays at the spill level even across a diagonal passage.
  vec2 channel=along?mix(A.xy,D.xy,(f.x+f.y)*.5):mix(B.xy,C.xy,(1.-f.x+f.y)*.5);
  float across=(banks.x-banks.y)/max(1e-8,banks.x+banks.y);
  value.xy=mix(channel,value.xy,smoothstep(0.,1.,abs(across)));
  return value;
}
vec4 terrainAt(vec3 p,bool fine){
  bool inlet=textureLod(inlets,p,0.).x>0.;
  if(fine || inlet)return interpolate(relief,p,inlet);
  return textureLod(relief,p,0.);
}
`

// The map and the oblique view share one height field. Only its sampling
// density varies with zoom. The grid and the orbit use metres.
const common = `
precision highp float;
precision highp int;
precision highp samplerCube;
precision highp sampler3D;
precision highp sampler2D;
${latitudeGLSL}
uniform mat3 frame;
uniform vec3 sun;
uniform bool cycle;
${lighting}
uniform vec2 viewport;
uniform float span, tilt, bearing, inner, oblique;
uniform int side;
const float R=${R}.;
uniform sampler3D grain;
uniform samplerCube relief, geology, processes, beds, ids;
uniform sampler2D groundMap, materialMap, streetMap;
uniform vec4 chart;
uniform float sheet;
mat2 axes(){return mat2(chart.z,chart.w,chart.w,-chart.z);}
vec4 streetAt(vec2 xy){
  if(sheet==0.)return vec4(0.);
  vec2 q=(axes()*xy+chart.xy)/sheet;
  float edge=max(abs(q.x),abs(q.y));
  if(edge>=.5)return vec4(0.);
  vec4 ink=textureLod(streetMap,q+.5,0.);
  ink.a*=1.-smoothstep(.45,.5,edge);
  return ink;
}
vec3 direction(vec2 xy){
  vec2 u=xy/R;
  return frame*vec3(u,sqrt(max(0.,1.-dot(u,u))));
}
// A single continuous mesh. Spread the perimeter progressively toward
// the horizon in perspective, keeping the center at full resolution.
float halfWidth(){return span*mix(.505,1.35,oblique);}
vec2 offset(vec2 node){
  vec2 q=node/float(side-1)*2.-1.;
  if(tilt==0.)return q*halfWidth();
  vec2 t=max(vec2(0.),(abs(q)-inner)/(1.-inner));
  return q*halfWidth()+oblique*sign(q)*(exp2(t*log2(1.+60000./span))-1.)*span*t;
}
float unpackHeight(vec3 rgb){
  return dot(rgb,255.*vec3(256.,1.,1./256.))-32768.;
}
vec4 field(vec3 q){
  vec3 t=fract(q);
  return textureLod(grain,(floor(q)+t*t*(3.-2.*t)+.5)/64.,0.)*2.-1.;
}
// Share the treeline, openings and forest margins between individual
// crowns and the ground colour that represents the stand from a distance.
float woodland(float wet,float cold,vec4 stand){
  return smoothstep(.34,.64,wet+.11*stand.x+.07*stand.y)
    *smoothstep(-.87,-.57,stand.z)*(1.-smoothstep(1940.,2820.,cold));
}
// Rotate and stretch successive octaves to avoid recurring axes.
const mat3 twist=mat3(.00,.80,.60, -.80,.36,-.48, -.60,-.48,.64);
`

const triangle = `#version 300 es
void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}`

const buildGround = `#version 300 es
${common}
${iceRelief}
uniform sampler2D rivers;
uniform samplerCube origins;
uniform float riverSpan;
layout(location=0) out vec4 surface;
layout(location=1) out vec4 material;
// Fixed-function texture filtering can quantize weights and intermediate
// results. Multiplying even a tiny step by a kilometre of relief gives
// false cliffs. Interpolate heights in highp before taking differences.
// Even at the horizon, one axis of the stretched grid may stay fine.
float minSpacing(){
  return 2.*halfWidth()/float(side-1);
}
vec4 landform(vec3 q){
  if(minSpacing()>24.)return field(q);
  ivec3 cell=ivec3(floor(q));
  vec3 t=fract(q),w=t*t*(3.-2.*t);
  vec4 value=vec4(0.);
  for(int i=0;i<8;i++){
    ivec3 dx=(ivec3(i)>>ivec3(0,1,2))&1;
    vec3 k=mix(1.-w,w,vec3(dx));
    value+=k.x*k.y*k.z*texelFetch(grain,(cell+dx)&63,0);
  }
  return value*2.-1.;
}
// Same asymmetric crest and basin masks as planetSample.
float duneRidge(float phase){
  float t=fract(phase);
  float s=t<.24?1.-t/.24:(t-.24)/.76;
  return s*s*(2.-s);
}
${regionalGLSL}
vec4 terrainAt(vec3 p){return terrainAt(p,minSpacing()<=8.);}
vec4 regional(samplerCube data,vec3 p){
  return minSpacing()>8.?textureLod(data,p,0.):interpolate(data,p,false);
}
// Short wavelets aligned across the gradient. Interpolating phases from
// all eight lattice corners lets a gully bend without sliding over the
// ground. The gradient from each band steers the smaller tributaries.
vec2 flutes(vec3 q,vec3 across){
  ivec3 cell=ivec3(floor(q));
  vec3 f=fract(q),w=f*f*(3.-2.*f);
  vec2 result=vec2(0.);
  for(int i=0;i<8;i++){
    ivec3 dx=(ivec3(i)>>ivec3(0,1,2))&1;
    vec3 k=mix(1.-w,w,vec3(dx));
    float phase=texelFetch(grain,(cell+dx)&63,0).x*6.2831853;
    float a=dot(across,f-vec3(dx))*8.+phase;
    result+=k.x*k.y*k.z*vec2(sin(a),cos(a));
  }
  return result;
}
float incision(vec3 p,vec3 pt,float stepSize,float strength){
  vec3 east=normalize(cross(abs(p.y)<.98?vec3(0,1,0):vec3(1,0,0),p));
  vec3 north=cross(p,east);
  vec3 dx=east*(460./R),dy=north*(460./R);
  vec3 rise=east*(terrainAt(p+dx).x-terrainAt(p-dx).x)
           +north*(terrainAt(p+dy).x-terrainAt(p-dy).x);
  vec3 grad=twist*(rise/920.),up=twist*p;
  float amplitude=.63*strength*smoothstep(.02,.38,length(grad));
  float width=1320.,cut=0.;
  for(int i=0;i<6;i++){
    if(width<stepSize*2.)break;
    vec3 axis=cross(up,grad);
    axis*=inversesqrt(dot(axis,axis)+.001);
    vec2 wave=flutes(pt/width,axis);
    float gain=amplitude*smoothstep(2.,6.,width/stepSize);
    cut+=gain*wave.x*width/8.;
    grad+=axis*gain*wave.y;
    amplitude*=.84;
    width*=.46;
  }
  return cut;
}
vec3 packHeight(float h){
  float n=floor((h+32768.)*256.);
  return vec3(floor(n/65536.),mod(floor(n/256.),256.),mod(n,256.))/255.;
}
void main(){
  vec2 node=gl_FragCoord.xy-.5;
  vec2 xy=offset(node);
  float stepSize=max(.15,length(offset(node+1.)-xy)*.707);
  vec3 p=direction(xy), point=twist*(R*p);
  vec4 rock=regional(beds,p);
  rock.z=min(1.,rock.z*2.);
  vec4 changes=regional(processes,p);
  float rough=smoothstep(35.,950.,changes.x);
  float alpine=smoothstep(500.,2500.,changes.x);
  float ice=smoothstep(15.,370.,changes.y);
  float carved=smoothstep(30.,415.,changes.z);
  // Displace contacts in world space before interpolation. A fjord can
  // have little headlands and side inlets even between two regional cells.
  vec4 hill=landform(point/1100.);
  vec4 spur=landform(twist*point/390.+hill.xyz*.33);
  vec4 ledge=landform(point/132.+spur.xyz*.47);
  float inlet=textureLod(inlets,p,0.).x;
  vec3 warp=(hill.xyz*152.+spur.xyz*57.+ledge.xyz*15.)*(1.-.7*alpine)*(1.-smoothstep(.25,.5,inlet));
  vec3 site=normalize(p+warp/R);
  vec4 base=terrainAt(site);
  float h=base.x;
  // Round the joins between adjacent regional cells. Use the same
  // axes on both sides of a cube edge, even at the poles.
  float softened=0.;
  for(int i=0;i<3;i++){
    vec3 d=vec3(0.);
    d[i]=325./R;
    softened+=terrainAt(site+d).x+terrainAt(site-d).x;
  }
  h=mix(h,softened/6.,.89*smoothstep(40.,430.,h)*(1.-smoothstep(-230.,0.,base.y)));
  float wet=base.w;
  float coast=1.-smoothstep(10.,260.,abs(h));

  float mountain=alpine*(.4+.6*smoothstep(60.,1500.,h));
  float reliefGain=1.1+rough*47.+mountain*112.;
  float thermalHeight=base.x+latitudeCooling(p.y);
  float cold=max(ice,smoothstep(2150.,3350.,thermalHeight));
  float exposure=(1.-.82*cold)*(1.-smoothstep(5.,45.,base.y));
  float cliffs=rough*rock.x, karst=rock.y*(.23+.77*carved)*exposure;
  // Hard crests emerge where tilted beds intersect the surface. In
  // limestone the residuals stand above depressions along intersecting joints.
  float rib=landform(vec3(point.xz/1280.,dot(point,vec3(.32,.54,-.22))/245.+hill.z*.64)).x;
  float joint=min(abs(spur.x+.18*ledge.y),abs(spur.z-.21*ledge.x));
  float block=smoothstep(.08,.50,joint+hill.y*.22+.067*ledge.z);
  h+=rock.w*rough*91.*(.45-abs(rib));
  h+=karst*(72.+141.*wet)*(block*(.81+.50*hill.w+.32*spur.y)-.23);
  h+=cliffs*(76.*(smoothstep(-.25,.17,spur.y+.25*ledge.w)-.5));
  // Strata form broad benches alternating with sharp breaks of slope.
  float stratum=h+.055*dot(point,vec3(1.,-.7,-.5))+16.*hill.x;
  h-=cliffs*(9.*sin(stratum*.092)+2.4*sin(stratum*.24));
  // Alpine crests and volcanic ribs branch at progressively finer
  // scales. Sheltered glacial floors and old lowlands keep a low grade.
  float ridges=rough*(1.-.6*ice);
  float crest=.34-abs(hill.w+.27*spur.y+.11*ledge.y);
  float peak=hill.x*.32+crest+spur.w*.24;
  float gain=reliefGain*(1.-.65*ice);
  h+=gain*mix(.55*hill.x+.24*spur.y,peak,ridges);
  h+=rock.z*mountain*85.*(.32-abs(spur.x+.22*ledge.z));
  if(rough>.001) h+=incision(p,point,stepSize,(.41*rough+.63*mountain)*(1.-.42*ice));
  // Resistant rock survives along intersecting divides. Give high
  // mountains much sharper crests than grassy foothills, with hanging
  // cirques cut into the flanks rather than noise on the valley floor.
  float massif=smoothstep(2300.,5300.,base.x)*smoothstep(250.,1500.,changes.x);
  vec4 ridge=landform(point/2260.+.14*hill.xyz+.037*spur.xyz);
  float spine=abs(ridge.y+.28*hill.z+.135*spur.y+.033*ledge.w);
  float saddle=abs(ridge.w-.22*hill.w+.085*spur.z);
  float headwall=1.-smoothstep(.0,.48,spine);
  h+=massif*(360.-min(1300.,spine*1180.+saddle*620.)-260.*headwall*smoothstep(.3,.72,saddle));
  // Only a vent gets a crater. Other volcanic rock encodes at half strength.
  if(rock.z>.5){
    float vent=regional(beds,site).z+.02*ledge.x+.038*spur.y;
    h+=smoothstep(.57,.68,vent)*155.-smoothstep(.665,.91,vent)*665.;
  }
  float exposed=smoothstep(0.,6.,-base.y);
  float sand=(1.-smoothstep(.09,.18,wet))*(1.-rough)*(1.-smoothstep(1450.,2400.,thermalHeight))
    *smoothstep(25.,135.,base.x)*smoothstep(0.,8000.,-base.y);
  if(sand>0.){
    float east=atan(p.x,p.z)/6.28318530718;
    float shift=atan(hill.x,hill.w)/6.28318530718;
    float strength=smoothstep(0.,.56,length(hill.xw));
    float supply=smoothstep(-.88,.22,hill.y+.17*spur.w);
    float large=duneRidge(2850.*east+330.*p.y+shift+.38*hill.z+.085*spur.x);
    float small=duneRidge(6900.*east-165.*p.y+.54*hill.z+.18*spur.y);
    h+=68.*sand*supply*(.82*large*strength+.18*small);
  }
  vec3 q=point*.0049+hill.xyz*.90+spur.xyz*.50+ledge.xyz*.13;
  float scar=0., amp=1., lengthScale=205.;
  for(int j=0;j<8;j++){
    if(lengthScale<stepSize*.52)break;
    vec4 n=minSpacing()>1.?field(q):landform(q);
    float band=mix(n.y*.62, .32-abs(n.x),ridges);
    scar+=band*amp*smoothstep(.52,1.8,lengthScale/stepSize);
    amp*=.49-.10*abs(n.y);
    q=twist*q*2.08+n.zwx*.26;
    lengthScale*=.48;
  }
  h+=scar*(.60*exposed+gain*.17+cliffs*13.+karst*16.+coast*4.5);
  h+=coast*(4.*ledge.z+1.6*spur.x);
  // Match planetSample. Keep the signed depth for landforms above, but
  // exclude shared ridge cells when recovering either lake's water level.
  vec2 lakeData=regional(origins,site).zw;
  float lake=base.y==0.?0.:base.x+base.y;
  if(lakeData.y>0. && lakeData.y<1.)lake=min(lake,lakeData.x/lakeData.y);
  float water=max(0.,lake);
  float scour=water>0.?rough*(4.+2.5*spur.x+1.5*ledge.z):0.;
  h=mix(h,min(h,base.x-scour),smoothstep(0.,.5,inlet)*(1.-smoothstep(0.,40.,base.x-water)));
  h=max(h,mix(base.x,h,smoothstep(0.,.2,lakeData.y)));
  vec2 st=xy/riverSpan+.5;
  vec4 river=texture(rivers,st);
  float fade=1.-smoothstep(.28,.50,max(abs(st.x-.5),abs(st.y-.5)));
  fade=mix(1.,fade,oblique);
  // Match planetSample. A dip in the fine detail cannot lower an inland
  // reach to the lake datum. River levels are rounded to the nearest 25 cm.
  float shore=h-water;
  float stream=dot(river.ba,vec2(256.,1.))*63.75;
  bool grade=stream>water+.125;
  float land=smoothstep(0.,4.,grade?max(shore,base.x-water):shore);
  float thickness=255.*textureLod(inlets,site,0.).g;
  float openChannel=1.-smoothstep(8.,36.,thickness)*smoothstep(2.,55.,shore);
  float bank=river.g*fade*land*openChannel;
  float channel=river.r*fade*openChannel;
  if(shore<=-1.6 && (!grade || base.x<=water))channel=0.;
  if(bank>0. || channel>0.){
    float level=grade?mix(water,stream,land):water;
    float valley=mix(h,level+1.5+ledge.x*.65+scar*.6,bank);
    h=mix(valley,level-1.6,channel);
    float floodplain=(1.-rough)*smoothstep(0.,.5,bank)*(1.-smoothstep(6.,24.,h-level));
    wet+=floodplain*max(0.,.49+.3*hill.z+.23*spur.w-wet);
    if(channel>.5)water=level;
  }
  float glacier=thickness*smoothstep(2.,55.,h-water)*(1.-bank);
  float seam=abs(spur.z+.27*hill.y+.14*ledge.z);
  h+=glacier*(1.+.13*hill.w)-17.*smoothstep(5.,65.,glacier)*(1.-smoothstep(0.,.16,seam));
  if(water==0. && h< -60. && abs(p.y)>.85)water=freeboard(p.y,h,hill,spur,ledge);
  float depth=water-h;
  float flooded=max(step(0.,depth),channel);
  // Keep the river surface continuous, including across antialiased banks.
  surface=vec4(packHeight(max(h,water)),flooded);
  // Encode square-root depth in RG to resolve shallow water even on high lakes.
  float rootDepth=255.*sqrt(max(0.,depth))/128.;
  material=vec4(floor(rootDepth)/255.,fract(rootDepth),clamp(wet+.1*spur.x+.07*ledge.x+.15*bank,0.,1.),bank);
}`

const cameraShader = `
float heightAt(ivec2 node){
  return unpackHeight(texelFetch(groundMap,clamp(node,ivec2(0),ivec2(side-1)),0).rgb);
}
vec2 forward(){ return vec2(sin(bearing),cos(bearing)); }
// Exact drop below the tangent plane without subtracting two planet-sized
// distances. The same radial displacement applies to the ground and trees.
vec3 position(vec2 xy, float h){
  if(tilt==0.)return vec3(xy,h);
  float rr=dot(xy,xy);
  float drop=rr/(R+sqrt(max(0.,R*R-rr)));
  return vec3(xy*(1.+oblique*h/R),h-oblique*drop*(1.+h/R));
}
// Orbit the central sample. Raise the eye on steep slopes so zooming
// into an escarpment cannot put it inside the rock.
vec3 eye(out float aim){
  float focus=heightAt(ivec2(side/2));
  float approach=smoothstep(80.,290.,span);
  float back=.86*span*sin(tilt)*approach;
  vec2 foot=-forward()*back;
  vec2 node=(foot/halfWidth()+1.)*.5*float(side-1);
  ivec2 ij=ivec2(floor(node));
  float floorH=max(max(heightAt(ij),heightAt(ij+ivec2(1,0))),
    max(heightAt(ij+ivec2(0,1)),heightAt(ij+1)));
  vec3 surface=position(foot,floorH);
  float z=max(focus+.86*span*cos(tilt)*approach,surface.z+2.);
  foot=surface.xy;
  back=length(foot);
  aim=mix(tilt,atan(back,z-focus),approach);
  if(approach<1.){
    // At eye level look along a steep slope, avoiding a frame filled
    // entirely by the ground or by sky on the other side of a crest.
    ivec2 ahead=ivec2(round(forward()*(16.*float(side-1)/(2.7*span))));
    float grade=atan(heightAt(ivec2(side/2)+ahead)-focus,16.);
    aim=clamp(aim+(1.-approach)*clamp(grade,-.83,.83),.09,2.77);
  }
  return vec3(foot,z);
}
vec3 viewDir(vec2 ndc, float aim){
  vec2 f=forward(), d=ndc*.5*viewport/(.86*max(viewport.x,viewport.y));
  return normalize(vec3(f*(sin(aim)+d.y*cos(aim))+vec2(f.y,-f.x)*d.x,d.y*sin(aim)-cos(aim)));
}
vec4 project(vec3 pos,vec3 origin,float aim){
  if(tilt==0.)return vec4(pos.xy*(2.*max(viewport.x,viewport.y)/span)/viewport,0.,1.);
  vec3 v=pos-origin;
  vec2 f=forward();
  float along=dot(v.xy,f), depth=along*sin(aim)-v.z*cos(aim);
  vec2 plane=vec2(dot(v.xy,vec2(f.y,-f.x)),along*cos(aim)+v.z*sin(aim));
  depth=mix(.86*span,depth,oblique);
  float near=max(.35,span*.0006);
  return vec4(plane*(1.72*max(viewport.x,viewport.y)/viewport),depth-2.*near,depth);
}
`
// Short clumps in the near field. Project a fixed world lattice onto the
// local tangent plane, preserving centimetres by subtracting the origin.
const grass = `#version 300 es
${common}
${cameraShader}
uniform vec3 originTile;
out vec3 blade;
void main(){
  gl_Position=vec4(2.,2.,2.,1.);
  vec3 up=abs(frame[2]);
  vec3 a,b;
  if(up.y>max(up.x,up.z)){a=vec3(1,0,0);b=vec3(0,0,1);}
  else if(up.x>up.z){a=vec3(0,1,0);b=vec3(0,0,1);}
  else {a=vec3(1,0,0);b=vec3(0,1,0);}
  mat2 projection=mat2((a*frame).xy,(b*frame).xy);
  vec2 root=vec2(dot(originTile,a),dot(originTile,b))*4.;
  vec2 plant=floor(root)+vec2(gl_InstanceID%132-66,gl_InstanceID/132-66);
  vec4 r=texelFetch(grain,ivec3(ivec2(plant)&63,21),0);
  vec2 xy=((plant+1.74*r.xy-root)*.25)*inverse(projection);
  if(streetAt(xy).a>.2)return;
  vec2 st=xy/(span*2.7)+.5;
  vec2 node=st*float(side-1);
  ivec2 ij=ivec2(floor(node));
  vec2 uv=(node+.5)/float(side);
  if(textureLod(groundMap,uv,0.).a>.03)return;
  float h=heightAt(ij);
  vec2 diff=vec2(heightAt(ij+ivec2(1,0)),heightAt(ij+ivec2(0,1)))-h;
  float cold=h+latitudeCooling(frame[2].y);
  if(h<.2 || cold>3100. || length(diff)>.17)return;
  float wet=textureLod(materialMap,uv,0.).b;
  float patchiness=field((originTile+frame*vec3(xy,0.))*.5).y;
  float height=(.075+.28*r.z*r.z)*smoothstep(.0,.32,wet+.23*patchiness)
      *smoothstep(-.8,.24,patchiness+.67*r.x-.29)
      *(1.-smoothstep(6.,19.,length(xy)))*(1.-smoothstep(80.,160.,span));
  if(height<.02)return;
  int i=gl_VertexID%3;
  float angle=float(gl_VertexID/3)*2.39996+r.w*6.28;
  vec3 shape=texelFetch(grain,ivec3(ivec2(plant)&63,gl_VertexID/3),0).xyz;
  vec2 dir=vec2(cos(angle),sin(angle));
  float t=float(i==2);
  vec2 tip=dir*(t*shape.z*.70+(float(i)-.5)*.094)+vec2(.20,.04)*t+(shape.xy-.5)*.41;
  h+=dot(diff,fract(node));
  vec3 pos=position(xy+height*tip,h+height*(t*(.41+.55*shape.x)-.13));
  float aim;
  vec3 origin=eye(aim);
  gl_Position=project(pos,origin,aim);
  blade=mix(vec3(.69,.584,.268),vec3(.25,.408,.168),smoothstep(.15,.64,wet-.12*r.z)*(1.-smoothstep(1600.,3150.,cold)));
  if(cycle)blade*=illumination(sun.z);
  blade*=mix(.54,1.24,t)*(.68+r.z*.37+.27*dir.y+.25*shape.y);
}`
const straw = `#version 300 es
precision highp float;
in vec3 blade;
out vec4 color;
void main(){color=vec4(blade,1.);}`

const mesh = `#version 300 es
${common}
${cameraShader}
out vec3 local, normal;
out vec2 sampleNode;
out float shade, distanceToEye;
void main(){
  ivec2 ij=ivec2(gl_VertexID%side,gl_VertexID/side);
  vec2 node=vec2(ij);
  sampleNode=node/float(side-1);
  vec2 xy=offset(node);
  float h=heightAt(ij);
  local=vec3(xy,h);
  float aim;
  vec3 origin=eye(aim);
  vec3 pos=position(xy,h);
  gl_Position=project(pos,origin,aim);
  distanceToEye=length(pos-origin);
  vec2 spacing=offset(node+.5)-offset(node-.5);
  // Measure slope over at least a metre even on a centimetre mesh.
  ivec2 reach=ivec2(max(vec2(1.),round(1./spacing)));
  ivec2 dx=ivec2(reach.x,0),dy=ivec2(0,reach.y);
  vec2 rise=vec2(heightAt(ij+dx)-heightAt(ij-dx),heightAt(ij+dy)-heightAt(ij-dy));
  vec2 baseline=spacing*vec2(reach);
  vec2 slope=.5*rise/baseline;
  normal=normalize(vec3(-slope+xy/R,1.));
  // Local horizon toward the sun plus a short ambient occlusion baseline.
  float horizontal=max(.001,length(sun.xy));
  vec2 ray=sun.xy/horizontal*max(baseline.x,baseline.y)/spacing;
  float horizon=0.,r=1.6;
  for(int i=0;i<13;i++){
    ivec2 near=ij+ivec2(round(r*ray));
    if(any(lessThan(near,ivec2(0)))||any(greaterThanEqual(near,ivec2(side))))break;
    vec2 delta=offset(vec2(near))-xy;
    float dist=length(delta);
    if(dist>0.)horizon=max(horizon,(heightAt(near)-h)/dist-dist/(2.*R));
    r*=1.53;
  }
  float cavity=(heightAt(ij+5*dx)+heightAt(ij-5*dx)-2.*h)/(5.*baseline.x)
              +(heightAt(ij+5*dy)+heightAt(ij-5*dy)-2.*h)/(5.*baseline.y);
  float slopeToSun=sun.z/horizontal;
  shade=(1.-.75*smoothstep(slopeToSun-.29,slopeToSun+.27,horizon))*(1.-.29*smoothstep(.1,2.4,cavity));
}`

const paint = (colors: string) => `#version 300 es
${common}
${atmosphere}
in vec3 local, normal;
in vec2 sampleNode;
in float shade, distanceToEye;
uniform samplerCube inlets;
uniform bool picking, grid, faults;
uniform samplerCube origins;
uniform int layer;
uniform float opacity;
uniform vec3 selected, originTile;
out vec4 color;
${colors}
void main(){
  if(picking){
    vec2 v=floor(sampleNode*65534.+.5);
    color=vec4(floor(v/256.),mod(v,256.))/255.;
    return;
  }
  vec3 p=direction(local.xy);
  vec3 point=twist*(R*p);
  vec2 uv=(sampleNode*float(side-1)+.5)/float(side);
  vec4 props=texture(materialMap,uv);
  float water=texture(groundMap,uv).a;
  float h=local.z;
  float rootDepth=dot(props.rg,vec2(128.,128./255.));
  float wet=props.b;
  vec3 n=normalize(normal);
  float altitude=dot(p,frame*sun);
  float stepSize=max(.001,max(length(dFdx(local)),length(dFdy(local))));
  vec4 rock=texture(beds,p);
  rock.z=min(1.,rock.z*2.);
  // Suppress unresolved bands before using them in colour, normals and
  // canopy masks. A distant slope can span many trees in a single pixel.
  vec4 coarse=field(point/68.)*(1.-smoothstep(24.,104.,stepSize));
  vec4 grainy=field(twist*point/19.+coarse.xyz*.38)*(1.-smoothstep(7.,30.,stepSize));
  vec4 small=field(point/5.8+grainy.xyz*.21);
  vec4 grit=field(twist*point/1.5);
  vec4 speck=field(point/.41);
  vec4 detail=coarse*.33+grainy*.31
     +small*.34*(1.-smoothstep(2.,11.,stepSize))
     +grit*.24*(1.-smoothstep(.6,3.,stepSize))
     +speck*.22*(1.-smoothstep(.12,.75,stepSize));
  float slope=1.-n.z;
  float cold=h+latitudeCooling(p.y)+215.*detail.x+93.*coarse.x;
  float snow=smoothstep(2970.,3400.,min(5190.,cold)-6000.*slope+270.*n.y);
  float sand=(1.-smoothstep(.09,.18,wet))*(1.-smoothstep(1450.,2400.,cold));
  float bare=smoothstep(.052+.14*sand,.227+.12*sand,slope+detail.z*.063);
  float edge=smoothstep(0.,6.,h);
  float damp=wet+.093*detail.x+.043*coarse.x;
  vec3 grass=mix(vec3(.77,.573,.352),vec3(.69,.647,.404),smoothstep(.00,.27,damp));
  grass=mix(grass,vec3(.34,.50,.23),smoothstep(.18,.56,damp));
  grass=mix(grass,vec3(.17,.356,.185),smoothstep(.55,1.,damp));
  grass=mix(grass,vec3(.53,.473,.315),smoothstep(1570.,3040.,cold));
  grass=mix(grass,vec3(.894,.64,.34)+detail.y*.05,sand);
  grass=mix(vec3(.855,.777,.53),grass,edge);
  float grove=woodland(wet,cold,coarse)*(1.-bare)*edge;
  vec3 canopy=mix(vec3(.165,.291,.12),vec3(.085,.21,.14),smoothstep(1050.,1930.,cold));
  canopy.r*=1.-.39*smoothstep(.62,.85,wet)*(1.-smoothstep(480.,1250.,cold));
  // Keep the larger crowns visible beyond the range of individual trees.
  float crowns=.55*grainy.x+.43*small.z*(1.-smoothstep(3.,15.,stepSize));
  canopy*=1.+.81*crowns*(1.-smoothstep(12.,38.,stepSize));
  grass=mix(grass,canopy,grove);
  grass+=.074*detail.y+.033*detail.x;
  float bar=(1.-smoothstep(1000.,2600.,h))*smoothstep(.95,1.,props.a)*smoothstep(-.36,.63,.52*detail.y+.37*coarse.x+.22);
  grass=mix(grass,vec3(.692,.587,.425)+detail.y*.18,bar*.84);
  // Bedding shows through the talus on steep walls.
  vec3 cliff=mix(vec3(.44,.398,.359),vec3(.663,.357,.199),rock.x);
  cliff=mix(cliff,vec3(.559,.558,.511),rock.y);
  cliff=mix(cliff,vec3(.267,.247,.233),rock.z);
  float strata=h+dot(point,vec3(.04,.053,-.08))+coarse.x*4.+grainy.x;
  vec2 layers=field(vec3(strata*.12,point.xy/146.)).xy;
  cliff+=detail.z*.16+layers.x*(.045+.08*rock.x)*(1.-smoothstep(5.,40.,stepSize));
  vec3 land=mix(grass,cliff,max(bare,.62*smoothstep(2560.,3200.,cold)));
  land=mix(land,vec3(.90,.945,.995)+.047*detail.x,snow);
  float thickness=texture(inlets,p).g*255.*smoothstep(2.,55.,h)*(1.-props.a);
  if(thickness>5.)land=mix(land,glacierColor(p,thickness,stepSize),smoothstep(5.,32.,thickness));
  vec3 blockFace=vec3(point.xy+15.*coarse.xy,h);
  vec3 cracks=field(blockFace/7.).xyz*(1.-smoothstep(3.,16.,stepSize));
  land+=.082*cracks.x*bare;
  n=normalize(n+vec3(detail.xy*(.07+.22*bare+.37*grove),0.)+.19*bare*cracks);
  if(stepSize<.35){
    // Offset from the camera tile keeps small stones and duff fixed underfoot.
    vec3 fine=originTile+frame*vec3(local.xy,-dot(local.xy,local.xy)/(2.*R));
    vec4 soil=field(fine*4.), pebble=field(fine*16.+soil.xyz*.42);
    vec4 dust=field(fine*64.);
    float stone=smoothstep(.22,.46,soil.y+.22*pebble.w+.1*dust.x);
    float amount=(1.-smoothstep(.04,.31,stepSize))*(1.-snow*.8);
    float grainScale=1.-smoothstep(.005,.028,stepSize);
    float cover=smoothstep(-.36,.42,soil.z*.4+detail.x+grit.y*.18);
    vec3 dirt=mix(vec3(.466,.336,.225),land,cover*.57+.38);
    dirt=mix(dirt,vec3(.496,.436,.369),stone*(.4+bare*.45));
    dirt+=.074*soil.x+.062*pebble.x+.11*dust.z*grainScale;
    land=mix(land,dirt,amount);
    n=normalize(n+amount*(.14*soil.xyz+.14*pebble.xyz+.18*dust.xyz*grainScale));
  }
  float diffuse=max(0.,dot(n,sun))*shade;
  vec3 direct=cycle?sunlight(altitude):vec3(1.);
  vec3 c=land*(vec3(.43,.48,.56)*(.65+.35*shade)+vec3(1.,.945,.84)*direct*(.99*diffuse));
  // Roll off sunlit snow without losing the contours of a ridge.
  vec3 excess=max(vec3(0.),c-.78);
  c-=excess*excess/(excess+.22);
  float depth=rootDepth*rootDepth;
  if(layer>0){
    // Resolve the actual channel and floodplain instead of coloring whole catchment cells.
    float bed=h-depth*water;
    c=layerColor(p,bed,h<.1?bed:h,water,props.a*.45)*(.74+.37*diffuse);
    if(layer==5)c=mix(c,vec3(.36,.88,1.),water*props.a);
  }else if(water>.1){
    bool berg=h>=${iceEdge} && depth-h>60. && abs(p.y)>.85 && h<85.;
    float cover=berg?1.:iceCover(p,h);
    vec3 blue;
    if(berg){
      blue=bergColor(p,h,n.z,dot(n,sun));
    }else if(cover>=.5){
      blue=iceColor(p,cover)*(.83+.23*max(0.,dot(normalize(normal),sun)))+.024*detail.x;
    }else{
      blue=mix(vec3(.11,.54,.56),vec3(.046,.27,.374),smoothstep(0.,42.,depth));
      blue=mix(blue,vec3(.025,.123,.23),smoothstep(65.,840.,depth));
      blue=mix(blue,vec3(.19,.465,.485),.8*props.a);
      vec3 ripples=vec3(point.xy,point.z*.54);
      float glint=field(ripples*vec3(.39,.91,.72)).x*.065+field(ripples*vec3(1.,3.,1.)).y*.064;
      blue+=detail.z*.035+glint*(1.-smoothstep(.32,3.,stepSize));
      blue+=.23*vec3(.76,.87,.94)*(1.-smoothstep(.0,1.4,depth))*edge;
    }
    c=mix(c,blue*(.65+.35*shade),smoothstep(.1,.86,water));
  }
  if(cycle)c*=illumination(altitude);
  if(water<.5 && span>17000.)c=settlements(c,p,altitude,coarse.x,smoothstep(17000.,33000.,span));
  if(sheet>0.){
    vec2 uv=(axes()*local.xy+chart.xy)/sheet;
    vec4 ink=texture(streetMap,uv+.5);
    float edge=max(abs(uv.x),abs(uv.y));
    float weight=ink.a*(1.-smoothstep(.45,.5,edge));
    if(ink.a<.92)weight*=1.-water;
    vec3 pavement=ink.rgb/max(.001,ink.a);
    if(cycle){
      float night=1.-smoothstep(-.13,.06,altitude);
      float road=smoothstep(.70,.89,pavement.r);
      pavement=pavement*illumination(altitude)+night*road*vec3(.58,.29,.07);
    }
    c=mix(c,pavement,weight*.92);
  }
  if(grid||faults)c=lines(c,p,stepSize);
  if(tilt>0.){
    // Only the low part of a long orbital sight line lies in dense air.
    float haze=(1.-exp(-distanceToEye/38500.))*smoothstep(.15,1.28,tilt);
    vec3 air=cycle?atmosphere(0.,sun.z,dot(normalize(local),sun),0.):vec3(.81,.878,.929);
    c=mix(c,air*vec3(.68,.82,.96),haze);
    c=mix(c,air,oblique*smoothstep(.82,.995,max(abs(sampleNode.x-.5),abs(sampleNode.y-.5))*2.));
    float d=length((selected-p)*R)/max(.1,distanceToEye/(.86*max(viewport.x,viewport.y)));
    c=mix(c,vec3(.11,.088,.047),1.-smoothstep(2.,3.,abs(d-7.)));
    c=mix(c,vec3(1.,.79,.27),1.-smoothstep(1.,2.,abs(d-7.)));
  }
  color=vec4(c,opacity);
}`

// Reuse flight's indexed roof rings, anchored to the map's own terrain.
const buildings = `#version 300 es
${common}
${cameraShader}
${groundPlacement}
layout(location=0) in vec4 lot;
layout(location=1) in vec4 block;
layout(location=2) in vec4 roof;
out vec3 model;
flat out vec4 light;
flat out vec3 size;
void main(){
  gl_Position=vec4(2.,2.,2.,1.);
  vec2 root=axes()*(lot.xy-chart.xy);
  float edge=max(abs(lot.x),abs(lot.y))/sheet;
  if(edge>=.5)return;
  float aim;
  vec3 origin=eye(aim);
  mat2 axis=axes()*mat2(block.xy,-block.y,block.x);
  float h=tilt==0.?0.:floorAt(nodeAt(root)).z;
  if(tilt>0. && all(lessThan(abs((origin.xy-root)*axis),lot.zw+2.))&&origin.z<h+block.z+2.)return;
  int id=gl_VertexID,k=id%6;
  float style=block.w;
  vec2 corner=k<3?vec2(k-1,-1):vec2(4-k,1);
  if(style==4.75 && abs(corner.x)>.5)corner.y*=.54;
  vec2 offset=corner*lot.zw;
  float y=id<6?-max(10.,length(lot.zw)):style<4.?roof.w:block.z;
  if(id>=12){
    offset=vec2(id%4==0||id%4==3?-1:1,id%4<2?-1:1)*roof.xy+vec2(roof.z,0.);
    if(style<1.68)y+= (style<1.?.46:.33)*(roof.x>0.?lot.w:lot.z);
    else if(id>=16)y=block.z;
  }
  if(tilt>0. && id>=6)y*=(1.-smoothstep(.42,.5,edge))*(1.-smoothstep(12000.,17000.,span));
  vec2 p=root+axis*offset;
  gl_Position=project(position(p,h+y),origin,aim);
  model=vec3(offset,y);
  light=vec4(sun.xy*axis,sun.z,style);
  size=vec3(lot.zw,block.z);
}`
const facade = `#version 300 es
precision highp float;
in vec3 model;
flat in vec4 light;
flat in vec3 size;
uniform float tilt, span;
uniform bool cycle;
out vec4 result;
${lighting}
void main(){
  vec3 dx=dFdx(model),dy=dFdy(model);
  // Chart Z points south, so the local axes reverse winding.
  vec3 n=normalize(cross(dy,dx));
  float style=light.w,t=fract(style),tone=fract(t*13.);
  bool tower=style>=2. && style<3.;
  float pixel=max(length(dx),length(dy));
  float detail=1.-smoothstep(.55,2.1,pixel);
  vec3 c=mix(vec3(.94,.857,.69),vec3(.69,.32,.21),tone);
  if(tower)c=mix(vec3(.36,.49,.56),vec3(.88,.85,.77),tone);
  if(style>=3.)c=style>=4.9?vec3(.94,.78,.72):vec3(.60,.62,.62);
  float lamp=0.;
  if(n.z>.2){
    if(style<1.68)c=tone<.32?vec3(.32,.36,.39):mix(vec3(.57,.24,.14),vec3(.83,.47,.29),fract(t*7.));
    else c=mix(c,vec3(.74,.75,.73),.52);
    vec2 gap=size.xy-abs(model.xy);
    c*=1.-.26*detail*(1.-smoothstep(.05,.46,min(gap.x,gap.y)));
    if(style>=4.95 && max(abs(model.x),abs(model.y))<6. && min(abs(model.x),abs(model.y))<1.5)c=vec3(.79,.18,.12);
  }else{
    float x=abs(n.x)>.7?model.y:model.x;
    vec2 grid=vec2(x/(tower?2.45:3.25),model.z/size.z*max(1.,round(size.z/(tower?3.7:3.25))));
    vec2 opening=tower?vec2(.34+.12*tone,.39):vec2(.27,.26);
    vec2 aa=clamp(.5*fwidth(grid),.002,.25);
    vec2 pane=1.-smoothstep(opening-aa,opening+aa,abs(fract(grid)-.5));
    float coverage=4.*opening.x*opening.y;
    float glass=pane.x*pane.y;
    float room=fract(dot(floor(grid),vec2(.731,.347))+tone*31.);
    float mask=step(.0,model.z)*float(style<4. || style>=4.9);
    vec3 tint=mix(vec3(.10,.16,.20),vec3(.35,.52,.62),tone)*(.87+.36*model.z/size.z);
    c=mix(c,tint,mask*mix(coverage,glass,detail));
    lamp=mask*mix(coverage*.31,glass*step(.61,room)*room,detail);
    c*=.7+.3*smoothstep(0.,3.,model.z);
  }
  float day=cycle?smoothstep(-.13,.06,light.z):1.;
  float diffuse=max(0.,dot(n,light.xyz));
  c*=vec3(.5,.53,.58)+diffuse*.76*sunlight(light.z);
  if(cycle)c*=illumination(light.z);
  c+=mix(vec3(1.,.57,.23),vec3(.78,.89,1.),tower?tone:.06)*lamp*(1.-day);
  float haze=tilt>0.?1.-exp(-1./(gl_FragCoord.w*38500.)):0.;
  result=vec4(mix(c,mix(vec3(.06,.09,.16),vec3(.59,.73,.86),day),haze),tilt>0.?1.:1.-smoothstep(3000.,8500.,span));
}`

const sky = `#version 300 es
${common}
${atmosphere}
${celestial}
${cameraShader}
out vec4 color;
void main(){
  float aim;
  vec3 camera=eye(aim);
  vec3 look=viewDir(gl_FragCoord.xy*2./viewport-1.,aim);
  if(cycle){
    float h=max(0.,look.z);
    vec3 c=atmosphere(h,sun.z,dot(look,sun),camera.z);
    float angle=length(look-sun);
    c+=disc(angle,sun.z)+vec3(1.,.67,.32)*exp(-angle*18.)*smoothstep(-.05,.05,sun.z);
    if(sun.z<-.055)c+=stars(frame*look,(1.-smoothstep(-.22,-.055,sun.z))*smoothstep(.0,.22,h));
    color=vec4(c,1.);
    return;
  }
  float glare=pow(max(0.,dot(look,sun)),12.);
  vec3 sky=mix(vec3(.81,.878,.929),vec3(.16,.42,.734),smoothstep(-.08,.44,look.z));
  color=vec4(sky+glare*.23,1.);
}`

export type CloseView = {
  span: number, tilt: number, bearing: number, opacity: number, selected?: Vector
}

// A regular index buffer also serves the stretched grid at the horizon.
// Restart the strip at each row to avoid diagonals across the patch.
function strips(side: number) {
  const elements = new Uint32Array((side * 2 + 1) * (side - 1))
  let j = 0
  for (let y = 0; y < side - 1; y++) {
    for (let x = 0; x < side; x++) {
      elements[j++] = y * side + x
      elements[j++] = (y + 1) * side + x
    }
    elements[j++] = 0xffffffff
  }
  return elements
}

type Compiler = (gl: WebGL2RenderingContext, vs: string, fs: string) => WebGLProgram

export function landscape(gl: WebGL2RenderingContext, compile: Compiler, colors: string,
  sample: (x: number, y: number, draw: () => void) => Uint8Array) {
  const bake = compile(gl, triangle, buildGround)
  const render = compile(gl, mesh, paint(colors))
  const air = compile(gl, triangle, sky)
  const meadow = compile(gl, grass, straw)
  const houses = compile(gl, buildings, facade)
  const cover = groundCover(gl, compile, common + cameraShader)
  for (const program of [bake, render, air, meadow, cover.program, houses]) {
    gl.useProgram(program)
    const samplers = ['relief', 'geology', 'ids', 'processes', 'beds', 'rivers', 'grain', 'groundMap', 'materialMap', 'origins', 'inlets']
    gl.uniform1i(gl.getUniformLocation(program, 'streetMap'), 13)
    gl.uniform1i(gl.getUniformLocation(program, 'urban'), 14)
    samplers.forEach((name, unit) => gl.uniform1i(gl.getUniformLocation(program, name), unit))
  }
  function texture(unit: number, target: number, wrap: number = gl.CLAMP_TO_EDGE) {
    gl.activeTexture(gl.TEXTURE0 + unit)
    const tex = gl.createTexture()
    gl.bindTexture(target, tex)
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    for (const dir of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(target, dir, wrap)
    return tex
  }
  texture(13, gl.TEXTURE_2D)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  const city = buildingBatch(gl)
  let worldMap: ReturnType<typeof surfaceMap>, planet: Planet
  let sheet: ReturnType<typeof worldMap> | undefined
  texture(4, gl.TEXTURE_CUBE_MAP)
  texture(5, gl.TEXTURE_2D)
  texture(6, gl.TEXTURE_3D, gl.REPEAT)
  const field = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, field)
  for (let j = 0; j < 2; j++) {
    const tex = texture(7 + j, gl.TEXTURE_2D)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + j, gl.TEXTURE_2D, tex, 0)
  }
  gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1])
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  const indices = gl.createBuffer()
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices)
  let count = 0, side = 0, previous = ''
  let map: ReturnType<typeof riverMap>
  let channels = new Uint8Array(0)
  let view: View, camera: CloseView

  function use(program: WebGLProgram) {
    gl.useProgram(program)
    const loc = (name: string) => gl.getUniformLocation(program, name)
    gl.uniformMatrix3fv(loc('frame'), false, view.frame)
    gl.uniform1i(loc('cycle'), Number(!!view.sun))
    gl.uniform3fv(loc('sun'), view.sun ?? [-.622, .466, .629])
    if (view.spin) gl.uniform2fv(loc('spin'), view.spin)
    gl.uniform2f(loc('viewport'), gl.drawingBufferWidth, gl.drawingBufferHeight)
    gl.uniform1f(loc('span'), camera.span)
    gl.uniform1f(loc('sheet'), sheet?.width ?? 0)
    if (sheet) gl.uniform4fv(loc('chart'), sheet.transform)
    gl.uniform1f(loc('inner'), innerFraction(camera.span))
    gl.uniform1f(loc('bearing'), camera.bearing)
    gl.uniform1f(loc('tilt'), camera.tilt)
    gl.uniform1f(loc('oblique'), perspective(camera.tilt))
    gl.uniform1i(loc('side'), side)
    gl.uniform3fv(loc('originTile'), view.frame.slice(6).map(v => (v * R) % 128))
    return loc
  }

  function build() {
    // Refine after panning. A change in the patch width invalidates the
    // heights during the first part of the tilt, but a full orbit reuses them.
    const size = view.moving ? 513 : 769
    const key = [camera.span, perspective(camera.tilt), ...view.frame].join()
    if (previous === key && size <= side) return
    if (size !== side) {
      side = size
      const data = strips(side)
      count = data.length
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data, gl.STATIC_DRAW)
      channels = new Uint8Array(4 * side * side)
      for (const unit of [7, 8]) {
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, side, side, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      }
    }
    // Keep an entire valley in the map at ground level. Cutting it off
    // at a tiny viewport edge would raise a wall across the stream.
    const riverSpan = Math.max(3600, camera.span * (1.01 + 2.39 * perspective(camera.tilt)))
    map(view.frame, riverSpan, side, channels)
    gl.activeTexture(gl.TEXTURE5)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, side, side, 0, gl.RGBA, gl.UNSIGNED_BYTE, channels)
    gl.bindFramebuffer(gl.FRAMEBUFFER, field)
    gl.viewport(0, 0, side, side)
    gl.uniform1f(use(bake)('riverSpan'), riverSpan)
    gl.disable(gl.DITHER)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    previous = key
  }

  function draw(picking: boolean) {
    if (!picking) gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    if (camera.tilt) {
      gl.enable(gl.DEPTH_TEST)
      gl.clearDepth(1)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      if (!picking) {
        use(air)
        gl.depthMask(false)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        gl.depthMask(true)
      }
    }
    if (!picking && camera.opacity < 1) {
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    }
    const l = use(render)
    gl.uniform1i(l('showTowns'), Number(!!view.surface))
    gl.uniform1i(l('picking'), Number(picking))
    gl.uniform1i(l('layer'), view.layer)
    gl.uniform1i(l('faults'), Number(view.faults))
    gl.uniform1i(l('grid'), Number(view.grid))
    gl.uniform3fv(l('selected'), camera.selected ?? [0,0,0])
    gl.uniform1f(l('opacity'), camera.opacity)
    gl.enable(gl.CULL_FACE)
    gl.frontFace(gl.CW)
    gl.drawElements(gl.TRIANGLE_STRIP, count, gl.UNSIGNED_INT, 0)
    gl.frontFace(gl.CCW)
    gl.disable(gl.CULL_FACE)
    // At city scale the mipmapped sheet represents small footprints.
    // Bring out individual roof profiles once their ridges can be resolved.
    if (!picking && sheet?.buildings.length && camera.span < (camera.tilt ? 17000 : 8500)) {
      if (!camera.tilt) {
        gl.enable(gl.BLEND)
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      }
      use(houses)
      city.draw()
      gl.bindVertexArray(null)
      gl.disable(gl.BLEND)
    }
    if (!picking && view.layer === 0 && camera.span < 5000) {
      use(cover.program)
      cover.draw(camera.span, camera.tilt)
      if (camera.tilt && camera.span < 160 && !view.moving) {
        use(meadow)
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 15, 132 * 132)
      }
    }
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
  }

  return {
    upload(world: Planet, main: Int32Array) {
      previous = ''
      planet = world
      worldMap = surfaceMap()
      map = riverMap(world, main)
      gl.useProgram(render)
      gl.uniform1ui(gl.getUniformLocation(render, 'terrainSeed'), world.seed)
      const rand = random(world.seed)
      const voxels = Uint8Array.from({ length: 64 ** 3 * 4 }, () => rand() * 256)
      gl.activeTexture(gl.TEXTURE6)
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 64, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, voxels)
      const count = world.grid.size ** 2
      const mask = new Uint8Array(count * 4)
      const units: number[] = [rock.sandstone, rock.limestone, rock.volcanic, rock.folded]
      gl.activeTexture(gl.TEXTURE4)
      for (let f = 0; f < 6; f++) {
        mask.fill(0)
        for (let i = 0; i < count; i++) {
          const unit = units.indexOf(world.bedrock[f * count + i])
          if (world.bedrock[f * count + i] === rock.volcanic) {
            mask[4 * i + unit] = world.vents[f * count + i] ? 255 : 128
          } else if (unit >= 0) mask[4 * i + unit] = 255
        }
        gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, gl.RGBA8, world.grid.size, world.grid.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, mask)
      }
    },
    draw(next: View, close: CloseView) {
      view = next
      camera = close
      sheet = view.surface && camera.span <= regionalSpan
        ? worldMap(planet, view.frame, camera.span, camera.tilt, view.moving, view.chart, view.sun) : undefined
      if (sheet?.repaint) {
        gl.activeTexture(gl.TEXTURE13)
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet.canvas)
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
        gl.generateMipmap(gl.TEXTURE_2D)
        city.upload(new Float32Array(sheet.buildings))
      }
      build()
      draw(false)
      return sheet?.places
    },
    pick(x: number, y: number) {
      const value = camera.tilt ? sample(x, y, () => draw(true)) : undefined
      if (value?.every(v => v === 255)) return
      const longest = Math.max(gl.drawingBufferWidth, gl.drawingBufferHeight)
      const project = (v: number, size: number, axis: number) => value ?
        (256 * value[axis] + value[axis + 2]) / 65534 : .5 + (v - size / 2) / (1.01 * longest)
      const u = project(x, gl.drawingBufferWidth, 0), v = project(gl.drawingBufferHeight - y, gl.drawingBufferHeight, 1)
      const i = Math.min(side - 2, Math.floor(u * (side - 1))), j = Math.min(side - 2, Math.floor(v * (side - 1)))
      const quad = new Uint8Array(16)
      gl.bindFramebuffer(gl.FRAMEBUFFER, field)
      gl.readPixels(i, j, 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, quad)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      // Interpolate on the actual triangle hit by the ray. A nearest
      // vertex can be tens of metres away on a steep mountainside.
      const fx = u * (side - 1) - i, fy = v * (side - 1) - j
      const w = Math.max(0, fx + fy - 1)
      const weights = [1 - fx - fy + w, fx - w, fy - w, w]
      let height = 0, water = 0
      for (let k = 0; k < 4; k++) {
        const a = 4 * k
        height += weights[k] * (256 * quad[a] + quad[a + 1] + quad[a + 2] / 256 - 32768)
        water += weights[k] * quad[a + 3]
      }
      return { x: offsetAt(u, camera) / R, y: offsetAt(v, camera) / R, height, water: water >= 128 }
    },
  }
}

// Near the ground, spend more of the mesh on distant slopes.
function innerFraction(span: number) {
  return .30 + .40 * smooth(90, 260, span)
}

// Inverse picking returns mesh coordinates, even on an occluding ridge.
function offsetAt(t: number, camera: Pick<CloseView, 'span' | 'tilt'>) {
  const q = t * 2 - 1
  if (!camera.tilt) return q * camera.span * .505
  const inner = innerFraction(camera.span)
  const u = Math.max(0, (Math.abs(q) - inner) / (1 - inner))
  const stretch = perspective(camera.tilt)
  return (q * (.505 + .845 * stretch) + stretch * Math.sign(q) * ((1 + 60000 / camera.span) ** u - 1) * u) * camera.span
}
