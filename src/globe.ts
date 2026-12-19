import { latitudeGLSL } from './climate.ts'
import { type landscape, regionalGLSL, type CloseView } from './landscape.ts'
import { rockTypes, type Planet, type Vector } from './geology.ts'
import { iceGLSL } from './ice.ts'
import { radiusM } from './chart.ts'
import { regionalSpan, surfaceMap } from './surfaceMap.ts'
import { planetFields } from './planetTerrain.ts'
import { lakeFields } from './riverSurface.ts'
import { civilisation, generations, independence, statehood, townRadius } from './civilisation.ts'
import { societyKeys } from './societyMap.ts'
import { radius, reachLength } from './sphere.ts'

const originsKey = [['#b87dfa', 'Older collision'], ['#f25c30', 'Active uplift'], ['#ffdb3d', 'Volcanic deposits']]
const moistureKey = [['#bd4a25', 'Dry · 0'], ['#f5b047', '0.25'], ['#ece8a1', '0.5'], ['#60c882', '0.75'], ['#087061', 'Wet · 1']]

export const layerKeys = [
  [],
  [['#28649a', 'Ocean'], ['#57a268', 'Sea level'], ['#dbbf71', '1 km'], ['#bd6339', '2.5 km'], ['#fff', '5 km+']],
  [],
  [['#315f8a', 'Oceanic'], ['#e3a459', 'Continental']],
  [['#38ceff', 'Sinking'], ['#71787c', 'Stable'], ['#ed502a', 'Uplift'], ['#ffe793', 'High uplift']],
  [['#3892ac', 'Tributary'], ['#8eeeff', 'Major channel'], ['#307acf', 'Lake']],
  ['#dfc483', '#ac87d1', '#dc7144', '#61c5b5', '#a4b8d7', '#dd93a8'].map((color, i) => [color, rockTypes[i]]),
  [['#9bedff', 'Ice'], ['#d181fa', 'Weathering'], ['#3399ee', 'Rivers'], ['#efb849', 'Deposits']],
  [['#23846a', '0 m'], ['#a4d75a', '60 m'], ['#e7b450', '200 m'], ['#d96139', '500 m'], ['#fff1e0', '1 km+']],
  originsKey,
  moistureKey,
  ...societyKeys,
]

const overlays = `${iceGLSL}
// Show settlement density across cube seams until the street plan takes over.
uniform samplerCube urban;
uniform bool showTowns;
vec3 settlements(vec3 c,vec3 p,float daylight,float grain,float amount){
  if(!showTowns)return c;
  float density=textureLod(urban,p,0.).r*amount;
  vec3 town=mix(vec3(1.,.58,.22),vec3(.69,.61,.49),smoothstep(-.13,.14,daylight));
  return mix(c,town,clamp(density*(.84+.4*grain),0.,1.));
}

vec3 elevationColor(float h){
  if(h<0.)return mix(vec3(.055,.105,.27),vec3(.28,.74,.85),smoothstep(-5600.,0.,h));
  vec3 low=mix(vec3(.15,.39,.255),vec3(.855,.786,.45),smoothstep(0.,1200.,h));
  vec3 high=mix(vec3(.69,.35,.187),vec3(1.),smoothstep(2550.,5300.,h));
  return mix(low,high,smoothstep(1150.,2600.,h));
}

// Both the orbital and close terrain passes use the same generation fields.
vec3 layerColor(vec3 p,float h,float level,float lake,float channel){
  vec4 terrain=texture(relief,p);
  vec4 geo=texture(geology,p);
  vec4 id=texture(ids,p);
  vec4 change=texture(processes,p);
  vec3 c;
  if(layer==1){
    c=elevationColor(h);
  }else if(layer==2){
    float hue=id.x*2.399963;
    c=.56+.32*cos(hue+vec3(0.,2.0944,4.1888));
    c*=level>0.?1.13:.77;
  }else if(layer==3){
    c=mix(vec3(.094,.29,.45),vec3(.89,.638,.35),terrain.z);
  }else if(layer==4){
    vec3 idle=level<0.?vec3(.10,.15,.22):vec3(.275,.31,.32);
    vec3 rise=mix(vec3(.9,.273,.14),vec3(1.,.925,.57),smoothstep(750.,4300.,geo.x));
    c=mix(idle,geo.x>0.?rise:vec3(.17,.79,1.),smoothstep(0.,geo.x>0.?1700.:1350.,abs(geo.x)));
  }else if(layer==5){
    c=h>0.?mix(vec3(.23,.30,.31),vec3(.84,.72,.47),smoothstep(0.,2400.,h)):vec3(.034,.091,.147);
    if(h>0.)c=mix(c,vec3(.23,.85,1.),channel);
    c=mix(c,vec3(.19,.48,.81),lake);
  }else if(layer==6){
    c=id.w<.5?vec3(.875,.77,.514):id.w<1.5?vec3(.675,.53,.82):
      id.w<2.5?vec3(.86,.443,.267):id.w<3.5?vec3(.38,.77,.71):
      id.w<4.5?vec3(.64,.72,.84):vec3(.867,.576,.66);
    if(level<0.)c=vec3(.05,.12,.19);
  }else if(layer==7){
    vec3 rock=level<0.?vec3(.04,.09,.16):vec3(.24,.25,.26);
    vec3 water=change.w>0.?vec3(.2,.6,.93):vec3(.94,.72,.29);
    vec3 ice=vec3(.61,.93,1.),joint=vec3(.82,.51,.98);
    float cut=max(change.y,change.z);
    vec3 agent=cut>abs(change.w)?(change.y>change.z?ice:joint):water;
    c=mix(rock,agent,smoothstep(.0,1.,sqrt(max(cut,abs(change.w))/60.)));
  }else if(layer==8){
    float m=change.x;
    c=mix(vec3(.137,.52,.416),vec3(.644,.844,.35),smoothstep(0.,60.,m));
    c=mix(c,vec3(.906,.706,.31),smoothstep(60.,200.,m));
    c=mix(c,vec3(.85,.38,.225),smoothstep(200.,500.,m));
    c=mix(c,vec3(1.,.945,.88),smoothstep(500.,1000.,m));
    if(h<0. || lake>.5)c=vec3(.05,.12,.19);
  }else if(layer==9){
    vec2 rock=texture(origins,p).xy;
    c=level<0.?vec3(.04,.1,.17):vec3(.26,.32,.36);
    c=mix(c,vec3(.72,.49,.98),smoothstep(0.,900.,rock.x));
    c=mix(c,vec3(.95,.36,.19),smoothstep(0.,1300.,geo.x-rock.y));
    c=mix(c,vec3(1.,.86,.24),smoothstep(0.,530.,rock.y));
  }else{
    // Keep snow-covered land on the moisture scale. Blue marks water.
    float m=terrain.w*4.;
    c=mix(vec3(.74,.29,.145),vec3(.96,.69,.28),clamp(m,0.,1.));
    c=mix(c,vec3(.925,.91,.63),clamp(m-1.,0.,1.));
    c=mix(c,vec3(.375,.785,.51),clamp(m-2.,0.,1.));
    c=mix(c,vec3(.03,.44,.38),clamp(m-3.,0.,1.));
    if(level<0. || lake>.5){
      c=iceCover(p,max(0.,level))>=.5?vec3(.51,.73,.92):vec3(.05,.13,.24);
    }
  }
  return c;
}

vec3 lines(vec3 c,vec3 p,float px){
  if(grid){
    vec2 gridPos=vec2(atan(p.x,p.z),asin(clamp(p.y,-1.,1.)))*(6./3.14159265);
    vec2 line=abs(fract(gridPos+.5)-.5)/max(fwidth(gridPos),vec2(.0001));
    c=mix(c,vec3(.78,.91,1.),.31*(1.-smoothstep(.0,1.1,min(line.x,line.y))));
  }
  if(faults){
    // Interpolate signed distances only in the contact band. Farther away,
    // a change of nearest neighbor can also flip the sign.
    vec4 geo=texture(geology,p);
    vec4 id=texture(ids,p);
    float dist=geo.z <= 1.65 ? abs(geo.w) : geo.z;
    dist/=max(px*.001,.00028);
    vec3 stroke=id.y<3.5?vec3(1.,.33,.23):id.y<5.5?vec3(.20,.95,1.):vec3(1.,.82,.22);
    c=mix(c,vec3(.025,.038,.06),.84*(1.-smoothstep(1.3,2.7,dist)));
    c=mix(c,stroke,1.-smoothstep(.73,1.61,dist));
  }
  return c;
}`

// The six faces share edge vertices. Each row is a strip, so the GPU
// generates the sphere directly from the same cubemaps used by the maps.
const vertex = `#version 300 es
precision highp samplerCube;
uniform samplerCube relief, geology;
uniform mat3 frame;
uniform vec2 viewport, pixelShift;
uniform float scale, displacement;
uniform int n;
uniform bool globe;
out vec3 direction;
${regionalGLSL}
void main(){
  if(!globe){
    gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
    return;
  }
  int face=gl_InstanceID/n;
  float u=float(gl_VertexID/2)*2./float(n)-1.;
  float v=float(gl_InstanceID%n+(gl_VertexID%2))*2./float(n)-1.;
  direction=normalize(face==0?vec3(1,-v,-u):face==1?vec3(-1,-v,u):
    face==2?vec3(u,1,v):face==3?vec3(u,-1,-v):
    face==4?vec3(u,-v,1):vec3(-u,-v,-1));
  vec2 bed=terrainAt(direction,false).xy;
  float height=bed.x+max(0.,bed.y);
  vec3 pos=(direction*frame)*(1.+max(0.,height)*displacement);
  gl_Position=vec4((pos.xy*scale+pixelShift)*2./viewport,-pos.z*.9,1.);
}`

const fragment = `#version 300 es
precision highp float;
precision highp int;
precision highp samplerCube;
uniform samplerCube relief, geology, ids, processes, origins, people, resources;
uniform highp sampler2D streets, streams;
uniform highp sampler3D grainField;
uniform vec4 chart;
uniform float chartWidth, riverWidth, detail;
uniform float generation;
uniform vec3 sun;
uniform bool cycle;
uniform mat3 frame;
uniform vec2 viewport;
uniform float scale;
uniform int layer, stage;
uniform bool faults, grid, globe, halo, picking;
in vec3 direction;
out vec4 color;

float hash(vec3 p){
  p=fract(p*vec3(.1031,.1030,.0973));
  p+=dot(p,p.yxz+33.33);
  return fract((p.x+p.y)*p.z);
}
float noise(vec3 p){
  vec3 q=floor(p),u=fract(p);
  u=u*u*(3.-2.*u);
  vec2 a=vec2(0.,1.);
  return mix(mix(mix(hash(q),hash(q+a.yxx),u.x),mix(hash(q+a.xyx),hash(q+a.yyx),u.x),u.y),
    mix(mix(hash(q+a.xxy),hash(q+a.yxy),u.x),mix(hash(q+a.xyy),hash(q+1.),u.x),u.y),u.z)-.5;
}
${latitudeGLSL}
vec3 surface(float h, float wet, float lat, float grain) {
  if(h<0.){
    // The deep seafloor is dimly visible through the water. Keep full
    // trench contrast for the elevation and tectonic maps.
    vec3 deep=mix(vec3(.022,.106,.206),vec3(.035,.18,.32),smoothstep(-3200.,-1550.,h));
    vec3 shelf=mix(vec3(.04,.275,.42),vec3(.23,.66,.68),smoothstep(-700.,0.,h));
    return mix(deep,shelf,smoothstep(-1700.,-15.,h))+.018*grain;
  }
  float m=wet+grain*.19;
  vec3 dry=mix(vec3(.82,.62,.39),vec3(.72,.67,.43),smoothstep(.0,.28,m));
  vec3 humid=mix(vec3(.32,.49,.26),vec3(.058,.258,.174),smoothstep(.4,.96,m));
  vec3 land=mix(dry,humid,smoothstep(.15,.55,m));
  float cold=h+latitudeCooling(lat)+430.*grain;
  land=mix(land,vec3(.56,.51,.39),smoothstep(1450.,3100.,cold));
  land=mix(land,vec3(.40,.37,.352),smoothstep(2000.,3400.,cold));
  land=mix(land,vec3(.85,.89,.93),smoothstep(2930.,3390.,cold));
  return mix(vec3(.78,.765,.535),land,smoothstep(0.,55.,h))+.088*grain;
}
${overlays}
${regionalGLSL}
// Match the survey's seeded headlands and coves as they become resolvable.
vec3 octave(vec3 q){
  vec3 t=fract(q);
  return 2.*textureLod(grainField,(floor(q)+t*t*(3.-2.*t)+.5)/64.,0.).xyz-1.;
}
vec2 coastBed(vec3 p, float reliefMetres){
  float blend=1.-smoothstep(18000.,85000.,riverWidth);
  mat3 twist=mat3(0.,.8,.6,-.8,.36,-.48,-.6,-.48,.64);
  vec3 q=twist*(p*${radiusM}.);
  vec3 hill=octave(q/1100.);
  vec3 spur=octave(twist*q/390.+hill*.33);
  vec3 ledge=octave(q/132.+spur*.47);
  float inlet=textureLod(inlets,p,0.).x;
  float warp=(1.-.7*smoothstep(500.,2500.,reliefMetres))*(1.-smoothstep(.25,.5,inlet));
  vec3 site=p+(152.*hill+57.*spur+15.*ledge)*warp*blend/${radiusM}.;
  vec2 bed=terrainAt(site,true).xy;
  bed.x+=(4.*ledge.z+1.6*spur.x)*(1.-smoothstep(10.,260.,abs(bed.x)))*blend;
  return bed;
}
float territory(vec3 p){
  vec4 data=texture(people,p);
  if(data.y>generation)return 0.;
  if(layer==14)return data.z;
  vec4 market=texture(resources,p);
  if(generation<${statehood}. || generation<market.w)return 0.;
  return generation<${independence}.?market.z:data.x;
}
vec3 societyColor(vec3 p,float h,float lake){
  vec4 data=texture(people,p);
  vec3 land=vec3(.195,.242,.268);
  vec3 water=mix(vec3(.026,.079,.14),vec3(.08,.22,.29),smoothstep(-2300.,20.,h));
  vec3 c=land;
  vec4 oreData=texture(resources,p);
  if(layer==11 || layer==14){
    float id=territory(p);
    vec2 next=vec2(territory(p+dFdx(p)),territory(p+dFdy(p)));
    if(id>0.){
      c=.57+.25*cos(id*2.399963+vec3(0.,2.0944,4.1888));
      if(next.x!=id || next.y!=id)c*=.54;
    }
  }else if(layer==13 && data.y>0. && data.y<=generation){
    c=mix(vec3(.34,.74,.67),vec3(1.,.93,.63),1.-smoothstep(0.,12.,generation-data.y));
  }else if(layer==15){
    c=mix(vec3(.53,.345,.26),vec3(.83,.78,.50),smoothstep(0.,.5,oreData.g));
    c=mix(c,vec3(.30,.715,.46),smoothstep(.5,1.,oreData.g));
  }else if(layer==16){
    vec2 mine=vec2(data.w,oreData.r);
    if(mine.x>0.){
      vec3 ore=mine.x<1.5?vec3(.93,.53,.35):mine.x<2.5?vec3(.70,.63,.93):vec3(.28,.87,.79);
      c=mix(land,ore,.34+mine.y*.66);
    }
  }else if(layer==12 || layer==17){
    c=mix(land,vec3(.19,.35,.29),oreData.g);
  }
  return h<0. || lake>.5 ? water : c;
}
float ground(vec3 p){
  if(stage==0)return terrainAt(p,false).x;
  float h=texture(geology,p).y;
  if(stage>=2)h+=texture(geology,p).x;
  if(stage>=3)h-=texture(processes,p).z;
  if(stage>=4)h-=texture(processes,p).y;
  return h;
}
void main(){
  vec2 uv=(gl_FragCoord.xy-viewport*.5)/scale;
  float r=length(uv);
  float light=dot(sun.xy,uv);
  float aa=.8/scale;
  if(halo || (!globe && r>1.+aa)){
    float d=min(0.,1.-r);
    float glow=exp(d*65.)*.55+exp(d*13.)*.07;
    float brightness=cycle?.09+smoothstep(-.12,.34,light):.71+.49*light;
    color=vec4(vec3(.2,.52,.9),glow*brightness);
    return;
  }
  vec3 normal=globe ? normalize(direction)*frame : vec3(uv,sqrt(max(0.,1.-r*r)));
  vec3 p=frame*normal;
  float z=max(0.,normal.z);
  if(picking){
    vec2 angles=vec2(atan(p.x,p.z),asin(clamp(p.y,-1.,1.))*2.);
    vec2 encoded=floor((angles/6.28318530718+.5)*65534.+.5);
    color=vec4(floor(encoded/256.),mod(encoded,256.))/255.;
    return;
  }
  vec4 terrain=texture(relief,p);
  vec4 change=texture(processes,p);
  bool before=stage>0;
  vec2 bed=riverWidth>0.?coastBed(p,change.x):terrainAt(p,false).xy;
  float h=before?ground(p):bed.x;
  float lake=before?0.:smoothstep(0.,2.,bed.y);
  if(riverWidth>0.){
    float edge=max(.002,.65*fwidth(bed.y));
    lake=mix(smoothstep(-edge,edge,bed.y),lake,smoothstep(22000.,85000.,riverWidth));
  }
  float level=h+(before?0.:max(0.,bed.y));
  float footprint=max(length(dFdx(p)),length(dFdy(p)));
  vec3 weight=1.-smoothstep(vec3(.4),vec3(1.6),footprint*vec3(197.,457.,1109.));
  float fine=weight.x*noise(197.*p)+.54*weight.y*noise(457.*p)+.30*weight.z*noise(1109.*p);
  // Shading detail only. No extra mountains or changes to the waterline.
  float rugged=before?.25:.32*smoothstep(20.,220.,change.x)+.68*smoothstep(200.,1000.,change.x);
  float px=${radius}.0/scale;
  // Measure slope over a fixed ground distance at close zoom. Derivatives
  // of individual bilinear texels would draw the cubemap grid as cliffs.
  float span=max(.7,px*.5);
  vec3 east=frame[0]*(span/${radius}.0),north=frame[1]*(span/${radius}.0);
  vec2 slope=vec2(ground(p+east)-ground(p-east),ground(p+north)-ground(p-north))/(2000.*span);
  slope+=vec2(dFdx(fine),dFdy(fine))*(h<0.?10.:mix(2.,108.,rugged))/(1000.*px);
  float contrast=layer==0?1.:.6;
  float gain=h<0.?.86:mix(3.8,2.7,rugged);
  if(h<0. && layer==0) gain=.24*smoothstep(-3200.,-300.,h);
  float reliefLight=dot(normalize(vec3(-slope*gain,1.)),sun);
  float shade=1.+contrast*(reliefLight-sun.z)*(.39+.40*z);
  float sunlit=dot(normal,sun);
  vec3 c;
  if(layer==0){
    float coast=max(.01,.65*fwidth(h));
    float grain=fine*mix(.38,1.,rugged);
    c=mix(surface(min(-.001,h),terrain.w,abs(p.y),grain),
          surface(max(0.,h),terrain.w,abs(p.y),grain),smoothstep(-coast,coast,h));
    if(riverWidth>0. && level>0.){
      // Smaller bands of the same seeded field resolve woodland and clearings.
      vec3 site=p*${radiusM}.;
      float metres=1000.*px;
      vec3 grove=octave(site/114.);
      vec3 crown=octave(site/28.+grove*.68);
      float cover=smoothstep(-.32,.42,grove.x+.52*crown.z);
      float leaf=octave(site/6.+crown*.53).y*(1.-smoothstep(3.,10.,metres));
      float textureLight=.055*grove.y+.055*crown.x+.078*leaf;
      c*=1.+textureLight*(1.-smoothstep(16.,65.,metres));
      float green=smoothstep(.22,.62,terrain.w)*(1.-smoothstep(1650.,2700.,h+latitudeCooling(abs(p.y))));
      c+=vec3(.049,.046,.014)*cover*green*smoothstep(12.,60.,h)*(1.-smoothstep(40.,90.,metres));
    }
    if(level<0.)c+=vec3(.07,.1,.125)*pow(max(0.,dot(normal,normalize(sun+vec3(0,0,1)))),29.);
    if(!before && (level<0. || lake>0.)){
      // Ice hides both the seafloor relief and the sun's reflection.
      float cover=iceCover(p,max(0.,level));
      float mask=cover>=.5 && level<0.?1.:lake;
      vec3 water=cover>=.5?iceColor(p,cover):vec3(.05,.29,.41)+.07*(1.-smoothstep(0.,180.,bed.y));
      c=mix(c,water,mask);
      shade=mix(shade,1.,mask);
    }
  }else{
    c=layer>=11?societyColor(p,h,lake):layerColor(p,h,level,lake,.78*smoothstep(0.,5.,texture(ids,p).z)*float(riverWidth==0.));
    if(layer==10 && (level<0. || lake>.5))shade=1.;
  }
  c*=shade*mix(.84+.29*sunlit,.94+.15*sunlit,layer==0?0.:1.);
  if(layer>0){
    float shore=1.-smoothstep(0.,1.1,abs(level)/max(1.,fwidth(level)));
    c=mix(c,vec3(.95,.99,.96),.55*shore);
  }
  c=lines(c,p,px*1000.);
  vec3 air=vec3(.33,.64,.98)*(.75+.33*light);
  c=mix(c,air,pow(1.-z,3.)*(layer==0?.93:.5));
  c+=vec3(.10,.19,.28)*pow(1.-z,1.8);
  if(cycle){
    float twilight=smoothstep(-.16,.19,sunlit);
    c*=mix(vec3(.18,.24,.39),vec3(1.),twilight);
    c+=vec3(.18,.057,.013)*exp(-abs(sunlit)*13.);
  }
  if(level>0. && lake<.5)c=settlements(c,p,sunlit,fine,z*(1.-detail));
  // Use the disc coordinates directly. At street scale subtracting two
  // planet positions in the shader would lose the low bits of the offset.
  vec2 metres=uv*${radiusM}.;
  if(riverWidth>0.){
    float bank=texture(streams,metres/riverWidth+.5).r-.5;
    float edge=max(.004,.6*fwidth(bank));
    float river=smoothstep(-edge,edge,bank)*smoothstep(-1.6,.1,h);
    float day=smoothstep(-.13,.14,sunlit);
    c=mix(c,layer==5?vec3(.23,.85,1.):mix(vec3(.045,.15,.23),vec3(.11,.47,.59),day),river);
  }
  if(chartWidth>0.){
    vec2 q=mat2(chart.z,chart.w,chart.w,-chart.z)*metres*(1.+r*r/6.)+chart.xy;
    vec4 ink=texture(streets,q/chartWidth+.5);
    c=c*(1.-ink.a)+ink.rgb;
  }
  color=vec4(c,globe?1.:1.-.6*smoothstep(1.-aa,1.+aa,r));
}`

function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const program = gl.createProgram()!
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader)!)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program)!)
  return program
}

export type View = {
  chart?: import('./surfaceMap.ts').Chart
  surface?: boolean
  frame: number[], scale: number, layer: number, faults: boolean, stage: number, grid: boolean,
  displacement: number, moving: boolean, generation?: number, sun?: Vector, spin?: number[]
}

export function globe(canvas: HTMLCanvasElement, survey?: typeof landscape) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: true })
  if (!gl) throw Error('Enable WebGL 2 to explore the planet.')
  // Resolving multisampled IDs at a silhouette would decode a different location.
  // Keep the displayed frame intact and rasterize just the pointer sample here.
  const target = survey && gl.createFramebuffer()
  if (target) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    for (const [attachment, format] of [[gl.COLOR_ATTACHMENT0, gl.RGBA8], [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24]]) {
      const buffer = gl.createRenderbuffer()
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer)
      gl.renderbufferStorage(gl.RENDERBUFFER, format, 1, 1)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }
  const sample = (x: number, y: number, draw: () => void) => {
    const pixel = new Uint8Array(4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, target!)
    gl.viewport(-Math.floor(x), Math.floor(y) + 1 - canvas.height, canvas.width, canvas.height)
    gl.clearColor(1,1,1,1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.disable(gl.DITHER)
    draw()
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, canvas.width, canvas.height)
    return pixel
  }
  const program = compile(gl,vertex,fragment)
  gl.useProgram(program)
  const uniform = (name: string) => gl.getUniformLocation(program, name)
  const units = ['relief', 'geology', 'ids', 'processes', 'origins', 'inlets', 'people', 'resources', 'urban'].map((name, i) => {
    // The local terrain uses units 4 through 8 and 13.
    const unit = name === 'urban' ? 14 : i < 4 ? i : i + 5
    const texture = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture)
    const filter = name === 'ids' || name === 'people' || name === 'resources' ? gl.NEAREST : gl.LINEAR
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, filter)
    gl.uniform1i(uniform(name), unit)
    return unit
  })
  // Only the standalone geology viewer supplies the perspective renderer.
  let local: ReturnType<typeof landscape> | undefined
  let map: ReturnType<typeof surfaceMap> | undefined
  const side = 1536
  let channels: Uint8Array<ArrayBuffer> | undefined
  for (const [unit, name] of [[5, 'streams'], [13, 'streets']] as const) {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, unit === 5 ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.uniform1i(uniform(name), unit)
  }
  gl.uniform1i(uniform('grainField'), 6)
  if (!survey) {
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_3D, gl.createTexture())
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  }
  let planet: Planet
  let streams: Int32Array
  const sphere = (n = planet.grid.size) => {
    gl.enable(gl.DEPTH_TEST)
    gl.enable(gl.CULL_FACE)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.uniform1i(uniform('n'), n)
    gl.uniform1i(uniform('globe'), 1)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (n + 1) * 2, n * 6)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.DEPTH_TEST)
  }
  return {
    upload(world: Planet, main: Int32Array) {
      map = undefined
      planet = world
      streams = main
      gl.useProgram(program)
      gl.uniform1ui(uniform('terrainSeed'), world.seed)
      local?.upload(world, main)
      const { grid: { size }, height, base, crust, moisture, distance, uplift, flow, plate, kind } = world
      if (!survey) {
        gl.activeTexture(gl.TEXTURE6)
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 64, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, planetFields(world).grain)
      }
      const { depth, level, weight, inlets } = survey ? lakeFields(world) : planetFields(world)
      const society = civilisation(world)
      const count = size * size
      const data = new Float32Array(count * 4)
      const urban = new Uint8Array(count)
      const ice = new Uint8Array(count * 2)
      for (const unit of units) {
        gl.activeTexture(gl.TEXTURE0 + unit)
        for (let face = 0; face < 6; face++) {
          if (unit === 10) {
            for (let j = 0; j < count; j++) {
              ice[2 * j] = inlets[face * count + j]
              ice[2 * j + 1] = world.glacier[face * count + j]
            }
            gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, gl.RG8,
              size, size, 0, gl.RG, gl.UNSIGNED_BYTE, ice)
            continue
          }
          if (unit === 14) {
            for (let j = 0; j < count; j++) {
              const i = face * count + j
              const town = society.towns[society.market[i]]
              let density = 0
              if (town?.population) {
                const r = townRadius(town.population)
                const d = 1000 * reachLength(world.grid, i, town.cell)
                density = Math.min(1, r / 1600) * Math.max(0, 1 - d / (r + 850))
              }
              urban[j] = 255 * density
            }
            gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, gl.R8,
              size, size, 0, gl.RED, gl.UNSIGNED_BYTE, urban)
            continue
          }
          for (let j = 0; j < count; j++) {
            const i = face * count + j, k = 4 * j
            if (unit === 0) {
              data[k] = height[i]
              data[k + 1] = depth[i]
              data[k + 2] = crust[i]
              data[k + 3] = moisture[i]
            } else if (unit === 1) {
              data[k] = uplift[i]
              data[k + 1] = base[i]
              data[k + 2] = Math.min(60, distance[i])
              data[k + 3] = (plate[i] < world.other[i] ? 1 : -1) * Math.min(6, distance[i])
            } else if (unit === 2) {
              data[k] = plate[i]
              data[k + 1] = kind[i]
              data[k + 2] = Math.log2(Math.max(1, flow[i] / 10))
              data[k + 3] = world.bedrock[i]
            } else if (unit === 3) {
              data[k] = world.relief[i]
              data[k + 1] = world.glacial[i]
              data[k + 2] = world.weathering[i]
              data[k + 3] = world.erosion[i] - world.deposition[i]
            } else if (unit === 11 || unit === 12) {
              // Shorelines interpolate through cell edges. Extend the nearest
              // land colour into the water ring to avoid dark square gaps.
              let j = i
              if (height[i] <= 0 || world.lakeDepth[i]) {
                for (let d = 0; d < 8; d++) {
                  const n = world.grid.neighbors[8*i+d]
                  if (height[n] > 0 && !world.lakeDepth[n]) { j = n; break }
                }
              }
              if (unit === 11) {
                data[k] = society.owner[j]+1
                data[k+1] = society.arrival[j]
                data[k+2] = society.culture[j]
                data[k+3] = society.mineral[i]
              } else {
                const town = society.towns[society.market[j]]
                data[k] = society.grade[i]
                data[k+1] = society.fertility[i]
                data[k+2] = town ? town.firstCountry + 1 : 0
                data[k+3] = Math.max(society.surveyed[j], town?.founded ?? 0)
              }
            } else {
              data[k] = world.ancient[i]
              data[k + 1] = world.volcanism[i]
              data[k + 2] = level[i]
              data[k + 3] = weight[i]
            }
          }
          gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, gl.RGBA16F,
            size, size, 0, gl.RGBA, gl.FLOAT, data)
        }
      }
    },
    pick(x: number, y: number) {
      return local?.pick(x, y)
    },
    // At the limb a mountain may hide an entire valley. Read the direction
    // from the frontmost triangle, including peaks above the sea-level disc.
    pickGlobe(x: number, y: number): Vector | undefined {
      const px = Math.floor(x), py = gl.drawingBufferHeight - 1 - Math.floor(y)
      gl.useProgram(program)
      // Sample at the exact pointer, independent of pixel density.
      gl.uniform2f(uniform('pixelShift'), px + .5 - x, py + .5 - (gl.drawingBufferHeight - y))
      gl.uniform1i(uniform('picking'), 1)
      const pixel = sample(x, y, sphere)
      gl.uniform2f(uniform('pixelShift'), 0, 0)
      gl.uniform1i(uniform('picking'), 0)
      if (pixel.every(v => v === 255)) return
      const angle = (axis: number) => ((256 * pixel[axis] + pixel[axis + 2]) / 65534 - .5) * Math.PI
      const lon = 2 * angle(0), lat = angle(1)
      return [Math.sin(lon) * Math.cos(lat), Math.sin(lat), Math.cos(lon) * Math.cos(lat)]
    },
    draw(view: View, close?: CloseView) {
      if (close && survey) {
        if (!local) {
          local = survey(gl, compile, overlays, sample)
          local.upload(planet, streams)
        }
        if (close.opacity === 1) return local.draw(view, close)
      }
      gl.useProgram(program)
      gl.viewport(0, 0, canvas.width, canvas.height)
      const pixels = Math.max(canvas.width, canvas.height)
      const span = pixels * radiusM / view.scale
      const sheet = !survey && view.surface && span <= regionalSpan
        ? (map ??= surfaceMap(true))(planet, view.frame, span, 0, view.moving, view.chart, view.sun, canvas) : undefined
      gl.uniform1f(uniform('chartWidth'), sheet?.width ?? 0)
      gl.uniform1f(uniform('detail'), sheet?.detail ?? 0)
      if (sheet) {
        gl.uniform4fv(uniform('chart'), sheet.transform)
        if (sheet.repaint) {
          gl.activeTexture(gl.TEXTURE13)
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet.canvas)
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
          gl.generateMipmap(gl.TEXTURE_2D)
        }
      }
      const width = sheet || (!survey && view.layer === 5 && span <= regionalSpan) ? Math.max(640, span) : 0
      gl.uniform1f(uniform('riverWidth'), width)
      if (width) {
        channels ??= new Uint8Array(side * side)
        planetFields(planet).raster(view.frame, width, side, channels, .85, 'banks')
        gl.activeTexture(gl.TEXTURE5)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, side, side, 0, gl.RED, gl.UNSIGNED_BYTE, channels)
      }
      gl.uniform2f(uniform('viewport'), canvas.width, canvas.height)
      gl.uniform1f(uniform('scale'), view.scale)
      gl.uniformMatrix3fv(uniform('frame'), false, view.frame)
      gl.uniform1i(uniform('showTowns'), Number(!!view.surface))
      gl.uniform1i(uniform('cycle'), Number(!!view.sun))
      gl.uniform3fv(uniform('sun'), view.sun ?? [-.509, .518, .688])
      gl.uniform1i(uniform('layer'), view.layer)
      gl.uniform1f(uniform('generation'), view.generation ?? generations)
      gl.uniform1i(uniform('faults'), Number(view.faults))
      gl.uniform1i(uniform('grid'), Number(view.grid))
      gl.uniform1i(uniform('stage'), view.stage)
      gl.uniform1f(uniform('displacement'), view.displacement)
      gl.uniform1i(uniform('globe'), 0)
      if (view.displacement) {
        if (view.scale < Math.hypot(canvas.width, canvas.height) / 2) {
          gl.uniform1i(uniform('halo'), 1)
          gl.drawArrays(gl.TRIANGLES, 0, 3)
          gl.uniform1i(uniform('halo'), 0)
        }
        sphere()
      } else gl.drawArrays(gl.TRIANGLES, 0, 3)
      return close ? local?.draw(view, close) : sheet?.places
    },
  }
}

export { orientation, unproject } from './planetCamera.ts'
