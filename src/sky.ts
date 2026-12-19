// Surface colours are already display-referred. Keep a little blue skylight
// after dusk so a dark-adapted pilot can still distinguish terrain.
export const lighting = `
vec3 illumination(float altitude){
  float twilight=smoothstep(-.19,.075,altitude);
  vec3 ambient=mix(vec3(.18,.28,.46),vec3(.69,.65,.76),twilight);
  return mix(ambient,vec3(1.),smoothstep(.0,.32,altitude));
}
float daylight(float altitude){
  return smoothstep(-.009,.025,altitude);
}
vec3 sunlight(float altitude){
  return mix(vec3(1.,.34,.12),vec3(1.),smoothstep(-.02,.29,altitude))
    *daylight(altitude);
}
`

// Altitudes are sines above the observer's depressed sea horizon.
// The narrow amber band fades before the higher, pink afterglow.
export const atmosphere = `
vec3 atmosphere(float h,float altitude,float alignment,float elevation){
  float day=smoothstep(-.11,.24,altitude);
  float dusk=smoothstep(-.24,-.047,altitude)*(1.-smoothstep(.05,.34,altitude));
  float facing=max(0.,alignment);
  float aureole=pow(facing,6.);
  float thin=smoothstep(4500.,22000.,elevation);
  vec3 zenith=mix(vec3(.009,.019,.058),mix(vec3(.09,.38,.65),vec3(.025,.088,.22),thin),day);
  vec3 rim=mix(vec3(.093,.14,.233),vec3(.825,.878,.916),day);
  rim+=vec3(.32,.194,.083)*aureole*day;
  vec3 sky=mix(zenith,rim,exp(-3.85*h));
  if(dusk>0.){
    float warm=.23+.38*facing+.39*aureole;
    vec3 blue=mix(vec3(.026,.054,.15),vec3(.134,.31,.52),smoothstep(-.1,.12,altitude));
    vec3 violet=mix(vec3(.29,.284,.51),vec3(.93,.365,.36),warm);
    vec3 twilight=mix(blue,violet,exp(-5.*h));
    vec3 gold=mix(vec3(.42,.34,.52),vec3(1.21,.53,.105),warm);
    gold+=vec3(.32,.34,.16)*aureole*smoothstep(-.09,.075,altitude);
    twilight=mix(twilight,gold,exp(-12.*h));
    sky=mix(sky,twilight,dusk);
  }
  return sky;
}
`

// Work in inertial equatorial coordinates, so the sky follows sidereal time
// across chart changes. Project a sparse lattice onto the unit sphere.
export const celestial = `
uniform vec2 spin;
vec3 stars(vec3 planetRay,float visibility){
  vec3 p=planetRay;
  p.xz=mat2(spin.x,-spin.y,spin.y,spin.x)*p.xz;
  float belt=exp(-8.*abs(dot(p,vec3(.49,.46,-.74))));
  vec3 q=p*77.;
  float pixel=clamp(length(fwidth(q))*.63,.085,.23);
  vec3 cell=floor(q);
  vec3 hash=fract(cell*vec3(.1031,.1030,.0973));
  hash+=dot(hash,hash.yxz+33.33);
  hash=fract((hash.xxy+hash.yxx)*hash.zyx);
  vec3 jitter=fract(hash.yzx*17.53)-.5;
  vec3 delta=cell+.5+.42*jitter-q;
  float depth=dot(delta,p);
  vec3 lateral=delta-depth*p;
  float magnitude=smoothstep(.83-.21*belt,1.,hash.x)*(1.-smoothstep(.14,.31,abs(depth)));
  float d=dot(lateral,lateral)/(pixel*pixel);
  vec3 tint=mix(vec3(.64,.77,1.),vec3(1.,.83,.64),hash.y);
  return visibility*(belt*vec3(.043,.047,.07)+tint*magnitude*(.49+1.6*hash.z*hash.z)*exp(-d));
}
vec3 disc(float angle,float altitude){
  float edge=max(.0001,.55*fwidth(angle));
  vec3 tint=mix(vec3(1.,.56,.18),vec3(1.),smoothstep(.0,.10,altitude));
  return tint*(1.-smoothstep(.00465-edge,.00465+edge,angle));
}
`

// Rotate the seeded air mass around the planet, leaving the moisture supply
// fixed to windward slopes and rain shadows. Both precipitation and the
// density march use the same vertical column, independent of flight charts.
export const weather = `
uniform mat3 wind;
float humidity(vec3 q){
  float wet=textureLod(planetTerrain,q,0.).a;
  vec3 p=wind*q;
  float front=octave3(p*19.).g;
  float cell=octave3(p*73.).b;
  return .41+.32*(wet-.38)+.46*front+.23*cell;
}
float storm(float wet){
  return smoothstep(.62,.81,wet);
}
float precipitation(){
  return storm(humidity(planetFrame[2]))*(1.-smoothstep(2300.,3800.,eye.y));
}
`

export const clouds = weather + `
// Intersect the outer sphere first. Stop at opaque scenery or when the
// ray leaves the visible atmosphere. Height inside the shell is radial.
vec4 cloudBank(vec3 r,float limit,bool mirror){
  float radius=radiusM+eye.y;
  float b=radius*r.y;
  float det=b*b+(5000.-eye.y)*(radius+radiusM+5000.);
  if(det<=0.)return vec4(0.);
  float start=max(0.,-b-sqrt(det));
  float end=min(limit,-b+sqrt(det));
  float reach=23500.+max(0.,eye.y-5000.)*1.9;
  end=min(end,reach);
  float layer=b*b+(1200.-eye.y)*(radius+radiusM+1200.);
  if(eye.y<1200.)start=-b+sqrt(layer);
  else if(layer>0. && b<0. && -b+sqrt(layer)>end)end=min(end,-b-sqrt(layer));
  if(start>=end)return vec4(0.);
  vec3 ray=planetFrame*vec3(r.x,-r.z,r.y);
  vec3 source=planetFrame*vec3(sun.x,-sun.z,sun.y);
  vec3 origin3=planetFrame[2]*radius;
  float glare=max(0.,dot(r,sun));
  vec3 air=skyColor(r);
  vec3 lightStep=(wind*source)*.34;
  vec4 bank=vec4(0.);
  float t=start;
  // Shallow rays alias distant billows into horizontal bands. Cap the
  // stride, but keep filtering detail as the footprint grows. At 440 m
  // the full 60 steps still span the 23.5 km bank from inside the layer.
  for(int i=0;i<60 && t<end;i++){
    float footprint=(155.+.067*(t-start)+.022*start)*(mirror?2.:1.);
    float stride=min(end-t,min(footprint,mirror?660.:440.));
    float d=t+stride*.5;
    t+=stride;
    vec3 point=origin3+ray*d;
    float height=length(point)-radiusM;
    if(height<1250.)continue;
    vec3 q=normalize(point);
    float wet=humidity(q);
    float rain=storm(wet);
    float base=2250.-950.*smoothstep(.26,.76,wet);
    float cap=min(4900.,base+850.+2600.*smoothstep(.23,.89,wet));
    float h=(height-base)/(cap-base);
    if(h>0. && h<1.){
      // A sharp condensation level and rounded, turbulent tops. Sample
      // along the light direction for self-shadowing on the sunward edge.
      vec3 p=wind*point/1550.;
      float shape=octave3(p).r;
      float n=shape;
      if(footprint<550.){
        float fine=1.-smoothstep(180.,550.,footprint);
        n+=fine*(.46*octave3(p*2.7).g+.21*octave3(p*7.9).a);
      }
      float fill=wet-.47+.43*n*(1.-.55*rain)-.47*h*h-.32*(1.-smoothstep(.0,.13,h));
      float density=smoothstep(-.09,.28,fill)*smoothstep(0.,.05,h)*(1.-smoothstep(.78,1.,h));
      if(density>.001){
        float altitude=dot(q,source)+sqrt(2.*height/radiusM);
        float shade=octave3(p+lightStep).r;
        float direct=clamp(.42+.74*h+.77*(shape-shade)-.42*rain-.38*density,0.,1.);
        vec3 light=mix(vec3(.44,.55,.69),vec3(.71,.81,.94),h)*(1.-.27*rain);
        light*=illumination(altitude-.06);
        light+=sunlight(altitude)*vec3(.49,.39,.27)*(direct+.38*pow(glare,9.));
        light-=.74*max(vec3(0.),light-.94);
        float haze=1.-exp(-d*.000046);
        light=mix(light,air,haze);
        float opacity=1.-exp(-density*stride*.0037*(1.-smoothstep(reach*.48,reach,d)));
        bank+=(1.-bank.a)*vec4(light,1.)*opacity;
        if(bank.a>.994)break;
      }
    }
  }
  return bank;
}
`
