// Grain microscope: every crystal in a 30 µm patch, simulated one by one.
import {SIG,FOG,DMAX,HITS,SENS} from './engine.js';
const PATCH=30;
function rng(seed){let s=seed>>>0;return()=>{s=(s+0x6D2B79F5)>>>0;let t=s;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296}}
export function microscope(cv,src,cfg,P,mx,my){
  const {lin,W,H,halo,expo}=src,R=rng((cfg.seed||1)*31+((mx*1e4)|0)*7+((my*1e4)|0));
  const ctx=cv.getContext('2d'),px=Math.round(cv.clientWidth*(devicePixelRatio||1))||420;cv.width=cv.height=px;
  const s=px/PATCH,umPerPx=36000/Math.max(W,H),cx=mx*W,cy=my*H,hk=halo.w/W;
  const at=(arr,w,h,x,y,k)=>{x=Math.max(0,Math.min(w-1,x));y=Math.max(0,Math.min(h-1,y));const x0=x|0,y0=y|0,x1=Math.min(w-1,x0+1),y1=Math.min(h-1,y0+1),fx=x-x0,fy=y-y0;
    const g=(a,b)=>arr[(b*w+a)*3+k];return (g(x0,y0)*(1-fx)+g(x1,y0)*fx)*(1-fy)+(g(x0,y1)*(1-fx)+g(x1,y1)*fx)*fy};
  const expoAt=(ux,uy,layer)=>{const ix=cx+ux/umPerPx,iy=cy+uy/umPerPx;
    const l=[0,1,2].map(k=>at(lin,W,H,ix,iy,k)*expo),hl=[0,1,2].map(k=>at(halo.res,halo.w,halo.h,ix*hk,iy*hk,k)*expo);
    if(cfg.mono){const w=[.3,.59,.11];return w.reduce((a,c,k)=>a+c*(l[k]+P.hal[0]*hl[k]),0)}
    let e=0;for(let k=0;k<3;k++)e+=SENS[k*3+layer]*(l[k]+P.hal[layer]*hl[k]);return e*P.gain[layer]};
  const gauss=()=>Math.sqrt(-2*Math.log(R()+1e-9))*Math.cos(6.2832*R());
  const poisson=mu=>{if(mu>40)return mu+Math.sqrt(mu)*gauss();let L=Math.exp(-mu),p=1,k=0;while((p*=R())>L)k++;return k};
  ctx.globalCompositeOperation='source-over';ctx.fillStyle=cfg.mono?'#eeeeea':'#f0b88e';ctx.fillRect(0,0,px,px);
  ctx.globalCompositeOperation='multiply';
  const n=Math.round(P.perUm2*PATCH*PATCH),cloud=cfg.mono?1.1:1.0;
  const M=n*P.aMed*Math.exp(SIG*SIG/2)*cloud*cloud/(PATCH*PATCH),alpha=Math.min(.95,1.3*(1-Math.exp(-(DMAX/2)*Math.LN10/M)));
  const dyes=(cfg.mono?['15,15,15']:['0,165,215','205,35,150','235,195,0']).map(c=>`rgba(${c},${alpha.toFixed(3)})`);
  let tot=0,dev=0;
  for(let layer=0;layer<P.layers;layer++){ctx.fillStyle=dyes[layer];
    for(let i=0;i<n;i++){
      const z=Math.max(-2.2,Math.min(2.2,gauss())),a=P.aMed*Math.exp(z*SIG),ux=(R()-.5)*PATCH,uy=(R()-.5)*PATCH;tot++;
      if(!(R()<FOG||poisson(expoAt(ux,uy,layer)*P.K*a)>=HITS))continue;dev++;
      ctx.beginPath();ctx.arc((ux+PATCH/2)*s,(uy+PATCH/2)*s,Math.sqrt(a/Math.PI)*cloud*s,0,6.2832);ctx.fill()}}
  ctx.globalCompositeOperation='source-over';
  return {tot,dev,field:PATCH};
}
