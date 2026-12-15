type Compiler = (gl: WebGL2RenderingContext, vertex: string, fragment: string) => WebGLProgram

// Each latitude ring has its own longitude count to keep sample spacing
// near eight metres. A site keeps its jitter and species when the view moves.
export function groundCover(gl: WebGL2RenderingContext, compile: Compiler, shared: string) {
  const program = compile(gl, `#version 300 es
${shared}
uniform int columns, stride;
out vec3 localPoint, tint, crown;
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

void main(){
  gl_Position=vec4(2.,2.,2.,1.);
  const float tau=6.28318530718;
  ivec2 index=ivec2(gl_InstanceID%columns,gl_InstanceID/columns)-columns/2;
  float stepAngle=8./R;
  float lat0=atan(frame[2].y,length(frame[2].xz));
  // Nearby candidates are grouped in powers of two. At distance, retain
  // one jittered site in each group instead of an obvious regular grid.
  int rowGroup=(int(round(lat0/(stepAngle*float(stride))))+index.y)*stride;
  int rowPick=int(hash(uint(rowGroup>>4)));
  int row=rowGroup+(rowPick&(stride-1));
  float lat=float(row)*stepAngle;
  if(abs(lat)>1.570796)return;
  int count=max(1,int(round(tau*cos(lat)/stepAngle)));
  float center=atan(frame[2].x,frame[2].z)*float(count)/tau;
  int col=(int(round(center/float(stride)))+index.x)*stride;
  int colPick=int(hash(uint(col>>4)+uint(row)*0x9e3779b1u));
  col+=colPick&(stride-1);
  bool thin=(((row^rowPick)|(col^colPick))&stride)!=0;
  if(abs(float(col)-center)>=.5*float(count))return;
  col=(col+count)%count;
  uint key=hash(uint(row)*0x9e3779b1u+uint(col));
  vec4 a=traits(key), b=traits(key+1u);
  lat+=(a.x-.5)*stepAngle*.92;
  float lon=tau*(float(col)+(a.y-.5)*.92)/float(count);
  vec3 p=vec3(sin(lon)*cos(lat),sin(lat),cos(lon)*cos(lat));
  vec2 xy=(p*frame).xy*R;
  float reach=tilt>0.?max(.94*span,210.):.50*span;
  float range=max(abs(xy.x),abs(xy.y))/reach;
  if(range>1.)return;
  vec2 node=nodeAt(xy);
  vec2 uv=(node+.5)/float(side);
  if(textureLod(groundMap,uv,0.).a>.03)return;
  vec3 ground=floorAt(node);
  float h=ground.z, grade=length(ground.xy);
  if(h<.35 || grade>.88)return;
  vec4 site=textureLod(materialMap,uv,0.);
  vec4 grove=field(twist*(R*p)/64.);
  float cold=h+4500.*pow(abs(p.y),3.);
  float rain=site.b+grove.x*.25+grove.y*.13;
  float cover=.8*smoothstep(.39,.84,rain)*(1.-smoothstep(1850.,2800.,cold))
    *(1.-smoothstep(.28,.72,grade))*smoothstep(.35,5.,h);
  bool tree=a.z<cover;
  if(!tree && (cold>3350. || a.w>.053+.21*grade+.11*site.a || span>950.))return;
  bool broad=cold<1050.+540.*grove.w+340.*b.x;
  float size=tree ? (5.+b.z*11.+cover*3.) : .32+1.65*b.z*b.z;
  if(!tree)size*=1.-smoothstep(510.,950.,span);
  if(tilt>0.)size*=1.-smoothstep(.72,1.,range);
  size*=1.-smoothstep(2400.,5000.,span);
  // Decimate nested sample rings as the projected canopy gets smaller.
  if(thin)size*=1.-smoothstep(330.,460.,span/float(stride));
  if(size<.14)return;
  float aim;
  vec3 origin=eye(aim);
  if(tilt>0. && length(origin.xy-xy)<size*.42)return;
  int id=gl_VertexID;
  if(id<6){
    // Ground shadow under the crown, shifted away from the sun.
    int v=clamp(id-1,0,3);
    shadow=vec2(v%2,v/2)*2.-1.;
    vec2 shift=vec2(.8,-.6);
    vec2 base=xy+size*(shift*(.38+.77*shadow.x)+vec2(.6,.8)*shadow.y*(tree?.33:.85));
    localPoint=position(base,floorAt(nodeAt(base)).z+.085);
    kind=0;
    tint=vec3(.035,.045,.059);
  }else{
    // Five joined strips shape a narrow trunk and a faceted crown.
    // Repeated endpoints separate strips without additional draw calls.
    int band=(id-6)/14, v=clamp((id-6)%14-1,0,11);
    if(band>=5 && !tree)return;
    int ring=band+v%2, edge=(v/2)%5;
    float angle=tau*(.2*float(edge)+b.w);
    vec4 shape=traits(key+uint(edge)+3u);
    vec3 foliage=broad ? mix(vec3(.10,.255,.119),vec3(.36,.477,.139),b.y) :
      mix(vec3(.056,.178,.133),vec3(.194,.339,.20),b.y);
    float z,r;
    if(!tree){
      z=float[6](-.65,.03,.38,.63,.78,.85)[ring];
      r=float[6](.61,.91,.85,.58,.35,0.)[ring];
      kind=3;
      tint=mix(vec3(.29,.26,.23),vec3(.57,.53,.44),b.y);
    }else if(band<5){
      z=broad ? float[6](-.08,.38,.31,.60,.85,1.)[ring] : float[6](-.08,.30,.19,.59,.49,1.)[ring];
      r=broad ? float[6](.019,.012,.20,.31,.199,0.)[ring] : float[6](.018,.012,.195,.093,.149,0.)[ring];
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
      float extent=broad?.22:.125;
      vec2 outwards=vec2(cos(azimuth),sin(azimuth))*extent*scale;
      z=(broad?.38:.22)+.13*float(branch)+.12*shoot.y;
      z+=(float(ring)-1.)*scale*(broad?.19:.14);
      r=ring==1?extent*.75*scale:0.;
      kind=2;
      tint=foliage*(.81+.27*shoot.z);
      xy+=size*outwards*(ring==1?1.:.60);
    }
    vec2 radial=vec2(cos(angle),sin(angle))*r*(.78+.45*shape.x);
    vec2 lean=(b.xy-.5)*z*(tree?.13:.45);
    z+=(shape.y-.5)*r*.53;
    crown=vec3(radial,z-.58)*size;
    localPoint=position(xy+size*(radial+lean),h+size*z);
    shadow=vec2(0.);
  }
  gl_Position=project(localPoint,origin,aim);
  if(tilt==0.)gl_Position.z=-localPoint.z/32768.;
}`, `#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;
uniform sampler3D grain;
in vec3 localPoint, tint, crown;
in vec2 shadow;
flat in int kind;
out vec4 color;
void main(){
  if(kind==0){
    float alpha=.43*(1.-smoothstep(.0,1.,dot(shadow,shadow)));
    if(alpha<.02)discard;
    color=vec4(tint,alpha);
    return;
  }
  vec3 n=normalize(cross(dFdx(localPoint),dFdy(localPoint)));
  vec3 albedo=tint;
  if(kind==2){
    // Sample in crown space so clusters of foliage stay fixed to the
    // branches when panning. A thin canopy breaks up the silhouette.
    vec3 q=crown/64.+tint;
    vec3 leaves=textureLod(grain,q*1.6,0.).xyz+textureLod(grain,q*5.7,0.).xyz-1.;
    vec3 facing=normalize(vec3(crown.xy,crown.z*.58));
    if(leaves.z<-.63 || (leaves.z<-.15 && dot(n,facing)<.67)) discard;
    n=normalize(mix(n,facing,.65)+leaves*.52);
    albedo*=1.+.37*leaves.y+.18*leaves.z;
  }else{
    vec3 q=kind==1 ? vec3(crown.xy*32.,crown.z*2.) : crown*9.;
    vec3 fleck=textureLod(grain,q/64.,0.).xyz-.5;
    albedo*=1.+fleck.x*.45;
    n=normalize(n+fleck*.32);
  }
  float sun=max(0.,dot(n,normalize(vec3(-.8,.6,.81))));
  color=vec4(albedo*(vec3(.53,.585,.65)+sun*.72),1.);
}`)
  const columns = gl.getUniformLocation(program, 'columns')
  const stride = gl.getUniformLocation(program, 'stride')
  return {
    program,
    draw(span: number, tilt: number) {
      const step = 2 ** Math.max(0, Math.ceil(Math.log2(span / 460)))
      const reach = tilt ? Math.max(.94 * span, 210) : .50 * span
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
      const vertices = 6 + 14 * (span < 315 ? 11 : 5)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, vertices, width * width)
      gl.disable(gl.BLEND)
      if (!tilt) gl.disable(gl.DEPTH_TEST)
    },
  }
}
