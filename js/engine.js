// Halide film engine: statistical silver-halide simulation on the GPU.
export const STOCKS=[
  {id:'n640t',name:'Nocturne 640T',note:'tungsten · no remjet',count:3.2e9,mono:false,ah:false,bal:[0.70,1,1.75]},
  {id:'m200d',name:'Meridian 200D',note:'daylight',count:9e9,mono:false,ah:true,bal:[1,1,1]},
  {id:'f100d',name:'Fine 100D',note:'14.7 billion crystals',count:14.7e9,mono:false,ah:true,bal:[1,1,1]},
  {id:'a400',name:'Ash 400',note:'black & white',count:4e9,mono:true,ah:true,bal:[1,1,1]},
];
export const TUNGSTEN=[1.43,1,0.57];
export const SIG=1.0,MULT=[-2,-1,0,1,2].map(z=>Math.exp(z*SIG)),FR=[0.06,0.24,0.40,0.24,0.06];
export const THRESH_LAM=3.0,FOG=0.002,DMIN=0.12,DMAX=2.4,HITS=4;
export const SENS=[.88,.08,.01, .10,.84,.10, .02,.08,.89];
export const toLin=new Float32Array(256).map((_,i)=>{const c=i/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4});
export const enc=v=>{v=Math.max(0,Math.min(1,v));return 255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055)};
export const pdev=l=>1-Math.exp(-l)*(1+l+l*l/2+l*l*l/6);
export function meanD(e,K,aMed){let d=0,t=0;MULT.forEach((m,j)=>{const a=aMed*m,p=FOG+(1-FOG)*pdev(e*K*a);d+=FR[j]*p*a;t+=FR[j]*a});return DMIN+DMAX*d/t}

const VS=`#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;
const FS=`#version 300 es
precision highp float;precision highp int;
uniform sampler2D uImg,uHalo;uniform vec2 uRes;uniform float uK,uN,uSeed,uDlo,uDhi,uSb,uSc,uExpo;
uniform float uA[5],uF[5];uniform vec3 uHal,uGain;uniform mat3 uSens;uniform int uMono,uFlip;
out vec4 o;
uint h(uint x){x^=x>>16;x*=0x7feb352du;x^=x>>15;x*=0x846ca68bu;x^=x>>16;return x;}
float rnd(inout uint s){s=h(s);return float(s>>8)*(1./16777216.);}
float gauss(inout uint s){float a=max(rnd(s),1e-7),b=rnd(s);return sqrt(-2.*log(a))*cos(6.2831853*b);}
float poi(float mu,inout uint s){if(mu<=0.)return 0.;float L=exp(-mu),p=1.,k=0.;for(int i=0;i<90;i++){p*=rnd(s);if(p<=L)break;k+=1.;}return k;}
float pdev(float l){return 1.-exp(-l)*(1.+l+l*l*.5+l*l*l/6.);}
float binom(float n,float p,inout uint s){float m=n*p,m2=n*(1.-p);
  if(m<30.)return min(poi(m,s),n);if(m2<30.)return max(n-poi(m2,s),0.);
  return clamp(m+sqrt(n*p*(1.-p))*gauss(s),0.,n);}
float dev(float e,inout uint s){float d=0.,t=0.;
  for(int j=0;j<5;j++){float a=uA[j],n=uN*uF[j];float p=${FOG}+(1.-${FOG})*pdev(e*uK*a);d+=binom(n,p,s)*a;t+=n*a;}
  return ${DMIN}+${DMAX}*d/t;}
float scan(float D){float t=(D-uDlo)/(uDhi-uDlo)*.95+.035+uSb*.2;t=clamp(.5+(t-.5)*uSc,0.,1.);return mix(t,t*t*(3.-2.*t),.4);}
void main(){
  vec2 fc=gl_FragCoord.xy;if(uFlip==1)fc.y=uRes.y-fc.y;
  vec2 uv=fc/uRes;
  vec3 lin=texture(uImg,uv).rgb*uExpo;vec3 halo=texture(uHalo,uv).rgb*uExpo;
  uint s=h(uint(fc.x)*1973u^h(uint(fc.y)*9277u^uint(uSeed)));
  if(uMono==1){vec3 w=vec3(.3,.59,.11);float e=dot(lin,w)+uHal.r*dot(halo,w);float v=scan(dev(e,s));o=vec4(v,v,v,1);return;}
  vec3 E=uGain*(uSens*lin+uHal*(uSens*halo));
  o=vec4(scan(dev(E.r,s)),scan(dev(E.g,s)),scan(dev(E.b,s)),1);
}`;

export class Engine{
  constructor(canvas){
    this.c=canvas;const gl=this.gl=canvas.getContext('webgl2',{preserveDrawingBuffer:true,antialias:false});
    if(!gl)throw new Error('This browser has no WebGL2, which the simulator needs.');
    this.floatOut=!!gl.getExtension('EXT_color_buffer_float');gl.getExtension('OES_texture_float_linear');
    const sh=(t,src)=>{const s=gl.createShader(t);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s};
    const p=gl.createProgram();gl.attachShader(p,sh(gl.VERTEX_SHADER,VS));gl.attachShader(p,sh(gl.FRAGMENT_SHADER,FS));gl.linkProgram(p);
    gl.useProgram(p);gl.bindVertexArray(gl.createVertexArray());this.U={};
    for(const n of['uImg','uHalo','uRes','uK','uN','uSeed','uDlo','uDhi','uSb','uSc','uExpo','uA','uF','uHal','uGain','uSens','uMono','uFlip'])this.U[n]=gl.getUniformLocation(p,n);
    this.texImg=gl.createTexture();this.texHalo=gl.createTexture();
  }
  _params(tex,unit,filter){const gl=this.gl;gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,filter);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,filter);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)}
  // linear float RGB image (still developing)
  setLinear(lin,w,h){const gl=this.gl;this._params(this.texImg,0,gl.NEAREST);gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB32F,w,h,0,gl.RGB,gl.FLOAT,lin);this.w=w;this.h=h}
  // camera frame / canvas, sRGB → sampled as linear
  setFrame(src){const gl=this.gl;this._params(this.texImg,0,gl.LINEAR);gl.pixelStorei(gl.UNPACK_ALIGNMENT,4);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.SRGB8_ALPHA8,gl.RGBA,gl.UNSIGNED_BYTE,src)}
  setHalo(res,w,h){const gl=this.gl;this._params(this.texHalo,1,gl.LINEAR);gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB16F,w,h,0,gl.RGB,gl.FLOAT,res)}
  physics(s,longSide){
    const aMed=0.25*14.7e9/s.count,K0=THRESH_LAM/(0.18*aMed),layers=s.mono?1:3;
    const ill=s.light==='tung'?TUNGSTEN:[1,1,1],gain=[0,1,2].map(i=>s.bal[i]*ill[i]);
    const hal=s.ah?[0.004,0.0012,0]:[0.14,0.045,0.004];
    return {aMed,K0,K:K0*2**s.ev,layers,gain,hal:s.mono?[hal[0]*.6,0,0]:hal,
      N:s.count/layers/864*(36/longSide)**2,perUm2:s.count/layers/864e6};
  }
  // draw at w×h; s = settings; expo = metering multiplier
  draw(s,w,h,expo=1,fbo=null){
    const gl=this.gl,U=this.U,P=this.physics(s,Math.max(w,h));
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.viewport(0,0,w,h);
    gl.uniform1i(U.uImg,0);gl.uniform1i(U.uHalo,1);gl.uniform2f(U.uRes,w,h);gl.uniform1i(U.uFlip,fbo?0:1);
    gl.uniform1f(U.uK,P.K);gl.uniform1f(U.uN,P.N);gl.uniform1f(U.uSeed,s.seed||1);gl.uniform1f(U.uExpo,expo);
    gl.uniform1f(U.uDlo,meanD(0.18*2**-7,P.K0,P.aMed));gl.uniform1f(U.uDhi,meanD(0.18*2**3,P.K0,P.aMed));
    gl.uniform1f(U.uSb,s.sb||0);gl.uniform1f(U.uSc,s.sc||1);
    gl.uniform1fv(U.uA,MULT.map(m=>m*P.aMed));gl.uniform1fv(U.uF,FR);
    gl.uniform3fv(U.uHal,P.hal);gl.uniform3fv(U.uGain,P.gain);gl.uniformMatrix3fv(U.uSens,false,SENS);
    gl.uniform1i(U.uMono,s.mono?1:0);gl.drawArrays(gl.TRIANGLES,0,3);
    return P;
  }
  // full-precision render for 32-bit TIFF: returns Float32Array RGBA, top row first
  drawFloat(s,w,h,expo=1){
    const gl=this.gl;if(!this.floatOut)return null;
    const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,w,h);
    const fb=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.texImg);gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,this.texHalo);
    this.draw(s,w,h,expo,fb);
    const px=new Float32Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,px);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.deleteFramebuffer(fb);gl.deleteTexture(t);
    return px; // row 0 = image top (fbo path is not flipped, sampling uv.y=0 is image top)
  }
}

// ---------- CPU helpers ----------
export function resample(data,iw,ih,stride,scale,maxSide){
  const sc=Math.min(1,maxSide/Math.max(iw,ih)),w=Math.max(1,Math.round(iw*sc)),h=Math.max(1,Math.round(ih*sc));
  const acc=new Float32Array(w*h*3),cnt=new Float32Array(w*h);
  for(let y=0;y<ih;y++){const oy=Math.min(h-1,(y*sc)|0)*w;
    for(let x=0;x<iw;x++){const o=oy+Math.min(w-1,(x*sc)|0),i=(y*iw+x)*stride;
      acc[o*3]+=data[i]*scale;acc[o*3+1]+=data[i+1]*scale;acc[o*3+2]+=data[i+2]*scale;cnt[o]++}}
  for(let i=0;i<w*h;i++){const c=cnt[i]||1;acc[i*3]/=c;acc[i*3+1]/=c;acc[i*3+2]/=c}
  return {lin:acc,w,h};
}
// meter like a camera's matrix mode: grey at 18%, but never push the brightest 2% past white
export function meterExpo(L){const lum=[];for(let i=0;i<L.length;i+=3*5)lum.push(.2126*L[i]+.7152*L[i+1]+.0722*L[i+2]);
  lum.sort((a,b)=>a-b);const p98=lum[Math.floor(lum.length*.98)]||1;
  return Math.max(.05,Math.min(40,.18/logAverage(L),1.5/Math.max(p98,1e-4)));}
export function logAverage(L,step=7){let s=0,n=0;for(let i=0;i<L.length;i+=3*step){s+=Math.log(.2126*L[i]+.7152*L[i+1]+.0722*L[i+2]+1e-4);n++}return Math.exp(s/n)}
// halation PSF from light reflected off the film base: ~0.22 mm core + 3× tail
export function buildHalo(lin,W,H,target=480){
  const L=Math.max(W,H),ds=Math.min(1,target/L),w=Math.max(1,Math.round(W*ds)),h=Math.max(1,Math.round(H*ds));
  const r=resample(lin,W,H,3,1,Math.max(w,h));
  const sig=0.22*(Math.max(r.w,r.h)/36),res=new Float32Array(r.w*r.h*3);
  for(let k=0;k<3;k++){const a=new Float32Array(r.w*r.h);for(let i=0;i<a.length;i++)a[i]=r.lin[i*3+k];
    const b1=gblur(a,r.w,r.h,sig),b2=gblur(a,r.w,r.h,sig*3);for(let i=0;i<a.length;i++)res[i*3+k]=.65*b1[i]+.35*b2[i]}
  return {res,w:r.w,h:r.h,haloPx:0.22*L/36};
}
export function gblur(a,w,h,s){const r=Math.max(0,Math.round((Math.sqrt(4*s*s+1)-1)/2));let A=Float32Array.from(a),T=new Float32Array(a.length);
  for(let p=0;p<3;p++){box(A,T,w,h,r,1);box(T,A,w,h,r,0)}return A}
function box(s,d,w,h,r,horiz){
  const n=horiz?w:h,m=horiz?h:w,s1=horiz?1:w,s2=horiz?w:1,k=1/(2*r+1);
  for(let j=0;j<m;j++){const b=j*s2;let acc=0;
    for(let i=-r;i<=r;i++)acc+=s[b+Math.min(n-1,Math.max(0,i))*s1];
    for(let i=0;i<n;i++){d[b+i*s1]=acc*k;acc+=s[b+Math.min(n-1,i+r+1)*s1]-s[b+Math.max(0,i-r)*s1]}}
}

// ---------- 32-bit float TIFF (RGB, uncompressed) ----------
export function tiff32(px,w,h){
  const n=10,ifd=8,bps=ifd+2+n*12+4,sf=bps+6,data=(sf+6+3)&~3,len=data+w*h*12;
  const buf=new ArrayBuffer(len),v=new DataView(buf);
  v.setUint16(0,0x4949);v.setUint16(2,42,true);v.setUint32(4,ifd,true);v.setUint16(ifd,n,true);
  let o=ifd+2;const tag=(t,type,count,val)=>{v.setUint16(o,t,true);v.setUint16(o+2,type,true);v.setUint32(o+4,count,true);
    if(type===3&&count===1)v.setUint16(o+8,val,true);else v.setUint32(o+8,val,true);o+=12};
  tag(256,4,1,w);tag(257,4,1,h);tag(258,3,3,bps);tag(259,3,1,1);tag(262,3,1,2);tag(273,4,1,data);
  tag(277,3,1,3);tag(278,4,1,h);tag(279,4,1,w*h*12);tag(339,3,3,sf);v.setUint32(o,0,true);
  for(let i=0;i<3;i++){v.setUint16(bps+i*2,32,true);v.setUint16(sf+i*2,3,true)}
  const f=new Float32Array(buf,data,w*h*3);for(let i=0,j=0;i<w*h;i++,j+=3){f[j]=px[i*4];f[j+1]=px[i*4+1];f[j+2]=px[i*4+2]}
  return new Blob([buf],{type:'image/tiff'});
}
