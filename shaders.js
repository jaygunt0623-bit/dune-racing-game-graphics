// All GPU programs. The twenty effects are tagged [FX 1] ... [FX 20] so you can find each one.
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray; precision highp sampler2DShadow;
`;

// ---------- shared by every surface shader ----------
const COMMON = `
const float W=1024.;
uniform vec3 uSun,uCam; uniform float uTime;
uniform float uFX[20]; uniform int uSplitI; uniform float uSplitX;
uniform sampler2D tGeo,tMat,tShD; uniform sampler2DArray tDet; uniform sampler2DShadow tShC;
uniform mat4 uShVP; uniform float uShR; uniform vec3 uLakeP;
const vec3 SUN=vec3(1.,.73,.44)*4.3;
const vec3 AMB=vec3(.40,.50,.66)*.80;
const vec3 BOUNCE=vec3(.62,.36,.18)*.62;

// is effect i on for this pixel? (left of the compare line the chosen effect is off)
float fx(int i){ return (i==uSplitI && gl_FragCoord.x<uSplitX) ? 0. : uFX[i]; }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }

vec3 sky(vec3 d){
  float h=max(d.y,0.), mu=dot(d,uSun);
  if(fx(13)<.5) return mix(vec3(.62,.60,.56),vec3(.30,.36,.42),smoothstep(0.,.7,h));   // off: a plain painted gradient
  // [FX 14] Rayleigh scattering: air bends blue light far more than red (1/wavelength^4), so a short look up is blue
  // and a long look along the horizon has lost its blue. Dust adds the pale glow round the sun (Mie scattering).
  const vec3 R=vec3(.049,.114,.278), M=vec3(.030,.040,.058);
  float air=1./(h+.075*exp(-h*7.)+.02);
  vec3 lit=exp(-(R+M)*mix(4.3,.7,smoothstep(0.,.62,h)));                                 // sunlight left after its own trip through the air
  float g=.74, pm=(1.-g*g)/pow(1.+g*g-2.*g*mu,1.5);
  vec3 c=lit*(R*.75*(1.+mu*mu)+M*pm*.62)/(R+M)*(1.-exp(-(R+M)*air))*1.42*vec3(1.03,mix(.80,.86,smoothstep(.0,.6,h)),1.10);   // ozone takes out a little green
  return c+vec3(.20,.135,.085)*exp(-h*5.)+vec3(1.,.62,.3)*pow(max(mu,0.),60.)*.35;
}
// what a shiny surface sees: sky above, sunlit sand below, blurrier as roughness rises
vec3 env(vec3 d,float r){
  float w=.03+r*.7;
  vec3 up=sky(normalize(vec3(d.x,abs(d.y)+r*.25,d.z)));
  float dune=(textureLod(tDet,vec3(atan(d.z,d.x)*.6366,.3,0.),1.+r*5.).r-.4)*.16*(1.-r);
  vec3 gr=mix(vec3(.62,.33,.15),vec3(.22,.11,.055),clamp(-d.y*1.3,0.,1.))*1.15;
  return mix(gr,up,smoothstep(-w,w,d.y-dune));
}
// [FX 12] dynamic reflections and [FX 13] image based lighting read one picture of everything around the buggy, redrawn every frame.
// The picture is folded into a disc: straight up is the middle, the horizon a ring, the ground just outside it.
const float FOLD=1.75; vec3 gP=vec3(1e6);
uniform vec4 uEnv;                                                                       // where it was taken, and its number of mip levels
#ifdef ENVMAP
uniform vec3 uEP; uniform float uES;
// the tile right below folds inside out and would cover the whole picture, so drop pixels that ended up in the wrong place
bool misfolded(vec3 P){ vec3 d=normalize(P-uEP); if(d.y<-.72) return true; vec2 e=d.xz/(1.+d.y)/FOLD*.5+.5-gl_FragCoord.xy/uES; return dot(e,e)>.004; }
#endif
#if defined(ENVMAP) || defined(CLIP)
vec3 envR(vec3 d,float r){ return env(d,r); }
vec3 ambient(vec3 N){ return mix(BOUNCE,AMB,N.y*.5+.5); }
#else
uniform sampler2D tEnv;
vec2 fold(vec3 d){ return d.xz/(1.+d.y)/FOLD*.5+.5; }
vec3 envR(vec3 d,float r){ vec3 c=env(d,r); float k=uEnv.w>0.?fx(11)*(1.-smoothstep(16.,34.,distance(gP,uEnv.xyz)))*smoothstep(-.52,-.40,d.y):0.;
  return k>0.?mix(c,textureLod(tEnv,fold(d),max(r-.04,0.)*7.5).rgb,k):c; }
vec3 ambient(vec3 N){ if(fx(12)<.5) return (AMB+BOUNCE)*.5; vec3 h=mix(BOUNCE,AMB,N.y*.5+.5); if(uEnv.w<1.) return h;
  vec3 n=normalize(vec3(N.x,max(N.y*.8+.12,-.35),N.z)); vec3 e=textureLod(tEnv,fold(n),uEnv.w-2.4).rgb;   // very blurred, so it holds the light arriving from that whole side
  return mix(h,mix(h,e*vec3(1.40,1.62,1.95),.75),1.-smoothstep(40.,90.,distance(gP,uEnv.xyz))); }
#endif
vec3 haze(vec3 c,vec3 P){
  vec3 v=P-uCam; float d=length(v); v/=max(d,.001);
  float a=1.-exp(-pow(d/760.,1.6));
  return mix(c,sky(normalize(vec3(v.x,max(v.y,.015),v.z))),a);
}

// [FX 5] soft directional shadows: big dune shadows from a swept height field, object shadows
// from a shadow map. A blocker search widens the blur with distance from the caster.
float duneShadow(vec3 p){ return smoothstep(0.,.55,p.y-texture(tGeo,p.xz/W).z+.08); }
float shadow(vec3 P,vec3 N){
  if(fx(4)<.5) return 1.;
  float t=duneShadow(P);
  vec4 q=uShVP*vec4(P+N*.05+uSun*.04,1.); vec3 s=q.xyz*.5+.5;
  float e=max(abs(q.x),abs(q.y));
  if(e>.98||t<.004||s.z>1.) return t;
  float a0=ign(gl_FragCoord.xy)*6.2832, zb=0., n=0.;
  for(int i=0;i<TAPS_B;i++){ float r=sqrt((float(i)+.5)/float(TAPS_B)),a=a0+float(i)*2.39996;
    float d=textureLod(tShD,s.xy+vec2(cos(a),sin(a))*r*.55/uShR,0.).r;
    if(d<s.z-.0006){zb+=d;n+=1.;} }
  if(n<.5) return t;
  float pen=clamp((s.z-zb/n)*300.*.075,.05,.62)/uShR, sum=0.;
  for(int i=0;i<TAPS_S;i++){ float r=sqrt((float(i)+.5)/float(TAPS_S)),a=a0+float(i)*2.39996;
    sum+=texture(tShC,vec3(s.xy+vec2(cos(a),sin(a))*r*pen,s.z-.0005)); }
  return t*mix(sum/float(TAPS_S),1.,smoothstep(.82,.98,e));
}

// [FX 8] water caustics: two drifting copies of a light web, keep the darker of each
float caustic(vec3 P){
  vec2 q=(P.xz-uSun.xz/uSun.y*P.y*.7)*.16;
  float a=texture(tDet,vec3(q+uTime*vec2(.021,.013),5.)).b, b=texture(tDet,vec3(q*1.13+vec2(.37,.61)-uTime*vec2(.017,.022),5.)).b;
  return min(a,b)+.18*a*b;
}
vec3 water_light(vec3 P,vec3 N,float sh){
  float under=smoothstep(.02,-.22,P.y), near=smoothstep(2.6,.2,P.y)*step(0.,P.y);
  float lake=step(distance(P.xz,uLakeP.xy),uLakeP.z);
  float up=clamp(N.y*.8+.3,0.,1.);
  return SUN*caustic(P)*fx(7)*sh*lake*(under*up*10.*mix(.25,1.,smoothstep(.4,1.,-P.y))*exp(P.y*.22)+near*(1.-up)*.35);
}
vec3 absorb(vec3 c,vec3 P){ return P.y<0. ? c*exp(P.y*vec3(.62,.16,.13)) : c; }

// up to three glowing lights from buggy powers, so fire and lightning colour the sand
uniform vec4 uPL[3]; uniform vec3 uPC[3];
vec3 powerLight(vec3 P,vec3 N){ vec3 s=vec3(0.); for(int i=0;i<3;i++){ vec3 d=uPL[i].xyz-P; float q=dot(d,d),r=uPL[i].w; if(q<r*r){ float a=1.-q/(r*r); s+=uPC[i]*a*a*(.3+.7*max(dot(N,normalize(d)),0.))/(1.+q*.10); } } return s; }

// [FX 19] 3-D occlusion: a block of 40 x 26 x 56 cells rides along with every car. Each cell knows how much of the sky the car hides
// from there, and on which side. Unlike effect 4 it needs nothing on screen, so it holds under the car and out of view.
// [FX 20] positional shadows: a light with a place in the world sees the scene from there. What it cannot see is in shadow.
uniform vec4 uHL; uniform vec3 uHC; uniform mat4 uHM; vec3 gShine=vec3(0.);              // headlights: place and reach, colour, view; and the glints lamps make
#if defined(ENVMAP) || defined(CLIP)
float occlude(vec3 P,vec3 N){ return 1.; }
float lampShadow(int i,vec3 P,vec3 N){ return 1.; }
float headShadow(vec3 P,vec3 N){ return 1.; }
#else
uniform highp sampler3D tOcc; uniform mat4 uOM[4]; uniform int uON; uniform highp sampler2DArrayShadow tLamp;
const vec3 OLO=vec3(-2.6,-.4,-3.7), OHI=vec3(2.6,2.9,3.6);
float occlude(vec3 P,vec3 N){ if(fx(18)<.5) return 1.; float v=1.;
  for(int i=0;i<uON;i++){ vec3 q=(uOM[i]*vec4(P,1.)).xyz, n=mat3(uOM[i])*N, t=(q+n*.11-OLO)/(OHI-OLO), e=min(t,1.-t); float m=min(e.x,min(e.y,e.z)); if(m<=0.) continue;
    vec4 o=texture(tOcc,t); v*=1.-clamp(o.a+dot(o.rgb-.5,n),0.,1.)*smoothstep(0.,.16,m)*.96; }
  return pow(v,1.7); }   // a little steeper than life, so the soft edge that shows beside the car is easy to see
float lampTaps(vec2 uv,float layer,float z,float wide){ float a=ign(gl_FragCoord.xy)*6.2832,s=0.;
  for(int i=0;i<LAMP_N;i++){ float r=sqrt((float(i)+.5)/float(LAMP_N)),b=a+float(i)*2.39996; s+=texture(tLamp,vec4(uv+vec2(cos(b),sin(b))*r*wide,layer,z)); } return s/float(LAMP_N); }
// lamps look down into a disc: straight below is the middle, the horizon a ring, and it reaches a little above that
float lampShadow(int i,vec3 P,vec3 N){ vec3 q=P+N*.05-uPL[i].xyz; float l=length(q); q/=l; if(q.y>.48) return 1.;
  return mix(lampTaps(q.xz/(1.-q.y)/FOLD*.5+.5,float(i+1),l/uPL[i].w-.004,.004+.010*l/uPL[i].w),1.,smoothstep(.25,.48,q.y)); }
float headShadow(vec3 P,vec3 N){ vec4 q=uHM*vec4(P+N*.05,1.); vec3 s=q.xyz/q.w*.5+.5; return lampTaps(s.xy,0.,s.z-.00006,.0035); }
#endif
vec3 lampLight(vec3 P,vec3 N,vec3 V){ vec3 s=vec3(0.); float on=fx(19);
  for(int i=0;i<3;i++){ vec3 d=uPL[i].xyz-P; float q=dot(d,d),r=uPL[i].w; if(q>=r*r) continue; d=normalize(d); float a=1.-q/(r*r),nl=max(dot(N,d),0.),k=on>.5?lampShadow(i,P,N):1.; vec3 c=uPC[i]*a*a/(1.+q*.10);
    s+=c*(.10+(.20+.70*nl)*k); gShine+=c*k*step(.001,nl)*pow(max(dot(N,normalize(d+V)),0.),240.)*9.; }
  if(uHL.w>0.){ vec4 q=uHM*vec4(P,1.); if(q.w>.3){ vec2 n=q.xy/q.w; vec3 d=uHL.xyz-P; float l=length(d),k=smoothstep(1.,.2,length(n*vec2(1.,1.5)))*smoothstep(uHL.w,uHL.w*.3,l)/(1.+l*l*.004);
    if(k>.003) s+=uHC*k*(.34+.66*max(dot(N,d/l),0.))*(on>.5?headShadow(P,N):1.); } }
  return s; }

vec3 brdf(vec3 alb,float rough,float metal,vec3 N,vec3 V,float sh,float ao){
  vec3 H=normalize(uSun+V); float NL=max(dot(N,uSun),0.),NV=max(dot(N,V),.03),NH=max(dot(N,H),0.),VH=max(dot(V,H),0.);
  vec3 F0=mix(vec3(.04),alb,metal); float a=max(rough*rough,.004),a2=a*a,d=NH*NH*(a2-1.)+1.,k=a*.5;
  vec3 F=F0+(1.-F0)*pow(1.-VH,5.);
  vec3 sp=min(a2/(3.1416*d*d),60.)*.25/((NL*(1.-k)+k)*(NV*(1.-k)+k))*F;
  vec3 dif=alb*(1.-metal);
  vec3 hemi=ambient(N);
  vec3 Fe=F0+(max(vec3(1.-rough),F0)-F0)*pow(1.-NV,5.);
  return (dif+sp*3.1416)*SUN*NL*sh*.62 + dif*hemi*ao + envR(reflect(-V,N),rough)*Fe*ao*mix(1.,.55+.45*sh,rough);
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

// ---------- terrain ----------
SH.terVS = HEAD + `
layout(location=0) in vec2 aP; uniform mat4 uVP; uniform vec3 uLvl; uniform vec2 uFocus; uniform float uHalf,uEro; uniform highp sampler2D tH; out vec3 vW; flat out float vL;
float H(vec2 p){ vec2 f=floor(p),t=p-f; ivec2 i=ivec2(f); 
  vec2 k=vec2(uEro,1.-uEro);                                                     // [FX 16] heights after the rain, or before it
  float a=dot(texelFetch(tH,i&1023,0).rg,k),b=dot(texelFetch(tH,(i+ivec2(1,0))&1023,0).rg,k),c=dot(texelFetch(tH,(i+ivec2(0,1))&1023,0).rg,k),d=dot(texelFetch(tH,(i+ivec2(1,1))&1023,0).rg,k);
  return mix(mix(a,b,t.x),mix(c,d,t.x),t.y); }
// [FX 18] geometry clipmaps: the same small grid drawn five times, each ring twice as coarse as the one inside it.
// Near its edge a ring slides onto the coarser grid, so there is no crack or pop.
void main(){ vL=uLvl.z; vec2 p=uLvl.xy+aP*uLvl.z, d=abs(p-uFocus)/uLvl.z;
  float m=smoothstep(uHalf*.66,uHalf-9.,max(d.x,d.y)); p-=mod(aP,2.)*uLvl.z*m;
  vW=vec3(p.x,H(p),p.y); gl_Position=uVP*vec4(vW,1.); }`;

SH.terFS = `
in vec3 vW; flat in float vL; out vec4 o; uniform highp sampler2D tH; uniform float uEro,uRings; uniform sampler2D tTrk; uniform vec3 uTrk; uniform float uClip;
void main(){
#ifdef CLIP
  if(vW.y<-.06) discard;
#endif
#ifdef ENVMAP
  if(misfolded(vW)) discard;
#endif
  gP=vW; vec2 w=vW.xz; vec4 g=texture(tGeo,w/W), m=texture(tMat,w/W);
  vec3 N=normalize(vec3(g.x,sqrt(max(0.,1.-dot(g.xy,g.xy))),g.y)), V=normalize(uCam-vW); float dist=length(uCam-vW);
  float ao=m.a;
  // where rain ran, read between the four nearest height samples; without erosion the slope comes from the untouched heights
  vec2 hf=w-floor(w); ivec2 hi=ivec2(floor(w)); vec4 h0=texelFetch(tH,hi&1023,0),h1=texelFetch(tH,(hi+ivec2(1,0))&1023,0),h2=texelFetch(tH,(hi+ivec2(0,1))&1023,0),h3=texelFetch(tH,(hi+ivec2(1,1))&1023,0);
  float flow=mix(mix(h0.b,h1.b,hf.x),mix(h2.b,h3.b,hf.x),hf.y)*uEro;
  if(uEro<.5) N=normalize(vec3(-mix(h1.g-h0.g,h3.g-h2.g,hf.y),1.,-mix(h2.g-h0.g,h3.g-h1.g,hf.x)));
  float tr=m.r,ck=m.g,rk=m.b, steep=1.-N.y;
  float wet=smoothstep(.75,.0,vW.y);

  // [FX 1] procedural noise: start from one flat orange, then break it up at four sizes
  vec3 flatC=vec3(.68,.285,.090), alb=flatC;
  vec4 nA=texture(tDet,vec3(w/211.,0.)),nB=texture(tDet,vec3(w/23.,0.)),nC=texture(tDet,vec3(w/2.7,0.));
  float grain=texture(tDet,vec3(w/.93,0.)).b;
  vec3 sand=mix(vec3(.56,.205,.060),vec3(.80,.375,.130),clamp(nA.r*1.5-.25+(nB.r-.5)*.7,0.,1.));
  sand*=.86+.28*nC.g; sand=mix(sand,vec3(.36,.13,.05),smoothstep(.58,.85,nB.g+nC.r*.25)*.35);
  sand*=1.+(grain-.5)*.85*smoothstep(45.,2.,dist);
  vec3 packed=mix(vec3(.42,.195,.085),vec3(.60,.315,.150),nB.r)*(.8+.4*nC.r);
  vec4 cr=texture(tDet,vec3(w/6.5,2.));
  vec3 salt=mix(vec3(.60,.44,.30),vec3(.76,.61,.45),nB.r+nC.g*.4-.2)*mix(.30,1.,mix(cr.a,1.,.15))*(.9+.2*grain);
  float strata=texture(tDet,vec3(vW.y*.045+nA.r*.06,nB.r*.04,0.)).r;
  vec3 rock=mix(vec3(.30,.115,.055),vec3(.68,.36,.18),smoothstep(.3,.72,strata))*(.7+.6*nC.r);
  // [FX 17] texture splatting: a map says how much of each material belongs here, and each material also has a height.
  // The taller one wins, so sand settles between stones and in the cracks of the salt, and never fades like fog.
  vec4 gv=texture(tDet,vec3(w/3.4,2.)); vec3 mud=mix(vec3(.24,.10,.05),vec3(.56,.31,.17),gv.a*.7+nC.r*.4)*(.55+.6*smoothstep(0.,.3,gv.b));
  float sp=fx(16); vec4 want=vec4(tr*.9,ck,rk,smoothstep(.42,.95,flow)*.95*(1.-tr)*(1.-ck)), tall=vec4(nC.r*.8+nB.r*.3,cr.b*1.1,strata*.5+nC.r*.6,gv.b*1.1), wt=want;
  { vec4 e=want*1.6+tall*.75*step(.01,want); float base=(1.-max(max(want.x,want.y),max(want.z,want.w)))*1.6+nC.g*.55, top=max(base,max(max(e.x,e.y),max(e.z,e.w)))-.22; vec4 k=max(e-top,0.)*step(.01,want); float b0=max(base-top,0.); wt=k/(dot(k,vec4(1.))+b0+1e-4); }
  wt*=sp; tr*=sp; ck=wt.y; rk=wt.z; float gr_=wt.w;
  vec3 full=sand*(1.-dot(wt,vec4(1.)))+packed*wt.x+salt*wt.y+rock*wt.z+mud*wt.w;
  vec3 plain=mix(flatC,vec3(.72,.56,.40),ck); plain=mix(plain,vec3(.46,.20,.09),rk);
  alb=mix(plain,full,fx(0));

  // [FX 2] normal mapping: wind ripples, cracked salt, rough rock
  float near=exp(-dist/70.), far=exp(-dist/260.);
  vec2 rw=mat2(.94,.34,-.34,.94)*w;
  vec4 r1=texture(tDet,vec3(rw/6.2,1.)),r2=texture(tDet,vec3(rw.yx*vec2(1,-1)/17.3+nA.rg*.4,1.));
  vec2 gs=(r1.rg*2.-1.)*near*1.0; gs=mat2(.94,-.34,.34,.94)*gs; gs+=(r2.rg*2.-1.)*far*.35;
  gs*=(1.-smoothstep(.10,.24,steep))*(1.-tr*.72);
  vec2 gc=(cr.rg*2.-1.)*1.5*mix(far,near,.4);
  vec2 rp=abs(N.x)>abs(N.z)?vec2(vW.z,vW.y):vec2(vW.x,vW.y); vec2 gr=(texture(tDet,vec3(rp/9.,3.)).rg*2.-1.)*1.8*far;
  vec2 gg=mix(mix(mix(gs,(gv.rg*2.-1.)*1.3*near,gr_),gc,ck),gr,rk);
  // tyre ruts pressed into the sand
  float rut=0.; vec2 q=abs(w-uTrk.xy); 
  if(max(q.x,q.y)<uTrk.z*.5-1.5){ float e=.11; vec2 t=w/uTrk.z; rut=texture(tTrk,t).r;
    vec2 gt=vec2(texture(tTrk,t+vec2(e/uTrk.z,0.)).r-rut,texture(tTrk,t+vec2(0.,e/uTrk.z)).r-rut); gg-=gt*1.1*(1.-ck*.6); alb*=1.-rut*.26; }
  gg*=fx(1);
  vec3 Nm=N; N=normalize(N-vec3(gg.x,gg.x*N.x+gg.y*N.z,gg.y)*.62);

  // [FX 3] roughness: dry sand is matte, wet sand and salt crust shine
  float ro=mix(.92,.62,ck); ro=mix(ro,.80-.25*nC.r,rk); ro=mix(ro,.16+.35*nC.g,wet*(1.-rk*.5)); ro=mix(.75,ro,fx(2));
  alb*=mix(1.,.52,wet);
  float sh=shadow(vW,N);
  float o3=occlude(vW,Nm)*(1.-mix(mix(h0.a,h1.a,hf.x),mix(h2.a,h3.a,hf.x),hf.y)*fx(18));
  vec3 c=brdf(alb,ro,0.,N,V,sh,mix(1.,ao,fx(3))*o3);
  // sun glitter on individual grains
  float gl=step(.93,texture(tDet,vec3(w/.41+V.xz*.25,0.)).b)*pow(max(dot(N,normalize(uSun+V)),0.),10.)*near*(1.-tr)*(1.-rk);
  c+=SUN*gl*.5*sh*fx(0);
  // [FX 9] fresnel rim, a gentle glow along dune crests
  c+=vec3(1.,.55,.26)*pow(1.-max(dot(N,V),0.),5.)*.42*fx(8)*(.3+.7*sh);
  c+=alb*lampLight(vW,N,V);
  c+=alb*water_light(vW,N,sh); c=absorb(c,vW);
  if(uRings>.5){ float l=log2(vL); vec3 k=l<.5?vec3(.95,.25,.18):l<1.5?vec3(1.,.62,.12):l<2.5?vec3(.35,.75,.30):l<3.5?vec3(.15,.60,.75):vec3(.50,.36,.80); vec2 q=abs(fract(w/vL-.5)-.5)/max(fwidth(w/vL),1e-4); float ln=1.-min(min(q.x,q.y),1.); c=mix(c,k*(.25+1.1*dot(c,vec3(.33))),.80)*(1.-.75*ln*smoothstep(1.5,.4,max(fwidth(w.x/vL),fwidth(w.y/vL)))); }
  o=vec4(haze(c,vW),1.);
}`;

// ---------- cars, rocks, cloth, palms, metal ----------
const SWAY = `
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec3 aCol; layout(location=3) in vec3 aMat; layout(location=4) in vec2 aAux;
uniform mat4 uVP,uM; uniform float uTime; invariant gl_Position;
void sway(inout vec3 p,inout vec3 n){   // flags ripple, leaves nod
  if(aMat.z>1.5&&aMat.z<2.5){ vec3 T=normalize(cross(vec3(0.,1.,0.),n)+1e-4); float u=dot(p,T),k=3.1,s=uTime*6.2+aAux.y;
    float a=aAux.x*.17; float d=a*(sin(u*k-s+p.y*1.1)+.45*sin(u*k*2.1-s*1.43+p.y*2.3)); float dd=a*k*(cos(u*k-s+p.y*1.1)+.94*cos(u*k*2.1-s*1.43+p.y*2.3));
    p+=n*d; n=normalize(n-T*dd); }
  if(aMat.z>6.5&&aMat.z<7.5){ p+=vec3(sin(uTime*1.7+p.x*.4+p.y),cos(uTime*2.1+p.z*.5)*.7,cos(uTime*1.3+p.z*.4))*.09*aAux.x; } }`;
SH.objVS = HEAD + SWAY + `out vec3 vW,vL,vN,vNL,vC; out vec3 vM;
void main(){ vec3 p=aPos,n=aNor; sway(p,n); vL=p; vNL=n; vec4 w=uM*vec4(p,1.); vW=w.xyz; vN=mat3(uM)*n; vC=aCol; vM=aMat; gl_Position=uVP*w; }`;
SH.depthFS = HEAD + `out vec4 o; void main(){ o=vec4(1.); }`;

SH.objFS = `
in vec3 vW,vL,vN,vNL,vC,vM; out vec4 o; uniform mat4 uM; uniform float uGlow; uniform vec4 uAura; uniform float uGhost; uniform vec3 uC2; uniform float uBrk;
vec4 tri(vec3 p,vec3 b,float l){ return texture(tDet,vec3(p.zy,l))*b.x+texture(tDet,vec3(p.xz,l))*b.y+texture(tDet,vec3(p.xy,l))*b.z; }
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
#ifdef CLIP
  if(vW.y<-.06) discard;
#endif
#ifdef ENVMAP
  if(misfolded(vW)) discard;
#endif
  gP=vW; float ty=floor(vM.z+.5), rough=vM.x, metal=vM.y; vec3 V=normalize(uCam-vW), N=normalize(vN), NL=normalize(vNL), alb=vC;
  float dist=length(uCam-vW); bool thin=ty==2.||ty==7.;
  vec3 fN=cross(dFdx(vW),dFdy(vW)); if(dot(fN,V)<0.) fN=-fN; if(dot(N,fN)<0.){N=-N;NL=-NL;}   // always face the viewer
  if(ty==6.){ o=vec4(haze(vC*uGlow,vW),1.); return; }
  vec3 b=pow(abs(NL),vec3(4.)); b/=b.x+b.y+b.z;
  vec4 n1=tri(vL*(ty==1.?.11:.55),b,0.), n2=tri(vL*(ty==1.?.6:2.3),b,0.);

  // [FX 1] procedural noise colour, [FX 3] roughness map
  vec3 pl=alb; float r=rough,mt=metal;
  if(ty==1.){ float st=texture(tDet,vec3(vL.y*.07+n1.r*.10,.4,0.)).r; alb*=mix(vec3(.50,.40,.36),vec3(1.35,1.25,1.15),smoothstep(.32,.68,st))*(.6+.8*n2.r);
    alb=mix(alb,vec3(.74,.42,.20),smoothstep(.62,.95,N.y+(n2.g-.5)*.5)*.75); r=rough-.2*n2.g; }
  else if(ty==5.){ float k=smoothstep(.44,.58,n1.r*.65+n2.r*.45); alb=mix(mix(vec3(.13,.042,.018),vec3(.43,.15,.045),n2.g),vC,k*.75)*(.65+.7*n2.b);
    r=mix(.97,.34,k); mt=mix(.05,.8,k); }
  else if(ty==0.){ float dust=smoothstep(.95,.25,vL.y+(n1.r-.5)*.8)*.75+smoothstep(.55,.8,n1.g)*.22; float chip=smoothstep(.735,.77,n2.r*.6+n1.g*.45);
    alb=mix(alb,vec3(.56,.32,.16),dust*.75*(1.-step(20.,vL.y))); alb=mix(alb,vec3(.20,.085,.04),chip); r=mix(rough,.85,clamp(dust+chip,0.,1.)); }
  else if(ty==4.){ r=rough+smoothstep(.5,.8,n1.g)*.16+n2.r*.04; }
  else if(ty==3.){ alb=mix(alb,vec3(.30,.15,.07),smoothstep(.45,.85,n1.r+n2.g*.3)*.30); r=.9-.15*n2.r; }
  float coat=0.; vec3 lampG=vec3(0.);
  if(ty==10.){ vec3 A; float R1,M1; carPaint(vL,NL,max(length(fwidth(vL)),1e-4)*.8,A,R1,M1,coat,lampG); pl=A; alb=A; r=R1; mt=M1;
    float dust=smoothstep(.95,.42,vL.y+(n1.r-.5)*.55)*.62+smoothstep(.58,.85,n1.g)*.10+smoothstep(.6,.95,NL.y)*n2.g*.08; dust*=clamp(1.-dot(lampG,vec3(.1)),0.,1.);
    alb=mix(alb,vec3(.50,.28,.14),dust); r=mix(r,.85,dust); mt*=1.-dust; coat*=1.-dust*.92; }
  else if(ty!=0.&&ty!=1.&&ty!=3.&&ty!=4.&&ty!=5.) alb*=.72+.56*n2.r;
  alb=mix(pl,alb,fx(0)); rough=mix(.55,clamp(r,.04,1.),fx(2)); metal=mix(ty==5.?.0:metal*.35,mt,fx(2));

  // [FX 2] normal mapping, projected from three sides so no UVs are needed
  float lay=ty==1.?3.:(ty==5.?3.:4.), sc=ty==1.?.16:(ty==5.?1.3:(ty==2.?2.:.8)), st=ty==1.?1.15:(ty==5.?.26:(ty==0.||ty==10.?.05*step(ty,1.):(ty==4.?.045:.22)));
  vec3 q=vL*sc; vec2 gx=texture(tDet,vec3(q.zy,lay)).rg*2.-1., gy=texture(tDet,vec3(q.xz,lay)).rg*2.-1., gz=texture(tDet,vec3(q.xy,lay)).rg*2.-1.;
  vec3 g=b.x*vec3(0.,gx.y,gx.x)+b.y*vec3(gy.x,0.,gy.y)+b.z*vec3(gz.x,gz.y,0.); g=mat3(uM)*g; g-=N*dot(g,N);
  vec3 Ng=N; N=normalize(N-g*st*fx(1)*exp(-dist/(ty==1.?240.:60.)));

  float sh=shadow(vW,Ng);
  // near the ground the lower half of the view is blocked, so the foot of a crate or a wheel goes darker
  float o3=thin?1.:occlude(vW,Ng)*mix(1.,.45+.55*smoothstep(-.05,.75,vW.y-texture(tGeo,vW.xz/W).w),fx(18)*(1.-max(Ng.y,0.)));
  vec3 c=brdf(alb,rough,metal,N,V,sh,o3);
  // clear coat: a second, mirror smooth layer over the paint, glass and lamps
  if(coat>0.){ float cn=max(dot(N,V),0.), F=.13+.87*pow(1.-cn,4.), k=mix(.35,1.,fx(2)); vec3 H=normalize(uSun+V); c=c*(1.-F*coat*.6)+(envR(reflect(-V,N),.03)*mix(.25+.75*max(sh,.35),1.,fx(11))*(.35+.65*o3)+SUN*sh*pow(max(dot(N,H),0.),700.)*22.)*min(F*coat,1.)*k; }
  c+=lampG;

  // [FX 6] subsurface scattering: sunlight that enters the far side and glows out of the near side
  if(thin){ float back=max(dot(-N,uSun),0.), fwd=pow(max(dot(-V,uSun),0.),5.); float thick=.75+.5*n2.r;
    vec3 tint=pow(vC,vec3(.72))*(ty==7.?vec3(1.25,1.1,.35):vec3(1.15,.95,.8)); float s2=mix(1.,max(sh,.25),.85);
    c+=tint*SUN*(back*.62+fwd*.75+.05)*thick*s2*fx(5)*(ty==7.?.62:.50)*(.72+.55*n1.r); }

  // [FX 9] fresnel rim light: brightest where the surface turns away from you
  float NV=max(dot(N,V),0.); float rim=pow(1.-NV,3.6);
  c+=mix(vec3(.60,.62,.66),vec3(1.,.66,.36),.5+.5*dot(-V,uSun))*rim*fx(8)*(thin?.15:(ty==1.?.45:ty==3.?.22:.95))*(.45+.55*sh);

  c+=alb*(1.-metal*.6)*lampLight(vW,N,V); c+=gShine*max(coat*.8,(1.-rough)*.5);
  c+=alb*water_light(vW,N,sh); c=absorb(c,vW);
#ifdef GHOST
  // buggy powers: a coloured glow round the outline, and a see-through version for ghosts and shields
  float ra=pow(1.-NV,2.2); c+=uAura.rgb*uAura.a*(ra*1.3+.05);
  if(uGhost>.5){ float band=.65+.35*sin(vW.y*17.-uTime*8.); o=vec4(haze(c,vW)*.07+uAura.rgb*uAura.a*(ra*.75+.02)*band,.07+.10*ra); return; }
#endif
  o=vec4(haze(c,vW),1.);
}`;

// ---------- sky ----------
SH.skyFS = `
in vec2 vUV; out vec4 o; uniform mat4 uInv; uniform float uMir;
void main(){
#ifdef ENVMAP
  vec2 q=(vUV*2.-1.)*FOLD; vec3 d=vec3(2.*q.x,1.-dot(q,q),2.*q.y)/(1.+dot(q,q)); if(d.y<-.02){ o=vec4(env(d,.5),1.); return; }
#else
  vec4 a=uInv*vec4(vUV*2.-1.,1.,1.); vec3 d=normalize(a.xyz/a.w-uCam);
#endif
  vec3 c=sky(d);
  if(d.y>.0){ vec2 p=d.xz/(d.y+.12); float k=texture(tDet,vec3(p*vec2(.05,.13)+uTime*.0006,0.)).r+.35*texture(tDet,vec3(p*vec2(.21,.4)-uTime*.001,0.)).g;
    float cl=smoothstep(.64,1.0,k)*smoothstep(.02,.3,d.y); c=mix(c,vec3(1.0,.72,.52)+vec3(1.,.5,.2)*pow(max(dot(d,uSun),0.),8.)*.8,cl*.55); }
  float az=atan(d.z,d.x)/6.28318;                                // far buttes on the horizon
  for(int i=0;i<2;i++){ float f=float(i), n=textureLod(tDet,vec3(az*(3.-f)+f*.31,.13+f*.4,0.),1.).r; float h=smoothstep(.50,.56,n)*.040*(1.-.3*f)+smoothstep(.60,.64,n)*.022+.008+.006*f;
    c=mix(c,mix(sky(vec3(d.x,.02,d.z)),vec3(.46,.30,.27),.34+.22*f),smoothstep(h+.0015,h-.0015,d.y)); }
#ifndef ENVMAP
  float s=dot(d,uSun); c+=vec3(1.,.8,.5)*(smoothstep(.99955,.99975,s)*60.+pow(max(s,0.),900.)*2.);
#endif
  o=vec4(c,1.); }`;

// ---------- water ----------
SH.watVS = HEAD + `layout(location=0) in vec2 aP; uniform mat4 uVP; uniform vec3 uLake; out vec3 vW; out vec4 vS;
void main(){ vW=vec3(uLake.x+aP.x*uLake.z,0.,uLake.y+aP.y*uLake.z); vS=uVP*vec4(vW,1.); gl_Position=vS; }`;
SH.watFS = `
in vec3 vW; in vec4 vS; out vec4 o; uniform sampler2D tRef;
void main(){ float dep=-texture(tGeo,vW.xz/W).w; if(dep<-.12) discard;
  vec3 V=normalize(uCam-vW); float dist=length(uCam-vW);
  vec2 g=(texture(tDet,vec3(vW.xz/9.+uTime*vec2(.018,.011),6.)).rg+texture(tDet,vec3(vW.zx/5.3-uTime*vec2(.013,.021),6.)).rg-1.)*exp(-dist/160.);
  vec3 N=normalize(vec3(-g.x*.085,1.,-g.y*.085));
  float F=.07+.93*pow(1.-max(dot(N,V),0.),2.5);   // softer than real water, so the mirror still reads from the driving camera
  // [FX 7] planar reflection: the scene drawn a second time from under the water, sampled by screen position
  vec2 uv=vS.xy/vS.w*.5+.5; vec3 ref=texture(tRef,clamp(uv+g*vec2(.014,.034),.002,.998)).rgb;
  vec3 dull=vec3(.13,.29,.33); float on=fx(6); ref=mix(dull,ref,on); F=mix(.45,F,on);
  float sh=fx(4)>.5?duneShadow(vW+vec3(0.,.3,0.)):1.;
  float da=1.-exp(-max(dep,0.)*.26)*(1.-.30*smoothstep(.05,.40,dep)); vec3 deep=mix(vec3(.04,.36,.36),vec3(.015,.20,.24),clamp(dep*.35,0.,1.))*(.55+.45*sh);
  vec3 c=ref*F+deep*(1.-F)*da; float a=F+(1.-F)*da;
  float sp=pow(max(dot(N,normalize(uSun+V)),0.),900.); c+=SUN*sp*7.*sh*on;
  float fo=smoothstep(.16,.0,dep+(texture(tDet,vec3(vW.xz/3.+uTime*.02,0.)).r-.5)*.22+sin(uTime*1.1+vW.x*.2)*.025); 
  fo*=smoothstep(.38,.62,texture(tDet,vec3(vW.xz/1.7-uTime*.03,0.)).g); c=mix(c,vec3(1.,.9,.78)*1.2,fo*.55); a=max(a,fo*.55);
  float edge=smoothstep(-.10,.03,dep); vec3 v=normalize(vW-uCam); float hz=1.-exp(-pow(dist/760.,1.6));
  c=mix(c,sky(vec3(v.x,.02,v.z))*a,hz); o=vec4(c*edge,a*edge); }`;

// ---------- dust and spray ----------
SH.parVS = HEAD + `layout(location=0) in vec4 aP; layout(location=1) in vec4 aC; layout(location=2) in vec2 aR; uniform mat4 uVP; uniform vec3 uRt,uUp; out vec2 vQ; out vec4 vC; out vec3 vW; out float vR;
void main(){ vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.; vQ=q; vC=aC; vR=aR.x; float c=cos(aR.y),s=sin(aR.y); vec2 r=vec2(q.x*c-q.y*s,q.x*s+q.y*c);
  vW=aP.xyz+(uRt*r.x+uUp*r.y)*aP.w; gl_Position=uVP*vec4(vW,1.); }`;
SH.parFS = `
in vec2 vQ; in vec4 vC; in vec3 vW; in float vR; out vec4 o;
void main(){ float d=length(vQ); if(d>1.) discard;
  float kind=floor(vR*.5), seed=vR-kind*2.;                       // 0 dust, 1 flame, 2 spark, 3 leaf
  if(kind>.5){ float nearC=smoothstep(.5,1.6,length(uCam-vW)), hz=exp(-length(uCam-vW)/330.);
    if(kind<1.5){ float f=texture(tDet,vec3(vQ*vec2(.30,.20)+vec2(seed,seed*3.-uTime*.35),0.)).r, m=smoothstep(.82,.34,d+(f-.5)*2.6), a=m*vC.a*nearC; vec3 c=mix(vC.rgb*vec3(.8,.45,.4),vC.rgb*vec3(1.15,1.5,1.7),smoothstep(.55,.0,d+(f-.5)*2.)); o=vec4(c*a*hz,a*.62); return; }
    if(kind<2.5){ float a=pow(1.-d,2.6)*vC.a*nearC; o=vec4(vC.rgb*a*hz,0.); return; }
    float l=abs(vQ.y)-.44*(1.-vQ.x*vQ.x); if(l>0.) discard; float sh=fx(4)>.5?duneShadow(vW+vec3(0.,.4,0.)):1.; float a=vC.a*nearC;
    vec3 c=vC.rgb*(1.-.35*smoothstep(.06,.0,abs(vQ.y)))*(SUN*.62*sh+AMB+powerLight(vW,vec3(0.,1.,0.))); o=vec4(haze(c,vW)*a,a); return; }
  float n=texture(tDet,vec3(vQ*.13+vR,0.)).r, n2=texture(tDet,vec3(vQ*.4+vR*3.,0.)).r;
  float a=smoothstep(1.,.15,d+(n-.5)*1.1+(n2-.5)*.45)*vC.a;
  float gd=vW.y-max(texture(tGeo,vW.xz/W).w,-.05); a*=smoothstep(-.05,.55,gd)*smoothstep(1.2,4.,length(uCam-vW));
  if(a<.004) discard; vec3 V=normalize(uCam-vW); float sh=fx(4)>.5?duneShadow(vW+vec3(0.,.5,0.)):1.;
  float fwd=pow(max(dot(-V,uSun),0.),4.); vec3 c=vC.rgb*(SUN*(.34+.25*n2+fwd*.5)*sh+AMB*.8+powerLight(vW,vec3(0.,1.,0.))*.6);
  o=vec4(haze(c,vW)*a,a); }`;

// ---------- glowing beams: lightning, wings, storm rings, burning tyre tracks ----------
SH.beamVS = HEAD + `layout(location=0) in vec4 aA; layout(location=1) in vec4 aB; layout(location=2) in vec4 aC; uniform mat4 uVP; uniform vec3 uCam; out vec2 vQ; out vec4 vC; out float vD;
void main(){ float s=float(gl_VertexID&1)*2.-1.,e=float(gl_VertexID>>1); vec3 p=mix(aA.xyz,aB.xyz,e),d=aB.xyz-aA.xyz,v=p-uCam; vD=length(v); vec3 n=cross(d,v); n/=max(length(n),1e-5);
  float w=max(mix(aA.w,aB.w,e),vD*.0011); vQ=vec2(s,e); vC=aC; gl_Position=uVP*vec4(p+n*s*w,1.); }`;
SH.beamFS = HEAD + `in vec2 vQ; in vec4 vC; in float vD; out vec4 o; void main(){ float q=vQ.x*vQ.x, a=exp(-q*5.)*(1.-q)+.9*exp(-q*60.); o=vec4(vC.rgb*a*vC.a*exp(-vD/330.)*smoothstep(.4,1.5,vD),0.); }`;

SH.stampVS = HEAD + `layout(location=0) in vec4 aP; out vec2 vQ; void main(){ vQ=aP.zw; gl_Position=vec4(aP.xy*2.-1.,0.,1.); }`;
SH.stampFS = HEAD + `in vec2 vQ; out vec4 o; uniform float uK; void main(){ float a=smoothstep(1.,.55,abs(vQ.x)); float t=.72+.28*step(.5,fract(vQ.y*2.6+abs(vQ.x)*.45)); o=vec4(uK>0.?uK:a*t); }`;

// ---------- [FX 11] per-object motion blur ----------
// Step 1, a motion map: for every pixel, how far did the thing in it travel across the screen while the shutter was open?
// Stored as half that path in pixels, plus the distance to the surface on a log scale.
const MOVE = `uniform vec2 uS; uniform float uK; out vec4 o;
void put(vec2 v,float d){ v*=uK/max(length(v),uK); o=vec4(v/uK*.5+.5,log2(1.+max(d,0.))/12.,1.); }`;
// still scenery only moves because the camera does: rebuild each point from the depth buffer and ask where the last camera saw it
SH.mvCamFS = HEAD + MOVE + `in vec2 vUV; uniform highp sampler2D tDepth; uniform mat4 uRe;
void main(){ float z=texelFetch(tDepth,ivec2(gl_FragCoord.xy),0).r; vec2 n=vUV*2.-1.; vec4 q=uRe*vec4(n,z*2.-1.,1.); put(q.w>1e-7?(n-q.xy/q.w)*uS:vec2(0.),468./(2600.-z*2599.82)); }`;
// buggies and wheels are drawn once more, with this frame's position and the last one
SH.mvObjVS = HEAD + SWAY + `uniform mat4 uPVP,uPM; out vec4 vA,vB;
void main(){ vec3 p=aPos,n=aNor; sway(p,n); vec4 w=uM*vec4(p,1.); gl_Position=uVP*w; vA=gl_Position; vB=uPVP*(uPM*vec4(p,1.)); }`;
SH.mvObjFS = HEAD + MOVE + `in vec4 vA,vB; void main(){ put((vA.xy/vA.w-vB.xy/max(vB.w,.05))*uS,vA.w*.92); }`;   // filed as 8% nearer, so the sand a wheel stands on counts as behind it
// Step 2: the fastest motion in each tile of the screen, then in the tiles around it, so a pixel knows if something could sweep across it
SH.mvTileFS = HEAD + `uniform highp sampler2D tA; uniform vec2 uD; uniform int uT; out vec4 o;
void main(){ ivec2 d=ivec2(uD),s=ivec2(gl_FragCoord.xy)*(ivec2(1)+d*(uT-1)),m=textureSize(tA,0)-1; vec2 b=vec2(.5); float l=-1.;
  for(int i=0;i<uT;i++){ vec2 e=texelFetch(tA,min(s+d*i,m),0).xy; float q=dot(e-.5,e-.5); if(q>l){l=q;b=e;} } o=vec4(b,0.,1.); }`;
SH.mvNearFS = HEAD + `uniform highp sampler2D tA; out vec4 o;
void main(){ ivec2 p=ivec2(gl_FragCoord.xy),m=textureSize(tA,0)-1; vec2 b=vec2(.5); float l=-1.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 e=texelFetch(tA,clamp(p+ivec2(x,y),ivec2(0),m),0).xy,v=e-.5; float q=dot(v,v);
    if(q>l&&(x*y==0||abs(dot(v,vec2(x,y)))>sqrt(q*2.)*.7)){l=q;b=e;} } o=vec4(b,0.,1.); }`;
// Step 3: average the picture along those paths
SH.mblurFS = `
in vec2 vUV; out vec4 o; uniform sampler2D tCol; uniform highp sampler2D tVel,tA; uniform float uK; uniform vec2 uPx;
vec3 mv(vec2 uv){ vec3 e=textureLod(tVel,uv,0.).rgb; return vec3((e.xy*2.-1.)*uK,e.z*12.); }
void main(){ vec2 px=gl_FragCoord.xy; vec3 c=texelFetch(tCol,ivec2(px),0).rgb; o=vec4(c,1.); if(fx(10)<.5) return;
  float j=ign(px),k=ign(px.yx+47.);
  vec2 vn=(texelFetch(tA,clamp(ivec2(px/uK+(vec2(j,k)-.5)*.6),ivec2(0),textureSize(tA,0)-1),0).xy*2.-1.)*uK; float ln=length(vn); if(ln<.5) return;
  vec3 C=mv(vUV); float lc=length(C.xy); vec3 s=c;
  // this pixel's own path. Skip anything nearer that moves differently, so the buggy never smears into the sand behind it
  if(lc>.4){ int n=clamp(int(lc*.9)+3,3,MB_N); float w0=.05; s=c*w0;
    for(int i=0;i<n;i++){ vec2 uv=vUV+C.xy*((float(i)+j)/float(n)*2.-1.)*uPx; vec3 S=mv(uv);
      float w=mix(1.,clamp(1.5-length(S.xy-C.xy)/(lc*.5+1.),0.,1.),smoothstep(.02,.09,C.z-S.z)); s+=textureLod(tCol,uv,0.).rgb*w; w0+=w; }
    s/=w0; }
  // nearer things that swept across this pixel while the shutter was open: how much of the time did they cover it?
  int n=clamp(int(ln*.6)+3,3,MB_M); float a=0.; vec3 f=vec3(0.); vec2 d=vn/ln;
  for(int i=0;i<n;i++){ float t=(float(i)+k)/float(n)*2.-1.; vec2 uv=vUV+vn*t*uPx; vec3 S=mv(uv); float ls=max(length(S.xy),.01);
    float w=smoothstep(.02,.09,C.z-S.z)*clamp(ls-abs(t)*ln+1.,0.,1.)*smoothstep(.6,.95,abs(dot(S.xy,d))/ls)*min(ln/ls,4.); if(w>0.){ f+=textureLod(tCol,uv,0.).rgb*w; a+=w; } }
  float q=1./max(float(n),a); o=vec4(s*(1.-a*q)+f*q,1.); }`;

// ---------- half resolution: ambient occlusion + volumetric fog ----------
SH.fogFS = `
in vec2 vUV; out vec4 o; uniform sampler2D tDepth; uniform mat4 uInv; uniform vec2 uPx; uniform float uProj;
vec3 pos(vec2 uv){ float z=textureLod(tDepth,uv,0.).r; vec4 p=uInv*vec4(vec3(uv,z)*2.-1.,1.); return p.xyz/p.w-uCam; }
void main(){ vec2 vUV=vUV+uPx*.5; float z=textureLod(tDepth,vUV,0.).r; vec3 P=pos(vUV); float dist=length(P); vec3 d=P/dist; float j=ign(gl_FragCoord.xy), ao=1.;
  // [FX 4] ambient occlusion: count how much nearby geometry leans over this point
  if(z<1.&&dist<170.){ vec3 l=pos(vUV-vec2(uPx.x,0.))-P,r=pos(vUV+vec2(uPx.x,0.))-P,u=pos(vUV+vec2(0.,uPx.y))-P,b=pos(vUV-vec2(0.,uPx.y))-P;
    vec3 dx=dot(r,r)<dot(l,l)?r:-l, dy=dot(u,u)<dot(b,b)?u:-b; vec3 N=normalize(cross(dx,dy)); if(dot(N,d)>0.) N=-N;
    float R=.62+dist*.012, sr=min(R*uProj/dist,.16), s=0.; 
    for(int i=0;i<AO_N;i++){ float f=(float(i)+.5+j*.6)/float(AO_N),a=f*21.+j*6.2832; vec2 q=vUV+vec2(cos(a)*uPx.x/uPx.y,sin(a))*sr*f; vec3 v=pos(q)-P; float vv=dot(v,v);
      s+=max(0.,dot(v,N)-.012*dist*.12-.01)/(vv+.015)*max(0.,1.-vv/(R*R))*R; }
    ao=pow(clamp(1.-s*1.35/float(AO_N),0.,1.),1.6); ao=mix(ao,1.,smoothstep(90.,170.,dist)); }
  // [FX 10] volumetric fog: walk along the view ray, adding dust that is lit where the sun reaches it
  float far=min(z>=1.?420.:dist,420.), T=1., S=0., A=0., pt=0.; 
  for(int i=0;i<FOG_N;i++){ float f=(float(i)+j)/float(FOG_N), t=far*f*f+.4, dt=t-pt; pt=t; vec3 p=uCam+d*t; float h=max(texture(tGeo,p.xz/W).w,0.);
    float n=textureLod(tDet,vec3(p.xz/97.+uTime*vec2(.012,.004)+p.y*.01,0.),0.).r*1.4+textureLod(tDet,vec3(p.xz/31.+uTime*vec2(.03,.01)+p.y*.03,0.),0.).r*.6-.35;
    float den=(.0062*exp(-max(p.y-h,0.)*.17)*clamp(n,0.,2.)+.00042*exp(-p.y*.02)); 
    float l=1.; if(uFX[4]>.5){ l=smoothstep(-.4,1.2,p.y-texture(tGeo,p.xz/W).z); vec4 q=uShVP*vec4(p,1.); if(max(abs(q.x),abs(q.y))<.98){ float sd=textureLod(tShD,q.xy*.5+.5,0.).r; l*=step(q.z*.5+.5,sd+.0008); } }
    float e=exp(-den*dt); S+=T*(1.-e)*l; A+=T*(1.-e); T*=e; }
  o=vec4(ao,S,A,z>=1.?900.:dist); }`;

// [FX 15] crepuscular rays: from each pixel, walk towards the sun and count how much open bright sky lies on the way.
// Whatever stands in front of the sun (a palm, a cloud, the arch) leaves a dark streak behind it.
SH.rayFS = `in vec2 vUV; out vec4 o; uniform sampler2D tCol,tDepth; uniform vec3 uSS; uniform vec2 uAs;
void main(){ vec2 d=uSS.xy-vUV; float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); float s=0.,k=1.,n=0.; float L=length(d*uAs); d*=min(1.,.95/max(L,1e-3));
  for(int i=0;i<RAY_N;i++){ vec2 q=vUV+d*(float(i)+j)/float(RAY_N); if(q.x<0.||q.x>1.||q.y<0.||q.y>1.) break; n+=1.; float op=step(1.,textureLod(tDepth,q,0.).r); vec3 c=min(textureLod(tCol,q,0.).rgb,vec3(5.)); float f=length((uSS.xy-q)*uAs);
    s+=op*smoothstep(.45,2.4,dot(c,vec3(.4,.4,.2)))*exp(-f*f*16.)*k; k*=.985; }
  s/=float(RAY_N); o=vec4(vec3(1.,.70,.40)*s*s*uSS.z*exp(-L*1.1)*smoothstep(.0,.16,L),1.); }`;

// ---------- bloom + final grade ----------
SH.brightFS = HEAD + `in vec2 vUV; out vec4 o; uniform sampler2D tA; uniform vec2 uPx; uniform float uT; void main(){ vec3 c=vec3(0.); for(int i=0;i<4;i++){ vec2 q=vec2(i&1,i>>1)*2.-1.; c+=min(texture(tA,vUV+q*uPx).rgb,vec3(24.)); } c*=.25; float l=max(c.r,max(c.g,c.b)); o=vec4(uT>0.?c*smoothstep(uT,uT*2.4,l):c,1.); }`;
SH.blurFS = HEAD + `in vec2 vUV; out vec4 o; uniform sampler2D tA; uniform vec2 uD; void main(){ vec3 c=texture(tA,vUV).rgb*.227; c+=(texture(tA,vUV+uD*1.385).rgb+texture(tA,vUV-uD*1.385).rgb)*.316; c+=(texture(tA,vUV+uD*3.231).rgb+texture(tA,vUV-uD*3.231).rgb)*.0703; o=vec4(c,1.); }`;
SH.compFS = `
in vec2 vUV; out vec4 o; uniform sampler2D tCol,tFog,tB1,tB2,tDepth,tRay; uniform mat4 uInv; uniform vec2 uHPx;
void main(){ vec3 c=texture(tCol,vUV).rgb;
  float z=textureLod(tDepth,vUV,0.).r; vec4 p=uInv*vec4(vec3(vUV,z)*2.-1.,1.); vec3 d=p.xyz/p.w-uCam; float dist=z>=1.?900.:length(d); d=normalize(d);
  vec4 s=vec4(0.); float ws=0.;                                   // depth-aware upsample
  for(int y=-1;y<=2;y++)for(int x=-1;x<=2;x++){ vec4 f=textureLod(tFog,(floor(vUV/uHPx-.5)+vec2(x,y)+.5)*uHPx,0.); float w=1./(.002+abs(f.w-dist)/dist*(f.w>800.?.2:1.)); s+=f*w; ws+=w; }
  s/=ws; float l=dot(c,vec3(.3,.5,.2));
  c*=mix(1.,mix(s.x,1.,clamp(l*.16,0.,.45)),fx(3));
  float g=.72,mu=dot(d,uSun),ph=(1.-g*g)/pow(1.+g*g-2.*g*mu,1.5)*.30+.26;
  vec3 fog=SUN*vec3(1.,.74,.50)*ph*s.y*.62+vec3(.46,.31,.24)*s.z*.50;
  c=mix(c,c*(1.-s.z)+fog,fx(9));
  c+=texture(tRay,vUV).rgb*fx(14)*14.;
  c+=texture(tB1,vUV).rgb*.10+texture(tB2,vUV).rgb*.16;
  vec2 v=vUV-.5; c*=.62*(1.-dot(v,v)*.85); c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14); c=clamp(c,0.,1.);
  c=mix(vec3(dot(c,vec3(.3,.59,.11))),c,1.16); c=pow(c,vec3(1./2.2));
  o=vec4(c+(ign(gl_FragCoord.xy+17.)-.5)/160.,dot(c,vec3(.3,.59,.11))); }`;
SH.fxaaFS = HEAD + `in vec2 vUV; out vec4 o; uniform sampler2D tA; uniform vec2 uPx;
void main(){ vec4 m=texture(tA,vUV); float a=texture(tA,vUV+vec2(-1,-1)*uPx).a,b=texture(tA,vUV+vec2(1,-1)*uPx).a,c=texture(tA,vUV+vec2(-1,1)*uPx).a,d=texture(tA,vUV+vec2(1,1)*uPx).a;
  float lo=min(m.a,min(min(a,b),min(c,d))),hi=max(m.a,max(max(a,b),max(c,d))); if(hi-lo<max(.03,hi*.1)){ o=vec4(m.rgb,1.); return; }
  vec2 g=vec2(-((a+b)-(c+d)),(a+c)-(b+d)); float r=1./(min(abs(g.x),abs(g.y))+max((a+b+c+d)*.03,.008)); g=clamp(g*r,-8.,8.)*uPx;
  vec3 A=.5*(texture(tA,vUV+g*(-1./6.)).rgb+texture(tA,vUV+g/6.).rgb); vec4 q1=texture(tA,vUV-g*.5),q2=texture(tA,vUV+g*.5); vec3 B=A*.5+.25*(q1.rgb+q2.rgb); float l=dot(B,vec3(.3,.59,.11));
  o=vec4(l<lo||l>hi?A:B,1.); }`;

// the same surface programs, aimed at the folded picture of the surroundings instead of the screen
const FOLDED = `uniform vec3 uEP; vec4 foldP(vec3 p){ vec3 q=p-uEP; float l=length(q); q/=max(l,1e-3); return vec4(q.xz/(1.+max(q.y,-.8))/1.75,q.y<-.70?2.:l/1400.-1.,1.); }\n`;
SH.terES = SH.terVS.replace('void main(){', FOLDED + 'void main(){').replace('uVP*vec4(vW,1.)', 'foldP(vW)');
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
