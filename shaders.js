// All GPU programs. The twenty effects are tagged [FX 1] ... [FX 20] so you can find each one.
// Two rules keep this fast: work that changes slowly is done once and looked up (the sky, the noise), and grainy effects take
// only a few samples, a different few each frame. The last pass adds the frames together, which removes the grain and smooths the edges.
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D; precision highp sampler2DArray; precision highp sampler2DShadow; precision highp sampler2DArrayShadow;
`;

// ---------- the sky, worked out once at load ----------
// [FX 14] Rayleigh scattering: air bends blue light far more than red (1/wavelength^4), so a short look up is blue
// and a long look along the horizon has lost its blue. Dust adds the pale glow round the sun (Mie scattering).
const AIR = `vec3 air(float h,float mu){
  const vec3 R=vec3(.049,.114,.278), M=vec3(.030,.040,.058);
  float air=1./(h+.075*exp(-h*7.)+.02);
  vec3 lit=exp(-(R+M)*mix(1.8,.6,smoothstep(0.,.45,h)));                                 // sunlight left after its own trip through the air
  float g=.74, pm=(1.-g*g)/pow(1.+g*g-2.*g*mu,1.5);
  vec3 c=lit*(R*.75*(1.+mu*mu)+M*min(pm,9.)*.42)/(R+M)*(1.-exp(-(R+M)*air))*1.34*vec3(.92,mix(.88,.92,smoothstep(.0,.6,h)),1.14);   // ozone takes out a little green
  return c+vec3(.13,.10,.075)*exp(-h*7.)+vec3(1.,.80,.52)*pow(max(mu,0.),90.)*.35; }
`;

// ---------- shared by every program that draws the world ----------
const COMMON = `
const float W=1024.;
uniform vec3 uSun,uCam,uLakeP; uniform float uTime,uRnd,uLB,uGB;                          // uLB and uGB: read textures a little sharper, because several frames are added up
uniform float uFX[20]; uniform int uSplitI; uniform float uSplitX;
uniform sampler2D tGeo,tMat,tSky; uniform sampler2DArray tDet,tDetL;                      // tDetL is the same detail as tDet, read in a cheaper way for the wide patterns
const vec3 SUN=vec3(1.,.85,.64)*4.5;
const vec3 AMB=vec3(.30,.46,.78)*.92;
const vec3 BOUNCE=vec3(.66,.36,.17)*.68;
const vec3 FLAT=vec3(.68,.285,.090);                                                     // the one plain orange everything starts from

// is effect i on for this pixel? (left of the compare line the chosen effect is off)
#ifdef VERT
float fx(int i){ return uFX[i]; }
#else
float fx(int i){ return (i==uSplitI && gl_FragCoord.x<uSplitX) ? 0. : uFX[i]; }
#endif
// a number that looks random, different for every pixel and every frame
float ign(vec2 p){ return fract(52.9829189*fract(dot(p+uRnd,vec2(.06711056,.00583715)))); }

vec3 sky(vec3 d){ float h=max(d.y,0.);
  if(fx(13)<.5) return mix(vec3(.62,.60,.56),vec3(.30,.36,.42),smoothstep(0.,.7,h));     // off: a plain painted gradient
  return textureLod(tSky,(vec2(sqrt(clamp(.5-.5*dot(d,uSun),0.,1.)),sqrt(h))*vec2(127.,63.)+.5)/vec2(128.,64.),0.).rgb; }
// what a shiny surface sees: sky above, sunlit sand below, blurrier as roughness rises
vec3 env(vec3 d,float r){
  float w=.03+r*.7, dune=r>.6?0.:(textureLod(tDetL,vec3(atan(d.z,d.x)*.6366,.3,0.),1.+r*5.).r-.4)*.16*(1.-r);
  vec3 gr=mix(vec3(.62,.33,.15),vec3(.22,.11,.055),clamp(-d.y*1.3,0.,1.))*1.15;
  return mix(gr,sky(normalize(vec3(d.x,abs(d.y)+r*.25,d.z))),smoothstep(-w,w,d.y-dune));
}
float far(float d){ return 1.-exp(-pow(d/1450.,1.5)); }                                   // how much of the view the air covers at this distance
vec3 haze(vec3 c,vec3 P){
  vec3 v=P-uCam; float d=length(v); v/=max(d,.001);
  return mix(c,sky(normalize(vec3(v.x,max(v.y,.015),v.z))),far(d));
}
// height of the dune shadow is swept across the map at load; a point below it is in the shade
float duneShade(float y,float top){ return smoothstep(0.,.55,y-top+.08); }
const float FOLD=1.75;
#ifdef ENVMAP
uniform vec3 uEP; uniform float uES;
// the tile right below folds inside out and would cover the whole picture, so drop pixels that ended up in the wrong place
bool misfolded(vec3 P){ vec3 d=normalize(P-uEP); if(d.y<-.72) return true; vec2 e=d.xz/(1.+d.y)/FOLD*.5+.5-gl_FragCoord.xy/uES; return dot(e,e)>.004; }
#endif
`;

// ---------- light for the main picture ----------
const SURF = `
uniform sampler2D tShD,tEnv; uniform sampler2DShadow tShC; uniform mat4 uShVP; uniform float uShR;
// where did this point sit on the screen one frame ago? Motion blur and the smoothing pass both need to know. Stored as a square root, so slow motion keeps its precision
layout(location=1) out vec4 oV; in vec3 vP; uniform vec4 uMv;
void moved(float d,float car){ vec2 v=gl_FragCoord.xy*uMv.xy-uMv.zw-(vP.xy/max(vP.z,.05)*.5+.5); oV=vec4(sign(v)*sqrt(min(abs(v)*4.,1.))*.5+.5,log2(1.+d*(1.-.08*car))/12.,car); }

// [FX 12] dynamic reflections and [FX 13] image based lighting read one picture of everything around the buggy, redrawn all the time.
// The picture is folded into a disc: straight up is the middle, the horizon a ring, the ground just outside it.
vec3 gP=vec3(1e6); uniform vec4 uEnv;                                                    // where it was taken, and its number of mip levels
vec2 fold(vec3 d){ return d.xz/(1.+d.y)/FOLD*.5+.5; }
vec3 envR(vec3 d,float r){ float k=uEnv.w>0.?fx(11)*(1.-smoothstep(16.,34.,distance(gP,uEnv.xyz)))*smoothstep(-.52,-.40,d.y):0.;
  vec3 c=k>.99?vec3(0.):env(d,r); return k>0.?mix(c,textureLod(tEnv,fold(d),max(r-.04,0.)*7.5).rgb,k):c; }
vec3 ambient(vec3 N){ if(fx(12)<.5) return (AMB+BOUNCE)*.5; vec3 h=mix(BOUNCE,AMB,N.y*.5+.5); float k=uEnv.w<1.?0.:1.-smoothstep(40.,90.,distance(gP,uEnv.xyz)); if(k<=0.) return h;
  vec3 n=normalize(vec3(N.x,max(N.y*.8+.12,-.35),N.z)), e=textureLod(tEnv,fold(n),uEnv.w-2.4).rgb;   // very blurred, so it holds the light arriving from that whole side
  return mix(h,mix(h,e*vec3(1.40,1.62,1.95),.75),k); }

// [FX 5] soft directional shadows: big dune shadows from a swept height field, object shadows from a shadow map.
// A search for what blocks the sun widens the blur with distance from it. The taps sit on a spiral that turns every frame.
const mat2 TURN=mat2(-.73737,.67549,-.67549,-.73737);
float shadow(vec3 P,vec3 N,float top,bool away){
  if(fx(4)<.5) return 1.; if(away) return 0.;                                            // a side that faces away from the sun shades itself
  float t=duneShade(P.y,top);
  vec4 q=uShVP*vec4(P+N*(.05+.12*(1.-max(dot(N,uSun),0.)))+uSun*.04,1.); vec3 s=q.xyz*.5+.5; float e=max(abs(q.x),abs(q.y)); if(e>.98||t<.004||s.z>1.) return t;
  float a=ign(gl_FragCoord.xy)*6.2832, zb=0., n=0., j=ign(gl_FragCoord.yx+31.); vec2 r0=vec2(cos(a),sin(a)), v=r0;
  for(int i=0;i<TAPS_B;i++){ float d=textureLod(tShD,s.xy+v*sqrt((float(i)+j)/float(TAPS_B))*.36/uShR,0.).r; v=TURN*v; if(d<s.z-.0006){zb+=d;n+=1.;} }
  if(n<.5) return t;
  float pen=clamp((s.z-zb/n)*300.*.075,.05,.36)/uShR, sum=0.; v=r0;
  for(int i=0;i<TAPS_S;i++){ sum+=texture(tShC,vec3(s.xy+v*sqrt((float(i)+j)/float(TAPS_S))*pen,s.z-.0005)); v=TURN*v; }
  return t*mix(sum/float(TAPS_S),1.,smoothstep(.82,.98,e));
}

// [FX 8] water caustics: two drifting copies of a light web, keep the darker of each
vec3 water_light(vec3 P,vec3 N,float sh){
  if(P.y>2.6||distance(P.xz,uLakeP.xy)>uLakeP.z||fx(7)<.5) return vec3(0.);
  float under=smoothstep(.02,-.22,P.y), near=smoothstep(2.6,.2,P.y)*step(0.,P.y), up=clamp(N.y*.8+.3,0.,1.), l=log2(1.+length(uCam-P)*.09);
  vec2 q=(P.xz-uSun.xz/uSun.y*P.y*.7)*.16;
  float a=textureLod(tDet,vec3(q+uTime*vec2(.021,.013),5.),l).b, b=textureLod(tDet,vec3(q*1.13+vec2(.37,.61)-uTime*vec2(.017,.022),5.),l).b;
  return SUN*(min(a,b)+.18*a*b)*sh*(under*up*10.*mix(.25,1.,smoothstep(.4,1.,-P.y))*exp(P.y*.22)+near*(1.-up)*.35);
}
vec3 absorb(vec3 c,vec3 P){ return P.y<0. ? c*exp(P.y*vec3(.62,.16,.13)) : c; }

// [FX 19] 3-D occlusion: a block of 40 x 26 x 56 cells rides along with every car. Each cell knows how much of the sky the car hides
// from there, and on which side. Unlike effect 4 it needs nothing on screen, so it holds under the car and out of view.
uniform sampler3D tOcc; uniform mat4 uOM[4]; uniform vec3 uOC[4]; uniform int uON;
const vec3 OLO=vec3(-2.6,-.4,-3.7), OHI=vec3(2.6,2.9,3.6);
float occlude(vec3 P,vec3 N){ if(uON<1||fx(18)<.5) return 1.; float v=1.;
  for(int i=0;i<uON;i++){ vec3 c=P-uOC[i]; if(dot(c,c)>23.) continue; vec3 q=(uOM[i]*vec4(P,1.)).xyz, n=mat3(uOM[i])*N, t=(q+n*.11-OLO)/(OHI-OLO), e=min(t,1.-t); float m=min(e.x,min(e.y,e.z)); if(m<=0.) continue;
    vec4 o=textureLod(tOcc,t,0.); v*=1.-clamp(o.a+dot(o.rgb-.5,n),0.,1.)*smoothstep(0.,.16,m)*.96; }
  return pow(v,1.7); }   // a little steeper than life, so the soft edge that shows beside the car is easy to see

// [FX 20] positional shadows: a light with a place in the world sees the scene from there. What it cannot see is in shadow.
uniform vec4 uPL[3]; uniform vec3 uPC[3];                                                // up to three glowing lights from buggy powers: place and reach, colour
uniform vec4 uHL; uniform vec3 uHC; uniform mat4 uHM; vec3 gShine=vec3(0.);              // headlights: place and reach, colour, view; and the glints lamps make
uniform sampler2DArrayShadow tLamp;
float lampTaps(vec2 uv,float layer,float z,float wide){ float a=ign(gl_FragCoord.xy)*6.2832,j=ign(gl_FragCoord.yx+11.),s=0.; vec2 v=vec2(cos(a),sin(a));
  for(int i=0;i<LAMP_N;i++){ s+=texture(tLamp,vec4(uv+v*sqrt((float(i)+j)/float(LAMP_N))*wide,layer,z)); v=TURN*v; } return s/float(LAMP_N); }
// lamps look down into a disc: straight below is the middle, the horizon a ring, and it reaches a little above that
float lampShadow(int i,vec3 P,vec3 N){ vec3 q=P+N*.05-uPL[i].xyz; float l=length(q); q/=l; if(q.y>.48) return 1.;
  return mix(lampTaps(q.xz/(1.-q.y)/FOLD*.5+.5,float(i+1),l/uPL[i].w-.004,.004+.010*l/uPL[i].w),1.,smoothstep(.25,.48,q.y)); }
float headShadow(vec3 P,vec3 N){ vec4 q=uHM*vec4(P+N*.05,1.); vec3 s=q.xyz/q.w*.5+.5; return lampTaps(s.xy,0.,s.z-.00006,.0035); }
vec3 lampLight(vec3 P,vec3 N,vec3 V){ vec3 s=vec3(0.); float on=fx(19);
  for(int i=0;i<3;i++){ vec3 d=uPL[i].xyz-P; float q=dot(d,d),r=uPL[i].w; if(q>=r*r) continue; d=normalize(d); float a=1.-q/(r*r),nl=max(dot(N,d),0.),k=on>.5?lampShadow(i,P,N):1.; vec3 c=uPC[i]*a*a/(1.+q*.10);
    s+=c*(.10+(.20+.70*nl)*k); gShine+=c*k*step(.001,nl)*pow(max(dot(N,normalize(d+V)),0.),240.)*9.; }
  if(uHL.w>0.){ vec4 q=uHM*vec4(P,1.); if(q.w>.3&&q.w<uHL.w){ vec2 n=q.xy/q.w; vec3 d=uHL.xyz-P; float l=length(d),k=smoothstep(1.,.2,length(n*vec2(1.,1.5)))*smoothstep(uHL.w,uHL.w*.3,l)/(1.+l*l*.004);
    if(k>.02) s+=uHC*(k-.02)*(.34+.66*max(dot(N,d/l),0.))*(on>.5?headShadow(P,N):1.); } }
  return s; }

// the shiny part of a surface: the sun's highlight and a reflection of the surroundings
vec3 gloss(vec3 F0,float rough,vec3 N,vec3 V,float sh,float ao){
  vec3 H=normalize(uSun+V); float NL=max(dot(N,uSun),0.),NV=max(dot(N,V),.03),NH=max(dot(N,H),0.),VH=max(dot(V,H),0.);
  float a=max(rough*rough,.004),a2=a*a,d=NH*NH*(a2-1.)+1.,k=a*.5,g=1.-rough;
  vec3 sp=min(a2/(3.1416*d*d),60.)*.25/((NL*(1.-k)+k)*(NV*(1.-k)+k))*(F0+(1.-F0)*pow(1.-VH,5.));
  return sp*3.1416*SUN*NL*sh*.62+envR(reflect(-V,N),rough)*(F0+(max(vec3(g),F0)-F0)*pow(1.-NV,5.))*ao*mix(1.,.55+.45*sh,rough);
}
`;

const SH = {};

// ---------- bake the tiling detail textures once at load ----------
SH.fullVS = HEAD + `out vec2 vUV; void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); vUV=p; gl_Position=vec4(p*2.-1.,1.,1.);} `;
SH.bakeFS = HEAD + `
in vec2 vUV; out vec4 o; uniform int uL;
vec2 h2(vec2 p){ uvec2 q=uvec2(ivec2(p))*uvec2(1597334673u,3812015801u); uint n=(q.x^q.y)*1597334673u; n^=n>>15; n*=2246822519u; n^=n>>13;
  return vec2(n&65535u,n>>16)/65535.; }
float gn(vec2 p,float per){ vec2 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.); float r[4];
  for(int k=0;k<4;k++){ vec2 c=vec2(k&1,k>>1); vec2 g=h2(mod(i+c,per)+per*7.)*2.-1.; r[k]=dot(g,f-c);} 
  return mix(mix(r[0],r[1],u.x),mix(r[2],r[3],u.x),u.y)*1.4; }
float fbm(vec2 p,float per,int oc){ float s=0.,a=.5; for(int i=0;i<oc;i++){ s+=a*gn(p*per,per); per*=2.; a*=.5;} return s; }
vec2 voro(vec2 p,float per){ p*=per; vec2 i=floor(p),f=p-i; float a=9.,b=9.; vec2 ma;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y),r=g+h2(mod(i+g,per)+311.)*.86-f; float d=dot(r,r); if(d<a){a=d;ma=r;} }
  for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){ vec2 g=vec2(x,y),r=g+h2(mod(i+g,per)+311.)*.86-f; if(dot(r-ma,r-ma)>1e-4) b=min(b,dot(.5*(ma+r),normalize(r-ma))); }
  return vec2(sqrt(a),b); }
float caus(vec2 uv){ vec2 p=mod(uv*6.28318*2.,6.28318)-250.,i=p; float c=1.;
  for(int n=0;n<5;n++){ float t=3.7*(1.-3.5/float(n+1)); i=p+vec2(cos(t-i.x)+sin(t+i.y),sin(t-i.y)+cos(t+i.x)); c+=1./length(vec2(p.x/(sin(i.x+t)/.005),p.y/(cos(i.y+t)/.005))); }
  c=1.17-pow(c/5.,1.4); return clamp(pow(abs(c),8.),0.,1.); }
float ht(vec2 u){
  if(uL==1){ float w=14.*u.x+fbm(u,3.,3)*3.2; float s=fract(w); s=s<.7?s/.7:(1.-s)/.3; s=s*s*(3.-2.*s); return s*(.55+.45*fbm(u+.3,5.,2))*.030+fbm(u,48.,3)*.007; }
  if(uL==2){ vec2 q=u+vec2(fbm(u,9.,3),fbm(u+.5,9.,3))*.022; float a=voro(q,6.).y,b=voro(q+.17,17.).y; return smoothstep(0.,.085,a)*.030+smoothstep(0.,.10,b)*.007+smoothstep(.34,.06,a)*.010+fbm(u,24.,3)*.006; }
  if(uL==3){ float r=0.,a=.5,p=4.; for(int i=0;i<5;i++){ r+=a*(1.-abs(gn(u*p,p))*2.); p*=2.; a*=.5; } return r*.085+fbm(u*vec2(1.,1.),6.,4)*.05; }
  if(uL==4){ return fbm(u,7.,2)*.012+pow(max(0.,1.-abs(gn(u*vec2(9.,70.),70.))*7.),3.)*.0016+gn(u*160.,160.)*.0011; }
  if(uL==6){ return fbm(u,4.,4)*.05; }
  return 0.; }
void main(){
  if(uL==0){ o=vec4(.5+.62*fbm(vUV,4.,6),.5+.62*fbm(vUV+.37,18.,4),.5+.5*gn(vUV*200.,200.)+.2*(h2(floor(vUV*512.)).x-.5),1.-voro(vUV+fbm(vUV,6.,3)*.05,9.).x); return; }
  if(uL==5){ o=vec4(0.,0.,caus(vUV),1.); return; }
  float e=1./512.,h=ht(vUV); vec2 g=vec2(ht(vUV+vec2(e,0.))-ht(vUV-vec2(e,0.)),ht(vUV+vec2(0.,e))-ht(vUV-vec2(0.,e)))/(2.*e);
  float k=uL==4?1.:.36; float a=uL==2?smoothstep(.0,.05,voro(vUV+vec2(fbm(vUV,9.,3),fbm(vUV+.5,9.,3))*.022,6.).y):.5+.6*fbm(vUV,10.,4);
  o=vec4(.5+.5*clamp(g*k,-1.,1.),clamp(h*(uL==1?26.:uL==2?20.:7.),0.,1.),a);
}`;
SH.airFS = HEAD + AIR + `in vec2 vUV; out vec4 o; void main(){ vec2 t=(vUV*vec2(128.,64.)-.5)/vec2(127.,63.); o=vec4(air(t.y*t.y,1.-2.*t.x*t.x),1.); }`;
// one picture of the whole map: where the rain ran, the shade beside boulders, and the two widest noise patterns
SH.wideFS = HEAD + `in vec2 vUV; out vec4 o; uniform sampler2D tA; uniform sampler2DArray tDet; void main(){ o=vec4(texture(tA,vUV).rg,textureLod(tDet,vec3(vUV*5.,0.),0.).rg); }`;

// ---------- terrain ----------
SH.terVS = HEAD + `
layout(location=0) in vec2 aP; uniform mat4 uVP,uPVP; uniform vec3 uLvl; uniform vec2 uFocus; uniform float uHalf,uEro; uniform sampler2D tH; out vec3 vW,vP; flat out float vL;
float H(vec2 p){ vec2 f=floor(p),t=p-f; ivec2 i=ivec2(f); 
  vec2 k=vec2(uEro,1.-uEro);                                                     // [FX 16] heights after the rain, or before it
  float a=dot(texelFetch(tH,i&1023,0).rg,k),b=dot(texelFetch(tH,(i+ivec2(1,0))&1023,0).rg,k),c=dot(texelFetch(tH,(i+ivec2(0,1))&1023,0).rg,k),d=dot(texelFetch(tH,(i+ivec2(1,1))&1023,0).rg,k);
  return mix(mix(a,b,t.x),mix(c,d,t.x),t.y); }
// [FX 18] geometry clipmaps: the same small grid drawn six times, each ring twice as coarse as the one inside it.
// Near its edge a ring slides onto the coarser grid, so there is no crack or pop.
void main(){ vL=uLvl.z; vec2 p=uLvl.xy+aP*uLvl.z, d=abs(p-uFocus)/uLvl.z;
  float m=smoothstep(uHalf*.6,uHalf-5.,max(d.x,d.y)); p-=mod(aP,2.)*uLvl.z*m;
  vW=vec3(p.x,H(p),p.y); vP=(uPVP*vec4(vW,1.)).xyw; gl_Position=uVP*vec4(vW,1.); }`;

SH.terFS = `
in vec3 vW; flat in float vL; layout(location=0) out vec4 o; uniform sampler2D tH,tWide,tTrk; uniform float uEro,uRings; uniform vec3 uTrk;
void main(){
  gP=vW; vec2 w=vW.xz, wx=dFdx(w)*uGB, wy=dFdy(w)*uGB; vec4 g=texture(tGeo,w/W), m=texture(tMat,w/W), fl=texture(tWide,w/W);
  float dist=length(uCam-vW); vec3 V=(uCam-vW)/dist, N=normalize(vec3(g.x,sqrt(max(0.,1.-dot(g.xy,g.xy))),g.y)); moved(dist,0.);
  if(uEro<.5){ vec2 f=w-floor(w); ivec2 i=ivec2(floor(w)); float a=texelFetch(tH,i&1023,0).g,b=texelFetch(tH,(i+ivec2(1,0))&1023,0).g,c=texelFetch(tH,(i+ivec2(0,1))&1023,0).g,d=texelFetch(tH,(i+ivec2(1,1))&1023,0).g;
    N=normalize(vec3(-mix(b-a,d-c,f.y),1.,-mix(c-a,d-b,f.x))); }                          // without erosion the slope comes from the untouched heights
  float tr=m.r,ck=m.g,rk=m.b,flow=fl.r*uEro,steep=1.-N.y,wet=smoothstep(.75,.0,vW.y); vec2 nA=fl.ba;

  // [FX 1] procedural noise: start from one flat orange, then break it up at four sizes
  vec4 nB=texture(tDetL,vec3(w/23.,0.)),nC=texture(tDet,vec3(w/2.7,0.),uLB); float grain=texture(tDet,vec3(w/.93,0.),uLB).b;
  vec3 sand=mix(vec3(.56,.205,.060),vec3(.80,.375,.130),clamp(nA.x*1.5-.25+(nB.r-.5)*.7,0.,1.));
  sand*=.86+.28*nC.g; sand=mix(sand,vec3(.36,.13,.05),smoothstep(.58,.85,nB.g+nC.r*.25)*.35);
  sand*=1.+(grain-.5)*.85*smoothstep(45.,2.,dist);
  vec3 packed=mix(vec3(.42,.195,.085),vec3(.60,.315,.150),nB.r)*(.8+.4*nC.r);
  // [FX 17] texture splatting: a map says how much of each material belongs here, and each material also has a height.
  // The taller one wins, so sand settles between stones and in the cracks of the salt, and never fades like fog.
  float sp=fx(16); vec4 want=vec4(tr*.9,ck,rk,smoothstep(.42,.95,flow)*.95*(1.-tr)*(1.-ck)), cr=vec4(.5,.5,0.,1.), gv=cr; vec3 salt=vec3(0.),rock=salt,mud=salt; vec2 gr=vec2(0.); float strata=.5;
  if(want.y>.01){ cr=textureGrad(tDet,vec3(w/6.5,2.),wx/6.5,wy/6.5); salt=mix(vec3(.60,.44,.30),vec3(.76,.61,.45),nB.r+nC.g*.4-.2)*mix(.30,1.,mix(cr.a,1.,.15))*(.9+.2*grain); }
  if(want.z>.01){ strata=textureLod(tDet,vec3(vW.y*.045+nA.x*.06,nB.r*.04,0.),log2(1.+dist*.023)).r; rock=mix(vec3(.30,.115,.055),vec3(.68,.36,.18),smoothstep(.3,.72,strata))*(.7+.6*nC.r);
    vec3 dx=dFdx(vW)*uGB/9.,dy=dFdy(vW)*uGB/9.; bool x=abs(N.x)>abs(N.z); gr=(textureGrad(tDet,vec3((x?vW.zy:vW.xy)/9.,3.),x?dx.zy:dx.xy,x?dy.zy:dy.xy).rg*2.-1.)*1.8*exp(-dist/260.); }
  if(want.w>.01){ gv=textureGrad(tDet,vec3(w/3.4,2.),wx/3.4,wy/3.4); mud=mix(vec3(.24,.10,.05),vec3(.56,.31,.17),gv.a*.7+nC.r*.4)*(.55+.6*smoothstep(0.,.3,gv.b)); }
  vec4 wt; { vec4 on=step(.01,want), e=want*1.6+vec4(nC.r*.8+nB.r*.3,cr.b*1.1,strata*.5+nC.r*.6,gv.b*1.1)*.75*on; float base=(1.-max(max(want.x,want.y),max(want.z,want.w)))*1.6+nC.g*.55, top=max(base,max(max(e.x,e.y),max(e.z,e.w)))-.22; vec4 k=max(e-top,0.)*on; wt=k/(dot(k,vec4(1.))+max(base-top,0.)+1e-4); }
  wt*=sp; tr*=sp; ck=wt.y; rk=wt.z;
  vec3 alb=mix(mix(mix(FLAT,vec3(.72,.56,.40),ck),vec3(.46,.20,.09),rk),sand*(1.-dot(wt,vec4(1.)))+packed*wt.x+salt*wt.y+rock*wt.z+mud*wt.w,fx(0));

  // [FX 2] normal mapping: wind ripples, cracked salt, rough rock
  float near=exp(-dist/70.), wide=exp(-dist/260.); vec2 rw=mat2(.94,.34,-.34,.94)*w;
  vec2 gs=mat2(.94,-.34,.34,.94)*(texture(tDet,vec3(rw/6.2,1.),uLB).rg*2.-1.)*near+(texture(tDetL,vec3(rw.yx*vec2(1,-1)/17.3+nA*.4,1.)).rg*2.-1.)*wide*.35;
  gs*=(1.-smoothstep(.10,.24,steep))*(1.-tr*.72);
  vec2 gg=mix(mix(mix(gs,(gv.rg*2.-1.)*1.3*near,wt.w),(cr.rg*2.-1.)*1.5*mix(wide,near,.4),ck),gr,rk);
  // tyre ruts pressed into the sand
  vec2 q=abs(w-uTrk.xy); if(max(q.x,q.y)<uTrk.z*.5-1.5){ vec2 t=w/uTrk.z; float e=.11/uTrk.z,rut=textureLod(tTrk,t,0.).r; alb*=1.-rut*.26;
    if(dist<34.) gg-=vec2(textureLod(tTrk,t+vec2(e,0.),0.).r-rut,textureLod(tTrk,t+vec2(0.,e),0.).r-rut)*1.1*(1.-ck*.6)*smoothstep(34.,26.,dist); }
  gg*=fx(1);
  vec3 Nm=N; N=normalize(N-vec3(gg.x,gg.x*N.x+gg.y*N.z,gg.y)*.62);

  // [FX 3] roughness: dry sand is matte, wet sand and salt crust shine
  float ro=mix(.92,.62,ck); ro=mix(ro,.80-.25*nC.r,rk); ro=mix(ro,.16+.35*nC.g,wet*(1.-rk*.5)); ro=mix(.75,ro,fx(2));
  alb*=mix(1.,.52,wet);
  float NL=dot(N,uSun), sh=shadow(vW,N,g.z,NL<0.), ao=mix(1.,m.a,fx(3))*occlude(vW,Nm)*(1.-fl.g*fx(18)), shiny=smoothstep(.82,.66,ro);
  vec3 c=alb*(SUN*max(NL,0.)*sh*.62+ambient(N)*ao);
  if(shiny>0.) c+=gloss(vec3(.04),ro,N,V,sh,ao)*shiny;
  // sun glitter on individual grains
  if(dist<60.) c+=SUN*step(.80,fract(grain*3.1+dot(V.xz,vec2(1.7,2.3))))*smoothstep(.55,.75,grain)*pow(max(dot(N,normalize(uSun+V)),0.),10.)*near*(1.-tr)*(1.-rk)*.5*sh*fx(0);
  // [FX 9] fresnel rim, a gentle glow along dune crests
  c+=vec3(1.,.62,.34)*pow(1.-max(dot(N,V),0.),5.)*.16*fx(8)*(.3+.7*sh);
  c+=alb*(lampLight(vW,N,V)+water_light(vW,N,sh)); c=absorb(c,vW);
  if(uRings>.5){ float l=log2(vL); vec3 k=l<.5?vec3(.95,.25,.18):l<1.5?vec3(1.,.62,.12):l<2.5?vec3(.35,.75,.30):l<3.5?vec3(.15,.60,.75):l<4.5?vec3(.50,.36,.80):vec3(.80,.30,.55); vec2 q=abs(fract(w/vL-.5)-.5)/max(fwidth(w/vL),1e-4); float ln=1.-min(min(q.x,q.y),1.); c=mix(c,k*(.25+1.1*dot(c,vec3(.33))),.80)*(1.-.75*ln*smoothstep(1.5,.4,max(fwidth(w.x/vL),fwidth(w.y/vL)))); }
  o=vec4(haze(c,vW),0.);                                                                 // the last number counts how much dust lies in front, see comp
}`;
// a quick version for mirrors: same colours and sun, no fine detail
SH.terLFS = `
in vec3 vW; out vec4 o;
void main(){
#ifdef CLIP
  if(vW.y<-.06) discard;
#endif
#ifdef ENVMAP
  if(misfolded(vW)) discard;
#endif
  vec2 w=vW.xz; vec4 g=texture(tGeo,w/W), m=texture(tMat,w/W); float n=texture(tDetL,vec3(w/23.,0.)).r; vec3 N=vec3(g.x,sqrt(max(0.,1.-dot(g.xy,g.xy))),g.y);
  vec3 a=mix(FLAT,mix(vec3(.56,.21,.065),vec3(.76,.35,.12),clamp(n*1.4-.2,0.,1.)),fx(0)); a=mix(a,vec3(.50,.25,.115),m.r*.9); a=mix(a,vec3(.66,.51,.36),m.g); a=mix(a,vec3(.48,.23,.11),m.b); a*=mix(1.,.52,smoothstep(.75,0.,vW.y));
  vec3 c=a*(SUN*max(dot(N,uSun),0.)*(fx(4)>.5?duneShade(vW.y,g.z):1.)*.62+mix(BOUNCE,AMB,N.y*.5+.5)*m.a);
  o=vec4(haze(c,vW),1.); }`;

// ---------- cars, rocks, cloth, palms, metal ----------
const SWAY = `
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec3 aCol; layout(location=3) in vec3 aMt; layout(location=4) in vec2 aAux;
uniform mat4 uVP,uM; uniform float uTime; vec3 aMat;
void sway(inout vec3 p,inout vec3 n){ aMat=vec3(aMt.xy,aMt.z*255.);   // flags ripple, leaves nod
  if(aMat.z>1.5&&aMat.z<2.5){ vec3 T=normalize(cross(vec3(0.,1.,0.),n)+1e-4); float u=dot(p,T),k=3.1,s=uTime*6.2+aAux.y;
    float a=aAux.x*.17; float d=a*(sin(u*k-s+p.y*1.1)+.45*sin(u*k*2.1-s*1.43+p.y*2.3)); float dd=a*k*(cos(u*k-s+p.y*1.1)+.94*cos(u*k*2.1-s*1.43+p.y*2.3));
    p+=n*d; n=normalize(n-T*dd); }
  if(aMat.z>6.5&&aMat.z<7.5){ p+=vec3(sin(uTime*1.7+p.x*.4+p.y),cos(uTime*2.1+p.z*.5)*.7,cos(uTime*1.3+p.z*.4))*.09*aAux.x; } }`;
SH.objVS = HEAD + SWAY + `uniform mat4 uPM,uPVP; out vec3 vW,vL,vN,vNL,vC,vM,vP;
void main(){ vec3 p=aPos,n=aNor; sway(p,n); vL=p; vNL=n; vec4 w=uM*vec4(p,1.); vW=w.xyz; vN=mat3(uM)*n; vC=aCol*aCol; vM=aMat; vP=(uPVP*(uPM*vec4(p,1.))).xyw; gl_Position=uVP*w; }`;
SH.depVS = HEAD + SWAY + `void main(){ vec3 p=aPos,n=aNor; sway(p,n); gl_Position=uVP*(uM*vec4(p,1.)); }`;
SH.depthFS = HEAD + `out vec4 o; void main(){ o=vec4(1.); }`;

SH.objFS = `
in vec3 vW,vL,vN,vNL,vC,vM; layout(location=0) out vec4 o; uniform mat4 uM; uniform float uGlow,uCar; uniform vec4 uAura; uniform float uGhost; uniform vec3 uC2; uniform float uBrk;
// texture from three sides at once, so no unwrapping is needed. A side that hardly counts is skipped
vec4 tri(vec3 p,vec3 b,float l,vec3 x,vec3 y){ vec4 c=vec4(0.); if(b.x>0.) c+=textureGrad(tDet,vec3(p.zy,l),x.zy,y.zy)*b.x; if(b.y>0.) c+=textureGrad(tDet,vec3(p.xz,l),x.xz,y.xz)*b.y; if(b.z>0.) c+=textureGrad(tDet,vec3(p.xy,l),x.xy,y.xy)*b.z; return c; }
// ---------- car paint: draws the panels, glass, lamps and livery on the smooth body ----------
float ring(vec2 p,float r){ return length(p)-r; }
float bx(vec2 p,vec2 c,vec2 b,float r){ vec2 q=abs(p-c)-b+r; return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
float ed(float d,float px){ return clamp(.5-d/px,0.,1.); }                      // 1 inside, 0 outside, one pixel of blend
float gapL(float d,float px){ return clamp((.0045-abs(d))/px+.5,0.,1.)*min(1.,.0045*3./px); }
void carPaint(vec3 p,vec3 n,float px,out vec3 alb,out float rough,out float metal,out float coat,out vec3 glow){
  float x=abs(p.x), side=smoothstep(.45,.65,abs(n.x)); alb=vC; rough=.34; metal=.30; coat=1.; glow=vec3(0.);
  // livery: a sweep along the flank and twin stripes over the top
  float sw=p.y-(.70+.16*p.z+.10*sin(p.z*1.6)); alb=mix(alb,uC2,side*ed(abs(sw)-.055,px)); alb=mix(alb,uC2*.55,side*ed(abs(sw+.095)-.014,px));
  float topf=smoothstep(.35,.6,n.y); alb=mix(alb,uC2,topf*max(ed(abs(x-.20)-.085,px),ed(abs(x-.325)-.010,px)));
  float disc=ring(vec2(p.z-.32,p.y-.80),.165); alb=mix(alb,vec3(.90,.86,.78),side*ed(disc,px)); 
  // gaps between panels
  float g=0.; vec2 s=p.zy; float door=bx(s,vec2(.26,.86),vec2(.50,.34),.09); g=max(g,side*gapL(door,px)*step(p.y,1.07));
  if(n.y>.35){ g=max(g,gapL(bx(vec2(x,p.z),vec2(0.,1.48),vec2(.60,.50),.10),px)*step(.9,p.z)); g=max(g,gapL(bx(vec2(x,p.z),vec2(0.,-1.62),vec2(.58,.24),.06),px)*step(p.z,-1.)); }
  g=max(g,side*gapL(length(vec2(p.z+.98,p.y-1.02))-.065,px)*step(.5,p.x));                     // fuel cap
  float hd=bx(s,vec2(-.06,.99),vec2(.075,.014),.012); alb=mix(alb,vec3(.03),side*ed(hd,px));     // door handle
  alb*=1.-g*.92; coat*=1.-g; rough=mix(rough,.8,g);
  // black plastic: sills, bumpers and inside the arches
  float bl=ed(p.y-.555-.13*smoothstep(-1.80,-1.86,p.z)-.05*smoothstep(1.7,2.,p.z),px); bl=max(bl,ed(length(vec2(p.z-1.42,p.y-.55))-.640,px)*step(.45,x)); bl=max(bl,ed(length(vec2(p.z+1.22,p.y-.62))-.710,px)*step(.45,x));
  bl=max(bl,ed(bx(s,vec2(-.30-.35*(p.y-.9),.92),vec2(.10,.13),.04)+.004,px)*side); bl=max(bl,step(1.93,p.z)*ed(bx(vec2(x,p.y),vec2(0.,.68),vec2(.47,.085),.03),px));
  float roofIn=ed(bx(vec2(x,p.y),vec2(0.,1.765),vec2(.14,.022),.012),px)*step(.4,n.z)*step(1.70,p.y); bl=max(bl,roofIn);
  bl=max(bl,topf*ed(bx(vec2(x,p.z),vec2(.42,1.42),vec2(.05,.16),.03),px)*step(.25,fract(p.z*16.)));  // bonnet vents
  alb=mix(alb,vec3(.022),bl); rough=mix(rough,.62,bl); metal*=1.-bl; coat*=1.-bl;
  if(p.z>1.93&&x<.45&&abs(p.y-.68)<.075){ vec2 q=abs(fract(vec2(p.x*22.+floor(p.y*24.)*.5,p.y*24.))-.5); alb=mix(vec3(.10),vec3(.004),step(max(q.x,q.y),.36)); }
  // glass. The side window follows the roof line and is split by the door pillar
  float sl=(p.y-1.12)*.75; float win=max(max(1.125-p.y,p.y-1.555),max(p.z-(.80-sl*1.25),-.92+sl*1.1-p.z)); win=max(win,-(abs(p.z+.24)-.026)); float gls=smoothstep(.55,.62,abs(n.x))*step(1.1,p.y)*ed(win,px);
  float ws=max(max(1.135-p.y,p.y-1.615),x-(.70-(p.y-1.1)*.30)); if(n.z>.30&&p.z>.1&&n.y<.93&&p.y<1.66) gls=max(gls,ed(ws,px));
  float rw=max(max(1.24-p.y,p.y-1.58),x-(.60-(p.y-1.2)*.30)); if(n.z<-.15&&p.y>1.18) gls=max(gls,ed(rw,px));
  float seal=0.; if(n.z>.30&&p.z>.1&&n.y<.93&&p.y<1.66) seal=ed(ws-.022,px); seal=max(seal,smoothstep(.55,.62,abs(n.x))*step(1.09,p.y)*ed(win-.018,px)); alb=mix(alb,vec3(.012),seal*(1.-gls)); coat*=1.-seal*(1.-gls)*.8;
  alb=mix(alb,vec3(.010,.013,.015),gls); rough=mix(rough,.05,gls); metal*=1.-gls; coat=mix(coat,1.6,gls);
  // lamps
  if(p.z>1.45&&n.z>.05){ vec2 q=vec2(x,p.y-.10*(x-.6)); float hs=bx(q,vec2(.655,.865),vec2(.155,.050),.03); float in_=ed(hs,px); alb=mix(alb,vec3(.02),in_); rough=mix(rough,.06,in_); metal*=1.-in_; coat=mix(coat,1.4,in_);
    float dr=max(abs(q.y-.822)-.0065,abs(q.x-.655)-.14); float pr=min(ring(q-vec2(.60,.872),.027),ring(q-vec2(.70,.872),.027)); glow+=vec3(1.,.95,.85)*(ed(dr,px)*3.5+ed(pr,px)*7.); }
  if(p.z<-1.70&&n.z<-.3){ vec2 q=vec2(x,p.y); float tl=bx(q,vec2(.40,1.005),vec2(.36,.040),.02), in_=ed(tl,px); alb=mix(alb,vec3(.05,.004,.004),in_); rough=mix(rough,.08,in_); metal*=1.-in_;
    glow+=vec3(1.,.035,.015)*in_*(ed(abs(q.y-1.005)-.010,px)*(1.2+5.*uBrk)+smoothstep(.40,.72,x)*(.25+5.*uBrk)); }
}
void main(){
  gP=vW; float ty=floor(vM.z+.5), rough=vM.x, metal=vM.y, dist=length(uCam-vW); vec3 V=(uCam-vW)/dist, N=normalize(vN), NL=normalize(vNL), alb=vC; bool thin=ty==2.||ty==7., car=ty==10.;
  vec3 fN=cross(dFdx(vW),dFdy(vW)), lx=dFdx(vL), ly=dFdy(vL); float px=max(length(abs(lx)+abs(ly)),1e-4)*.8; lx*=uGB; ly*=uGB; moved(dist,uCar);
  if(dot(fN,V)<0.) fN=-fN; if(dot(N,fN)<0.){N=-N;NL=-NL;}                                // always face the viewer
  if(ty==6.){ o=vec4(haze(vC*uGlow,vW)*(1.-clamp(uGhost*2.-1.,0.,1.)),0.); return; }
  vec3 b=NL*NL; b*=b; b/=b.x+b.y+b.z; b=max(b-.05,0.); b/=b.x+b.y+b.z;
  float s1=ty==1.?.11:.55; vec4 n1=tri(vL*s1,b,0.,lx*s1,ly*s1), n2=n1.gbra;
  if(!car&&dist<140.){ float s2=ty==1.?.6:2.3; n2=mix(tri(vL*s2,b,0.,lx*s2,ly*s2),n2,smoothstep(100.,140.,dist)); }
  vec4 ground=texture(tGeo,vW.xz/W);                                                     // height of the dune shadow and of the sand below

  // [FX 1] procedural noise colour, [FX 3] roughness map
  vec3 pl=alb; float r=rough,mt=metal;
  if(ty==1.){ float st=textureLod(tDet,vec3(vL.y*.07+n1.r*.10,.4,0.),log2(1.+dist*.035)).r; alb*=mix(vec3(.50,.40,.36),vec3(1.35,1.25,1.15),smoothstep(.32,.68,st))*(.6+.8*n2.r);
    alb=mix(alb,vec3(.74,.42,.20),smoothstep(.62,.95,N.y+(n2.g-.5)*.5)*.75); r=rough-.2*n2.g; }
  else if(ty==5.){ float k=smoothstep(.44,.58,n1.r*.65+n2.r*.45); alb=mix(mix(vec3(.13,.042,.018),vec3(.43,.15,.045),n2.g),vC,k*.75)*(.65+.7*n2.b);
    r=mix(.97,.34,k); mt=mix(.05,.8,k); }
  else if(ty==0.){ float dust=smoothstep(.95,.25,vL.y+(n1.r-.5)*.8)*.75+smoothstep(.55,.8,n1.g)*.22; float chip=smoothstep(.735,.77,n2.r*.6+n1.g*.45);
    alb=mix(alb,vec3(.56,.32,.16),dust*.75*(1.-step(20.,vL.y))); alb=mix(alb,vec3(.20,.085,.04),chip); r=mix(rough,.85,clamp(dust+chip,0.,1.)); }
  else if(ty==4.){ r=rough+smoothstep(.5,.8,n1.g)*.16+n2.r*.04; }
  else if(ty==3.){ alb=mix(alb,vec3(.30,.15,.07),smoothstep(.45,.85,n1.r+n2.g*.3)*.30); r=.9-.15*n2.r; }
  float coat=0.; vec3 lampG=vec3(0.);
  if(car){ vec3 A; float R1,M1; carPaint(vL,NL,px,A,R1,M1,coat,lampG); pl=A; alb=A; r=R1; mt=M1;
    float dust=smoothstep(.95,.42,vL.y+(n1.r-.5)*.55)*.62+smoothstep(.58,.85,n1.g)*.10+smoothstep(.6,.95,NL.y)*n2.g*.08; dust*=clamp(1.-dot(lampG,vec3(.1)),0.,1.);
    alb=mix(alb,vec3(.50,.28,.14),dust); r=mix(r,.85,dust); mt*=1.-dust; coat*=1.-dust*.92; }
  else if(ty!=0.&&ty!=1.&&ty!=3.&&ty!=4.&&ty!=5.) alb*=.72+.56*n2.r;
  alb=mix(pl,alb,fx(0)); rough=mix(.55,clamp(r,.04,1.),fx(2)); metal=mix(ty==5.?.0:metal*.35,mt,fx(2));

  // [FX 2] normal mapping, projected from three sides so no UVs are needed
  vec3 Ng=N; float st=(ty==1.?1.15:ty==5.?.26:ty==0.?.05:ty==4.?.045:car?0.:.22)*fx(1)*exp(-dist/(ty==1.?240.:60.));
  if(st>.02){ float lay=ty==1.||ty==5.?3.:4., sc=ty==1.?.16:ty==5.?1.3:ty==2.?2.:.8; vec3 q=vL*sc,x=lx*sc,y=ly*sc,g=vec3(0.); vec2 t;
    if(b.x>0.){ t=textureGrad(tDet,vec3(q.zy,lay),x.zy,y.zy).rg*2.-1.; g+=b.x*vec3(0.,t.y,t.x); } if(b.y>0.){ t=textureGrad(tDet,vec3(q.xz,lay),x.xz,y.xz).rg*2.-1.; g+=b.y*vec3(t.x,0.,t.y); } if(b.z>0.){ t=textureGrad(tDet,vec3(q.xy,lay),x.xy,y.xy).rg*2.-1.; g+=b.z*vec3(t,0.); }
    g=mat3(uM)*g; g-=N*dot(g,N); N=normalize(N-g*st); }

  float nl=dot(N,uSun), sh=shadow(vW,Ng,ground.z,!thin&&nl<0.);
  // near the ground the lower half of the view is blocked, so the foot of a crate or a wheel goes darker
  float ao=thin?1.:occlude(vW,Ng)*mix(1.,.45+.55*smoothstep(-.05,.75,vW.y-ground.w),fx(18)*(1.-max(Ng.y,0.)));
  vec3 c=alb*(1.-metal)*(SUN*max(nl,0.)*sh*.62+ambient(N)*ao); if(rough<.93) c+=gloss(mix(vec3(.04),alb,metal),rough,N,V,sh,ao);
  // clear coat: a second, mirror smooth layer over the paint, glass and lamps
  if(coat>0.){ float cn=max(dot(N,V),0.), F=.13+.87*pow(1.-cn,4.), k=mix(.35,1.,fx(2)); vec3 H=normalize(uSun+V); c=c*(1.-F*coat*.6)+(envR(reflect(-V,N),.03)*mix(.25+.75*max(sh,.35),1.,fx(11))*(.35+.65*ao)+SUN*sh*pow(max(dot(N,H),0.),700.)*22.)*min(F*coat,1.)*k; }
  c+=lampG;

  // [FX 6] subsurface scattering: sunlight that enters the far side and glows out of the near side
  if(thin){ float back=max(dot(-N,uSun),0.), fwd=pow(max(dot(-V,uSun),0.),5.); float thick=.75+.5*n2.r;
    vec3 tint=pow(vC,vec3(.72))*(ty==7.?vec3(1.25,1.1,.35):vec3(1.15,.95,.8)); float s2=mix(1.,max(sh,.25),.85);
    c+=tint*SUN*(back*.62+fwd*.75+.05)*thick*s2*fx(5)*(ty==7.?.62:.50)*(.72+.55*n1.r); }

  // [FX 9] fresnel rim light: brightest where the surface turns away from you
  float NV=max(dot(N,V),0.); float rim=pow(1.-NV,3.6);
  c+=mix(vec3(.60,.62,.66),vec3(1.,.66,.36),.5+.5*dot(-V,uSun))*rim*fx(8)*(thin?.15:(ty==1.?.45:ty==3.?.22:.95))*(.45+.55*sh);

  c+=alb*((1.-metal*.6)*lampLight(vW,N,V)+water_light(vW,N,sh)); c+=gShine*max(coat*.8,(1.-rough)*.5); c=absorb(c,vW);
#ifdef GHOST
  // buggy powers: a coloured glow round the outline, and a see-through version for ghosts, shields and rivals that block the view
  float ra=pow(1.-NV,2.2); c+=uAura.rgb*uAura.a*(ra*1.3+.05);
  if(uGhost>.5){ float band=.65+.35*sin(vW.y*17.-uTime*8.); c=haze(c,vW); vec4 g=uAura.a>0.?vec4(c*.07+uAura.rgb*uAura.a*(ra*.75+.02)*band,.07+.10*ra):vec4(c*.10+vC*ra*.45,.10+.10*ra); o=mix(vec4(c,1.),g,min(uGhost*2.-1.,1.)); return; }
#endif
  o=vec4(haze(c,vW),0.);
}`;
// the quick version for mirrors
SH.objLFS = `
in vec3 vW,vL,vN,vNL,vC,vM; out vec4 o; uniform float uGlow; uniform vec4 uAura; uniform float uGhost; uniform vec3 uC2;
void main(){
#ifdef CLIP
  if(vW.y<-.06) discard;
#endif
#ifdef ENVMAP
  if(misfolded(vW)) discard;
#endif
  float ty=floor(vM.z+.5); if(ty==6.){ o=vec4(haze(vC*uGlow,vW),1.); return; }
  vec3 V=normalize(uCam-vW), N=normalize(vN), a=vC; if(dot(N,V)<0.) N=-N; vec4 g=texture(tGeo,vW.xz/W); float nl=dot(N,uSun), sh=fx(4)>.5?duneShade(vW.y,g.z):1., mt=vM.y; bool thin=ty==2.||ty==7.;
  if(ty==1.) a*=mix(.7,1.15,textureLod(tDetL,vec3(vL.xz*.11+vL.y*.07,0.),2.).r); else if(ty==5.){ a=mix(vec3(.30,.10,.034),a,.35); mt=.3; }
  else if(ty==10.){ float x=abs(vL.x); if(vNL.y>.5&&abs(x-.20)<.085) a=uC2; if(vL.y<.56) a=vec3(.022); if(vL.y>1.13&&vL.y<1.6&&vNL.y<.9) a=vec3(.012); mt=.0; }
  vec3 c=a*(1.-mt)*(SUN*max(nl,0.)*sh*.62+mix(BOUNCE,AMB,N.y*.5+.5)*mix(1.,.5+.5*smoothstep(0.,.75,vW.y-g.w),1.-max(N.y,0.)));
  if(mt>.2||ty==10.){ float f=pow(1.-max(dot(N,V),0.),4.); c+=env(reflect(-V,N),vM.x)*mix(vec3(ty==10.?.10+.6*f:.04),a,mt); }
  if(thin) c+=pow(vC,vec3(.72))*(ty==7.?vec3(1.25,1.1,.35):vec3(1.15,.95,.8))*SUN*(max(-nl,0.)*.62+pow(max(dot(-V,uSun),0.),5.)*.75+.05)*mix(.35,1.,sh)*.55*fx(5);
#ifdef GHOST
  float ra=pow(1.-max(dot(N,V),0.),2.2); c+=uAura.rgb*uAura.a*(ra*1.3+.05);
  if(uGhost>.5){ o=vec4(haze(c,vW)*.07+uAura.rgb*uAura.a*(ra*.75+.02),.07+.10*ra); return; }
#endif
  o=vec4(haze(c,vW),1.); }`;

// ---------- sky ----------
SH.skyFS = `
in vec2 vUV; uniform mat4 uInv;
#ifdef MAIN
layout(location=0) out vec4 o; layout(location=1) out vec4 oV; uniform mat4 uPVP; uniform vec4 uMv;
#else
out vec4 o;
#endif
void main(){
#ifdef ENVMAP
  vec2 q=(vUV*2.-1.)*FOLD; vec3 d=vec3(2.*q.x,1.-dot(q,q),2.*q.y)/(1.+dot(q,q)); if(d.y<-.02){ o=vec4(env(d,.5),1.); return; }
#else
  vec4 a=uInv*vec4(vUV*2.-1.,1.,1.); vec3 d=normalize(a.xyz/a.w-uCam);
#endif
#ifdef MAIN
  vec4 z=uPVP*vec4(d,0.); vec2 v=gl_FragCoord.xy*uMv.xy-uMv.zw-(z.xy/max(z.w,.01)*.5+.5); oV=vec4(sign(v)*sqrt(min(abs(v)*4.,1.))*.5+.5,.95,0.);
#endif
  vec3 c=sky(d);
  if(d.y>.02){ vec2 p=d.xz/(d.y+.12); float k=texture(tDetL,vec3(p*vec2(.05,.13)+uTime*.0006,0.)).r+.35*texture(tDetL,vec3(p*vec2(.21,.4)-uTime*.001,0.)).g;
    float cl=smoothstep(.64,1.0,k)*smoothstep(.02,.3,d.y); c=mix(c,vec3(1.02,.96,.92)+vec3(1.,.8,.55)*pow(max(dot(d,uSun),0.),8.)*.6,cl*.62); }
  if(d.y<.09){ float az=atan(d.z,d.x)/6.28318;                                           // far buttes on the horizon
    for(int i=0;i<2;i++){ float f=float(i), n=textureLod(tDetL,vec3(az*(3.-f)+f*.31,.13+f*.4,0.),1.).r; float h=smoothstep(.50,.56,n)*.040*(1.-.3*f)+smoothstep(.60,.64,n)*.022+.008+.006*f;
      c=mix(c,mix(sky(vec3(d.x,.02,d.z)),vec3(.46,.30,.27),.34+.22*f),smoothstep(h+.0015,h-.0015,d.y)); } }
#ifndef ENVMAP
  float s=dot(d,uSun); c+=vec3(1.,.8,.5)*(smoothstep(.99955,.99975,s)*60.+pow(max(s,0.),900.)*2.);
#endif
  o=vec4(c,1.); }`;

// ---------- water ----------
SH.watVS = HEAD + `layout(location=0) in vec2 aP; uniform mat4 uVP; uniform vec3 uLake; out vec3 vW; out vec4 vS;
void main(){ vW=vec3(uLake.x+aP.x*uLake.z,0.,uLake.y+aP.y*uLake.z); vS=uVP*vec4(vW,1.); gl_Position=vS; }`;
SH.watFS = `
in vec3 vW; in vec4 vS; out vec4 o; uniform sampler2D tRef; uniform float uMir;
void main(){ vec4 gr=texture(tGeo,vW.xz/W); float dep=-gr.w; if(dep<-.12) discard;
  vec3 V=normalize(uCam-vW); float dist=length(uCam-vW);
  vec2 g=(texture(tDet,vec3(vW.xz/9.+uTime*vec2(.018,.011),6.)).rg+texture(tDet,vec3(vW.zx/5.3-uTime*vec2(.013,.021),6.)).rg-1.)*exp(-dist/160.);
  vec3 N=normalize(vec3(-g.x*.085,1.,-g.y*.085));
  float F=.07+.93*pow(1.-max(dot(N,V),0.),2.5);   // softer than real water, so the mirror still reads from the driving camera
  // [FX 7] planar reflection: the scene drawn a second time from under the water, sampled by screen position. Too far away to tell, the sky alone will do
  vec2 uv=vS.xy/vS.w*.5+.5; vec3 ref=uMir>0.?texture(tRef,clamp(uv+g*vec2(.014,.034),.002,.998)).rgb:vec3(0.); if(uMir<1.) ref=mix(sky(reflect(-V,N)),ref,uMir);
  vec3 dull=vec3(.13,.29,.33); float on=fx(6); ref=mix(dull,ref,on); F=mix(.45,F,on);
  float sh=fx(4)>.5?duneShade(.3,gr.z):1.;
  float da=1.-exp(-max(dep,0.)*.26)*(1.-.30*smoothstep(.05,.40,dep)); vec3 deep=mix(vec3(.04,.36,.36),vec3(.015,.20,.24),clamp(dep*.35,0.,1.))*(.55+.45*sh);
  vec3 c=ref*F+deep*(1.-F)*da; float a=F+(1.-F)*da;
  float sp=pow(max(dot(N,normalize(uSun+V)),0.),900.); c+=SUN*sp*7.*sh*on;
  float fo=smoothstep(.16,.0,dep+(texture(tDetL,vec3(vW.xz/3.+uTime*.02,0.)).r-.5)*.22+sin(uTime*1.1+vW.x*.2)*.025); 
  fo*=smoothstep(.38,.62,texture(tDetL,vec3(vW.xz/1.7-uTime*.03,0.)).g); c=mix(c,vec3(1.,.9,.78)*1.2,fo*.55); a=max(a,fo*.55);
  float edge=smoothstep(-.10,.03,dep); vec3 v=normalize(vW-uCam); float hz=far(dist);
  c=mix(c,sky(vec3(v.x,.02,v.z))*a,hz); o=vec4(c*edge,a*edge); }`;

// ---------- dust and spray ----------
// light and haze change so little across one puff that they are worked out at its corners, not in every pixel
SH.parVS = `layout(location=0) in vec4 aP; layout(location=1) in vec4 aC; layout(location=2) in vec2 aR; uniform mat4 uVP; uniform vec3 uRt,uUp; uniform vec4 uPL[3]; uniform vec3 uPC[3];
out vec2 vQ; out vec4 vC,vA; out vec3 vB,vHz; flat out vec2 vR; out float vG;
void main(){ vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.; vQ=q; vC=aC; float kind=floor(aR.x*.5); vR=vec2(kind,aR.x-kind*2.); float c=cos(aR.y),s=sin(aR.y); vec2 r=vec2(q.x*c-q.y*s,q.x*s+q.y*c);
  vec3 w=aP.xyz+(uRt*r.x+uUp*r.y)*aP.w, D=uCam-aP.xyz; float L=length(D); gl_Position=uVP*vec4(w,1.); vec4 g=textureLod(tGeo,aP.xz/W,0.);
  vG=w.y-max(textureLod(tGeo,w.xz/W,0.).w,-.05); vC.a*=kind<.5?smoothstep(1.2,4.,L):smoothstep(.5,1.6,L); if(kind>.5&&kind<2.5){ vA=vec4(exp(-L/330.)); vB=vHz=vec3(0.); return; }
  float sh=uFX[4]>.5?duneShade(aP.y+.5,g.z):1., fwd=pow(max(dot(-D/L,uSun),0.),4.); vec3 p=vec3(0.); for(int i=0;i<3;i++){ vec3 d=uPL[i].xyz-aP.xyz; float k=dot(d,d),R=uPL[i].w; if(k<R*R){ float a=1.-k/(R*R); p+=uPC[i]*a*a*(.3+.7*max(normalize(d).y,0.))/(1.+k*.10); } }
  vec3 lit=kind<.5?SUN*(.40+fwd*.5)*sh+AMB*.8+p*.6:SUN*.62*sh+AMB+p; vB=SUN*.25*sh; vec3 v=-D/L; float a=far(L); vA=vec4(lit*(1.-a),a); vB*=1.-a;
  vHz=sky(normalize(vec3(v.x,max(v.y,.015),v.z)))*a; }`;
SH.parFS = HEAD + `
in vec2 vQ; in vec4 vC,vA; in vec3 vB,vHz; flat in vec2 vR; in float vG; out vec4 o; uniform sampler2DArray tDetL; uniform float uTime;
void main(){ float d=length(vQ),kind=vR.x,seed=vR.y; if(d>1.) discard;       // 0 dust, 1 flame, 2 spark, 3 leaf
  if(kind>.5){
#ifdef MARK
    if(kind>2.5||d>.6||vC.a<.25) discard; o=vec4(.67); return;
#endif
    if(kind<1.5){ float f=texture(tDetL,vec3(vQ*vec2(.30,.20)+vec2(seed,seed*3.-uTime*.35),0.)).r, m=smoothstep(.82,.34,d+(f-.5)*2.6), a=m*vC.a; vec3 c=mix(vC.rgb*vec3(.8,.45,.4),vC.rgb*vec3(1.15,1.5,1.7),smoothstep(.55,.0,d+(f-.5)*2.)); o=vec4(c*a*vA.x,a*.62); return; }
    if(kind<2.5){ float a=pow(1.-d,2.6)*vC.a; o=vec4(vC.rgb*a*vA.x,0.); return; }
    if(abs(vQ.y)>.44*(1.-vQ.x*vQ.x)) discard; o=vec4((vC.rgb*(1.-.35*smoothstep(.06,.0,abs(vQ.y)))*vA.rgb+vHz)*vC.a,vC.a); return; }
#ifdef MARK
  discard;
#endif
  vec4 t=texture(tDetL,vec3(vQ*.13+seed,0.)); float a=smoothstep(1.,.15,d+(t.r-.5)*1.1+(t.g-.5)*.45)*vC.a*smoothstep(-.05,.55,vG); if(a<.004) discard;
  o=vec4((vC.rgb*(vA.rgb+vB*(t.g-.25))+vHz)*a,a); }`;

// ---------- glowing beams: lightning, wings, storm rings, burning tyre tracks ----------
SH.beamVS = HEAD + `layout(location=0) in vec4 aA; layout(location=1) in vec4 aB; layout(location=2) in vec4 aC; uniform mat4 uVP; uniform vec3 uCam; uniform float uPix; out vec2 vQ; out vec4 vC; out float vD;
void main(){ float s=float(gl_VertexID&1)*2.-1.,e=float(gl_VertexID>>1); vec3 p=mix(aA.xyz,aB.xyz,e),d=aB.xyz-aA.xyz,v=p-uCam; vD=length(v); vec3 n=cross(d,v); n/=max(length(n),1e-5);
  float w0=mix(aA.w,aB.w,e),w=max(w0,vD*uPix*1.5); vQ=vec2(s,e); vC=aC; vC.a*=.35+.65*w0/w; gl_Position=uVP*vec4(p+n*s*w,1.); }`;
SH.beamFS = HEAD + `in vec2 vQ; in vec4 vC; in float vD; out vec4 o; void main(){ float q=vQ.x*vQ.x, a=exp(-q*5.)*(1.-q)+.9*exp(-q*60.); o=vec4(vC.rgb*a*vC.a*exp(-vD/330.)*smoothstep(.4,1.5,vD),0.); }`;
// marks where something glows or a ghost drives, so the smoothing pass lets quick changes through
SH.beamMFS = HEAD + `in vec2 vQ; in vec4 vC; in float vD; out vec4 o; void main(){ if(vC.a*max(vC.r,max(vC.g,vC.b))*(1.-abs(vQ.x))<.25) discard; o=vec4(.67); }`;

SH.stampVS = HEAD + `layout(location=0) in vec4 aP; out vec2 vQ; void main(){ vQ=aP.zw; gl_Position=vec4(aP.xy*2.-1.,0.,1.); }`;
SH.stampFS = HEAD + `in vec2 vQ; out vec4 o; uniform float uK; void main(){ float a=smoothstep(1.,.55,abs(vQ.x)); float t=.72+.28*step(.5,fract(vQ.y*2.6+abs(vQ.x)*.45)); o=vec4(uK>0.?uK:a*t); }`;

// ---------- [FX 11] per-object motion blur ----------
// Every surface already wrote down how far it moved across the screen (see moved() above). Half of that path, cut to the time the shutter is open, is the streak.
const MOVE = `uniform sampler2D tVel; uniform vec2 uS; uniform float uK;                   // uS: from screen widths to pixels of half streak. uK: the longest one
vec2 px(vec2 e){ e=e*2.-1.; return e*abs(e)*.25*uS; }
bool turns(float a){ return a>.2&&a<.5; }                                               // a wheel. It never leaves its own outline, however fast it turns, so it blurs only inside itself
vec3 mv(vec2 uv,out bool spin){ vec4 e=textureLod(tVel,uv,0.); vec2 v=px(e.xy); spin=turns(e.a); return vec3(v*min(1.,uK/max(length(v),.01)),e.z*12.); }
`;
// Step 1: the fastest motion in each tile of the screen, then in the tiles around it, so a pixel knows if something could sweep across it
SH.mvTileFS = HEAD + MOVE + `uniform sampler2D tA; uniform vec2 uD; uniform ivec2 uT; out vec4 o;                // uT: how many texels to look at, and how far apart
void main(){ ivec2 d=ivec2(uD),s=ivec2(gl_FragCoord.xy)*(d*uT.x*uT.y+(1-d)*(uD.x>0.?2:1)),m=textureSize(tA,0)-1; vec2 b=vec2(.5); float l=-1.;
  for(int i=0;i<uT.x;i++){ vec4 e=texelFetch(tA,min(s+d*i*uT.y,m),0); vec2 v=px(e.xy); float q=turns(e.a)?0.:dot(v,v); if(q>l){l=q;b=q>0.?e.xy:vec2(.5);} } o=vec4(b,0.,1.); }`;
SH.mvNearFS = HEAD + MOVE + `uniform sampler2D tA; out vec4 o;
void main(){ ivec2 p=ivec2(gl_FragCoord.xy),m=textureSize(tA,0)-1; vec2 b=vec2(.5); float l=-1.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 e=texelFetch(tA,clamp(p+ivec2(x,y),ivec2(0),m),0).xy,v=px(e); float q=dot(v,v);
    if(q>l&&(x*y==0||abs(dot(v,vec2(x,y)))>sqrt(q*2.)*.7)){l=q;b=e;} } o=vec4(b,0.,1.); }`;
// Step 2: average the picture along those paths
SH.mblurFS = MOVE + `
in vec2 vUV; out vec4 o; uniform sampler2D tCol,tA; uniform vec2 uPx;
void main(){ vec2 at=gl_FragCoord.xy; o=texelFetch(tCol,ivec2(at),0); vec3 c=o.rgb; if(fx(10)<.5) return;
  float j=ign(at),k=ign(at.yx+47.);
  vec2 vn=px(texelFetch(tA,clamp(ivec2(at/uK+(vec2(j,k)-.5)*.6),ivec2(0),textureSize(tA,0)-1),0).xy); vn*=min(1.,uK/max(length(vn),.01)); float ln=length(vn); bool own,spin; vec3 C=mv(vUV,own); float lc=length(C.xy); vec3 s=c; if(ln<.5&&lc<.5) return;
  // this pixel's own path. Skip anything nearer that moves differently, so the buggy never smears into the sand behind it
  if(lc>.4){ int n=clamp(int(lc*.8)+2,3,MB_N); float w0=.05; s=c*w0;
    for(int i=0;i<n;i++){ vec2 uv=vUV+C.xy*((float(i)+j)/float(n)*2.-1.)*uPx; vec3 S=mv(uv,spin);
      float w=own||spin?float(own&&spin):mix(1.,clamp(1.5-length(S.xy-C.xy)/(lc*.5+1.),0.,1.),smoothstep(.02,.09,C.z-S.z)); s+=textureLod(tCol,uv,0.).rgb*w; w0+=w; }
    s/=w0; }
  // nearer things that swept across this pixel while the shutter was open: how much of the time did they cover it?
  if(own||ln<.5||ln<lc*1.15+.5&&length(vn-C.xy)<lc*.3+.5){ o.rgb=s; return; }                        // everything here moves together, so nothing can sweep across
  int n=clamp(int(ln*.6)+2,3,MB_M); float a=0.; vec3 f=vec3(0.); vec2 d=vn/ln;
  for(int i=0;i<n;i++){ float t=(float(i)+k)/float(n)*2.-1.; vec2 uv=vUV+vn*t*uPx; vec3 S=mv(uv,spin); if(spin) continue; float ls=max(length(S.xy),.01);
    float w=smoothstep(.02,.09,C.z-S.z)*clamp(ls-abs(t)*ln+1.,0.,1.)*smoothstep(.6,.95,abs(dot(S.xy,d))/ls)*min(ln/ls,4.); if(w>0.){ f+=textureLod(tCol,uv,0.).rgb*w; a+=w; } }
  float q=1./max(float(n),a); o.rgb=s*(1.-a*q)+f*q; }`;

// ---------- [FX 10] volumetric fog, a quarter of the width and height ----------
// walk along the view ray, adding dust that is lit where the sun reaches it
SH.fogFS = `
in vec2 vUV; out vec4 o; uniform sampler2D tDepth,tShD; uniform mat4 uInv,uShVP; uniform vec3 uDust;                  // uDust: where the air is thick with dust, and how wide that place is
void main(){ float z=textureLod(tDepth,vUV,0.).r; vec4 q=uInv*vec4(vec3(vUV,z)*2.-1.,1.); vec3 P=q.xyz/q.w-uCam; float dist=length(P),j=ign(gl_FragCoord.xy); vec3 d=P/dist;
  float far=min(z>=1.?420.:dist,420.), T=1., S=0., A=0., pt=0.; 
  for(int i=0;i<FOG_N;i++){ float f=(float(i)+j)/float(FOG_N), t=far*f*f+.4, dt=t-pt; pt=t; vec3 p=uCam+d*t; vec4 g=textureLod(tGeo,p.xz/W,0.),n=textureLod(tDetL,vec3(p.xz/97.+uTime*vec2(.012,.004)+p.y*.01,0.),0.);
    float dusty=smoothstep(uDust.z,uDust.z*.4,distance(p.xz,uDust.xy)), den=mix(.0012,.0088,dusty)*exp(-max(p.y-max(g.w,0.),0.)*.17)*clamp(n.r*1.4+n.g*.6-.35,0.,2.)+mix(.00008,.00085,dusty)*exp(-p.y*.02);
    float l=1.; if(uFX[4]>.5){ l=smoothstep(-.4,1.2,p.y-g.z); vec4 q=uShVP*vec4(p,1.); if(max(abs(q.x),abs(q.y))<.98){ float sd=textureLod(tShD,q.xy*.5+.5,0.).r; l*=step(q.z*.5+.5,sd+.0008); } }
    float e=exp(-den*dt); S+=T*(1.-e)*l; A+=T*(1.-e); T*=e; }
  o=vec4(S,A,0.,z>=1.?900.:468./(2600.-z*2599.82)); }`;

// ---------- [FX 4] ambient occlusion, half the width and height ----------
// count how much nearby geometry leans over this point. The fog is fitted to the outlines here too, so the last step reads one picture for both
SH.aoFS = `
in vec2 vUV; out vec4 o; uniform sampler2D tDepth,tFog; uniform vec2 uPx,uTan;
vec3 at(vec2 uv){ float d=468./(2600.-textureLod(tDepth,uv,0.).r*2599.82); return vec3((uv*2.-1.)*uTan*d,-d); }
void main(){ vec2 uv=vUV+uPx*.5; vec3 P=at(uv); float d=-P.z, ao=1.;
  if(d<170.){ vec3 l=at(uv-vec2(uPx.x,0.))-P,r=at(uv+vec2(uPx.x,0.))-P,u=at(uv+vec2(0.,uPx.y))-P,b=at(uv-vec2(0.,uPx.y))-P; vec3 N=normalize(cross(dot(r,r)<dot(l,l)?r:-l,dot(u,u)<dot(b,b)?u:-b));
    float R=.62+d*.012, sr=min(R*.5/uTan.y/d,.16), s=0., turn=float((int(gl_FragCoord.x)&1)+2*(int(gl_FragCoord.y)&1)), a=turn*1.5708+uRnd, j=fract(turn*.25+uRnd*.618); vec2 v=vec2(cos(a),sin(a));   /* neighbours look in different directions, and the last step adds up every four */ const mat2 TURN=mat2(-.73737,.67549,-.67549,-.73737);
    for(int i=0;i<AO_N;i++){ vec3 e=at(uv+v*vec2(uPx.x/uPx.y,1.)*sr*(float(i)+.3+j*.7)/float(AO_N))-P; v=TURN*v; float q=dot(e,e); s+=max(0.,dot(e,N)-.0015*d-.01)/(q+.015)*max(0.,1.-q/(R*R))*R; }
    ao=mix(pow(clamp(1.-s*1.35/float(AO_N),0.,1.),1.6),1.,smoothstep(90.,170.,d)); }
  float D=d>2500.?900.:d; vec2 fs=vec2(textureSize(tFog,0)),q=uv*fs-.5,c=floor(q),f=q-c; vec3 s=vec3(0.);
  for(int i=0;i<4;i++){ vec2 k=vec2(i&1,i>>1); vec4 t=textureLod(tFog,(c+k+.5)/fs,0.); vec2 b=mix(1.-f,f,k); float w=(b.x*b.y+.02)/(.02+abs(t.w-D)/D); s+=vec3(t.xy,1.)*w; }
  o=vec4(ao,s.xy/s.z,D); }`;

// [FX 15] crepuscular rays: from the sun, walk outwards towards each pixel and count how much of the way is open sky.
// Whatever stands in front of the sun (a palm, a rock, the arch) leaves a dark streak behind it, and the gaps let beams through.
// vO is how much of the sky round the sun is open. All open or all covered means no beams, so they never turn into plain glare.
SH.rayVS = HEAD + `uniform sampler2D tDepth; uniform vec3 uSS; uniform vec2 uAs; out vec2 vUV; flat out float vO;
void main(){ vUV=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(vUV*2.-1.,1.,1.);
  float n=0.; for(int i=0;i<24;i++){ float a=float(i)*2.39996; n+=step(1.,textureLod(tDepth,uSS.xy+vec2(cos(a),sin(a))*(.008+.0065*float(i))/uAs,0.).r); } vO=n/24.; }`;
SH.rayFS = `in vec2 vUV; flat in float vO; out vec4 o; uniform sampler2D tDepth; uniform vec3 uSS; uniform vec2 uAs; uniform float uRnd;   // uSS: where the sun is on screen, and how strong
void main(){ vec2 d=vUV-uSS.xy; float L=length(d*uAs),j=fract(52.9829189*fract(dot(gl_FragCoord.xy+uRnd,vec2(.06711056,.00583715)))),s=0.,w=0.; d*=min(1.,.20/max(L,1e-3));
  for(int i=0;i<RAY_N;i++){ vec2 q=d*(float(i)+j)/float(RAY_N); float f=length(q*uAs),k=exp(-f*f*45.); s+=step(1.,textureLod(tDepth,uSS.xy+q,0.).r)*k; w+=k; }
  float m=smoothstep(vO*.3,min(1.,vO*1.7+.12),s/w); m=m*m*(3.-2.*m); float k=uSS.z*smoothstep(0.,.2,vO)*smoothstep(1.,.75,vO)*exp(-L*1.1)*smoothstep(0.,.07,L);
  o=vec4(m*k,(1.-m)*k,0.,1.); }`;   // light, shade

// ---------- bloom + final grade ----------
SH.brightFS = HEAD + `in vec2 vUV; out vec4 o; uniform sampler2D tA; uniform vec2 uPx; uniform float uT; void main(){ vec3 c=vec3(0.); for(int i=0;i<4;i++){ vec2 q=vec2(i&1,i>>1)*2.-1.; c+=min(texture(tA,vUV+q*uPx).rgb,vec3(24.)); } c*=.25; float l=max(c.r,max(c.g,c.b)); o=vec4(uT>0.?c*smoothstep(uT,uT*2.4,l):c,1.); }`;
SH.blurFS = HEAD + `in vec2 vUV; out vec4 o; uniform sampler2D tA; uniform vec2 uD; void main(){ vec3 c=texture(tA,vUV).rgb*.227; c+=(texture(tA,vUV+uD*1.385).rgb+texture(tA,vUV-uD*1.385).rgb)*.316; c+=(texture(tA,vUV+uD*3.231).rgb+texture(tA,vUV-uD*3.231).rgb)*.0703; o=vec4(c,1.); }`;
SH.compFS = `
in vec2 vUV; out vec4 o; uniform sampler2D tCol,tAO,tB1,tB2,tDepth,tRay; uniform mat4 uRay; uniform vec2 uHPx; uniform float uCov,uLens;
vec3 film(vec3 x){ return x*(2.51*x+.03)/(x*(2.43*x+.59)+.14); }
void main(){ ivec2 at=ivec2(gl_FragCoord.xy); vec4 sc=texelFetch(tCol,at,0); vec3 c=sc.rgb; float z=texelFetch(tDepth,at,0).r, dist=z>=1.?900.:468./(2600.-z*2599.82); vec3 d=normalize(mat3(uRay)*vec3(vUV*2.-1.,1.));
  vec3 s=vec3(0.); float ws=0.,wa=0.; vec2 q=vUV/uHPx-.5,b=floor(q),f=q-b;                     // the two half size pictures, fitted to the outlines of the full one
  for(int i=0;i<4;i++){ vec2 k=vec2(i&1,i>>1),e=mix(1.-f,f,k); vec4 t=textureLod(tAO,(b+k+.5)*uHPx,0.); float fit=1./(.01+abs(t.w-dist)/dist),w=(e.x*e.y+.02)*fit; s+=vec3(t.x*fit,t.yz*w); ws+=w; wa+=fit; }
  s/=vec3(wa,ws,ws); float l=dot(c,vec3(.3,.5,.2));
  c*=mix(1.,mix(s.x,1.,max(clamp(l*.16,0.,.45),sc.a*uCov)),fx(3));
  float g=.72,mu=dot(d,uSun),ph=min((1.-g*g)/pow(1.+g*g-2.*g*mu,1.5)*.30,1.1)+.30;
  vec3 fog=SUN*vec3(1.,.80,.58)*ph*s.y*.55+vec3(.40,.32,.28)*s.z*.50;
  c=mix(c,c*(1.-s.z)+fog,fx(9));
  vec2 beam=texture(tRay,vUV).rg*fx(14); c=c*(1.-beam.y*.45)+vec3(1.,.74,.36)*beam.x*1.35;
  c+=texture(tB1,vUV).rgb*.07+texture(tB2,vUV).rgb*.09;
  vec2 v=vUV-.5; c*=.60*uLens*(1.-dot(v,v)*.40); float lum=max(dot(c,vec3(.25,.60,.15)),1e-4);  // bright light is squeezed to fit the screen. Squeezing the brightness alone keeps colours rich, squeezing each colour looks natural: use some of both
  c=mix(clamp(film(c),0.,1.),min(c*film(vec3(lum)).g/lum,1.),.40); c=mix(vec3(dot(c,vec3(.3,.59,.11))),c,1.08); o=vec4(pow(max(c,0.),vec3(1./2.2)),1.); }`;

// ---------- smooth edges and full detail from a smaller picture ----------
// Every frame looks through a slightly different point of each pixel. Here the new picture is laid over all the earlier ones, moved to where
// things are now. After a few frames that adds up to many looks per pixel: more detail than was drawn, no stair steps and no grain.
SH.addFS = HEAD + `
in vec2 vUV; out vec4 o; uniform sampler2D tA,tHist,tDepth,tVel; uniform mat4 uRe; uniform vec4 uSz; uniform vec2 uJ; uniform float uNew,uHold;   // uSz: size drawn, size shown
vec3 Y(vec3 c){ return vec3(dot(c,vec3(.25,.5,.25)),dot(c,vec3(.5,0.,-.5)),dot(c,vec3(-.25,.5,-.25))); }   // brightness and two colour differences
vec3 RGB(vec3 c){ float t=c.x-c.z; return vec3(t+c.y,c.x+c.z,t-c.y); }
vec3 old(vec2 uv){                                                                       // a sharp read between pixels, or moving things would turn soft. Ground that rushes past gets a plain read, because this one would build up ripples there
  vec2 z=uSz.zw,p=uv*z,c=floor(p-.5)+.5,f=p-c,w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f),w=w1+w2,a=(c-1.)/z,b=(c+w2/w)/z,e=(c+2.)/z;
  vec4 r=vec4(textureLod(tHist,b,0.).rgb,1.)*w.x*w.y+vec4(textureLod(tHist,vec2(b.x,a.y),0.).rgb,1.)*w.x*w0.y+vec4(textureLod(tHist,vec2(a.x,b.y),0.).rgb,1.)*w0.x*w.y+vec4(textureLod(tHist,vec2(e.x,b.y),0.).rgb,1.)*w3.x*w.y+vec4(textureLod(tHist,vec2(b.x,e.y),0.).rgb,1.)*w.x*w3.y;
  return clamp(r.rgb/r.a,0.,1.); }
void main(){ vec2 S=vUV*uSz.xy+uJ,k=uSz.zw/uSz.xy; ivec2 c=ivec2(floor(S)),m=ivec2(uSz.xy)-1,at=clamp(c,ivec2(0),m); float zn=texelFetch(tDepth,at,0).r;
  for(int i=0;i<4;i++){ ivec2 q=clamp(c+ivec2(i&1,i>>1)*2-1,ivec2(0),m); float z=texelFetch(tDepth,q,0).r; if(z<zn){zn=z;at=q;} }                    // edges move with whatever is in front
  // flames, sparks and ghosts (flash) and turning wheels keep up with the camera, so they are looked up where they are
  vec4 t=texelFetch(tVel,at,0); vec2 u=(vec2(at)+.5-uJ)/uSz.xy,mv; bool flash=t.a>.4&&t.a<.9,spin=t.a>.2&&t.a<.4;
  if(t.a>.9){ vec2 e=t.xy*2.-1.; mv=e*abs(e)*.25*uHold; } else if(flash||spin) mv=vec2(0.); else { vec4 q=uRe*vec4(u*2.-1.,zn*2.-1.,1.); mv=u-(q.xy/q.w*.5+.5); }
  float speed=length(mv*uSz.zw), quick=smoothstep(4.,14.,speed);
  // s: only what lies right here, to add to the old picture. g: a smooth blend, for places without a past, and a wide one for ground that rushes past, which is blurred anyway
  vec3 s=vec3(0.),g=s,a=s,b=s,lo=vec3(9.),hi=-lo; float ws=1e-5,wg=0.,wm=0.,soft=mix(2.4,1.,quick);
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ ivec2 i=c+ivec2(x,y); vec3 v=Y(texelFetch(tA,clamp(i,ivec2(0),m),0).rgb); vec2 d=vec2(i)+.5-S; float w=exp(-1.6*dot(d*k,d*k)), q=exp(-soft*dot(d,d));
    s+=v*w; ws+=w; g+=v*q; wg+=q; wm=max(wm,w); a+=v; b+=v*v; lo=min(lo,v); hi=max(hi,v); }
  s/=ws; g/=wg; vec2 p=vUV-mv; if(uNew>.5||p.x<0.||p.y<0.||p.x>1.||p.y>1.){ o=vec4(RGB(g),1.); return; }
  // where the old picture shows something that is no longer there, pull it back to the colours around this pixel now
  a/=9.; vec3 dev=sqrt(max(b/9.-a*a,0.))*GAM+.002, h=Y(quick>=1.?textureLod(tHist,p,0.).rgb:mix(old(p),textureLod(tHist,p,0.).rgb,quick)), e=h-a; float r=max(abs(e.x/dev.x),max(abs(e.y/dev.y),abs(e.z/dev.z))); if(r>1.) h=a+e/r; h=clamp(h,lo-.004,hi+.004);
  // ground that comes at you fast grows from frame to frame, and so would any grain in its old picture: forget that sooner
  float fresh=mix(mix(.09,.16,clamp(speed*.05,0.,1.))*mix(clamp(wm*1.15,.12,1.),1.,quick),.45,smoothstep(10.,45.,speed));
  float off=flash?1.:smoothstep(1.2,3.5,r); o=vec4(RGB(mix(h,mix(s,g,max(off,quick)),mix(fresh,flash?.35:.5,off))),1.); }`;                    // the less the old picture fits, the more the new one counts
// the last step: a touch of sharpening where there is room for it, and a little noise so smooth skies show no bands
SH.outFS = HEAD + `in vec2 vUV; out vec4 o; uniform sampler2D tA; uniform float uShp,uRnd; vec3 f(ivec2 q){ return texelFetch(tA,clamp(q,ivec2(0),textureSize(tA,0)-1),0).rgb; }
void main(){ ivec2 p=ivec2(gl_FragCoord.xy); vec3 c=f(p),a=f(p+ivec2(0,1)),b=f(p-ivec2(0,1)),d=f(p+ivec2(1,0)),e=f(p-ivec2(1,0)),lo=min(c,min(min(a,b),min(d,e))),hi=max(c,max(max(a,b),max(d,e)));
  vec3 w=sqrt(clamp(min(lo,1.-hi)/max(hi,1e-3),0.,1.))*uShp; c=(c-(a+b+d+e)*w.g)/(1.-4.*w.g);
  o=vec4(c+(fract(52.9829189*fract(dot(gl_FragCoord.xy+uRnd,vec2(.06711056,.00583715))))-.5)/255.,1.); }`;

// the quick surface programs, aimed at the folded picture of the surroundings instead of the screen
const FOLDED = `uniform vec3 uEP; vec4 foldP(vec3 p){ vec3 q=p-uEP; float l=length(q); q/=max(l,1e-3); return vec4(q.xz/(1.+max(q.y,-.8))/1.75,q.y<-.70?2.:l/1400.-1.,1.); }\n`;
SH.terES = SH.terVS.replace('void main(){', FOLDED + 'void main(){').replace('uVP*vec4(vW,1.); }', 'foldP(vW); }');
SH.objES = SH.objVS.replace('void main(){', FOLDED + 'void main(){').replace('gl_Position=uVP*w', 'gl_Position=foldP(vW)');

// [FX 20] what a lamp sees, folded into a disc with straight down in the middle. Depth is the distance to the lamp.
SH.lampVS = SH.objVS.replace('void main(){', 'uniform vec4 uLP;\nvoid main(){').replace('gl_Position=uVP*w', 'vec3 q=vW-uLP.xyz; float l=length(q); q/=max(l,1e-3); gl_Position=vec4(q.xz/(1.-min(q.y,.8))/1.75,q.y>.68?2.:l/uLP.w*2.-1.,1.)');
SH.lampFS = HEAD + `in vec3 vW; uniform vec4 uLP; uniform float uES; out vec4 o;
void main(){ vec3 q=vW-uLP.xyz; float l=length(q); q/=l; if(q.y>.66) discard; vec2 e=q.xz/(1.-q.y)/1.75*.5+.5-gl_FragCoord.xy/uES; if(dot(e,e)>.004) discard; gl_FragDepth=min(l/uLP.w,1.); o=vec4(1.); }`;
// [FX 19] bake once at load: from every cell look in 48 directions and ask the distance field whether the car is in the way
SH.occFS = HEAD + `in vec2 vUV; out vec4 o; uniform highp sampler3D tSdf; uniform float uZ; const vec3 LO=vec3(-2.6,-.4,-3.7), HI=vec3(2.6,2.9,3.6);
float D(vec3 p){ return textureLod(tSdf,(p-LO)/(HI-LO),0.).r; }
void main(){ vec3 p=mix(LO,HI,vec3(vUV,uZ)); float d=D(p); const vec2 e=vec2(.13,0.);
  if(d<.05){ vec3 g=vec3(D(p+e.xyy)-D(p-e.xyy),D(p+e.yxy)-D(p-e.yxy),D(p+e.yyx)-D(p-e.yyx)); p+=g/max(length(g),1e-3)*(.05-d); }   // cells inside the metal speak for the skin nearest to them
  float m=0.; vec3 v=vec3(0.);
  for(int i=0;i<48;i++){ float y=1.-(float(i)+.5)/24., a=float(i)*2.39996, r=sqrt(1.-y*y); vec3 w=vec3(cos(a)*r,y,sin(a)*r); float s=1.,t=.12;
    for(int k=0;k<8;k++){ s=min(s,.5+D(p+w*t)/(t*.45)); t*=1.52; } float b=1.-clamp(s,0.,1.); m+=b; v+=w*b; }
  m/=48.; v/=48.; o=vec4(clamp(v*2.+.5,0.,1.),m); }`;
