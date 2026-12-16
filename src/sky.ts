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
