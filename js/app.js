import {Engine,STOCKS,toLin,enc,resample,logAverage,meterExpo,buildHalo,gblur,tiff32} from './engine.js';
import {microscope} from './micro.js';
const $=id=>document.getElementById(id);
const inFrame=window.self!==window.top;
const inClaude=inFrame||!!(window.claude&&window.claude.use);
const RAW_EXT=/\.(dng|cr2|cr3|nef|arw|raf|orf|rw2|pef|srw|raw)$/i;
let toastT;const toast=m=>{const t=$('toast');t.textContent=m;t.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>t.hidden=true,3200)};
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stockOpts=STOCKS.map((s,i)=>`<option value="${i}">${s.name} · ${s.note}</option>`).join('');
$('cStock').innerHTML=$('dStock').innerHTML=stockOpts;
const cfgFor=(i,base={})=>{const s=STOCKS[i];return {stock:i,count:s.count,mono:s.mono,ah:s.ah,bal:s.bal,light:'day',ev:0,sb:0,sc:1,seed:(Math.random()*4e9)>>>0,res:2400,...base}};

// ---------- storage (IndexedDB, falls back to memory) ----------
const mem=new Map();let dbp=null;
function db(){if(dbp)return dbp;dbp=new Promise(res=>{try{const r=indexedDB.open('halide',1);
  r.onupgradeneeded=()=>r.result.createObjectStore('frames',{keyPath:'id'});r.onsuccess=()=>res(r.result);r.onerror=()=>res(null)}catch{res(null)}});return dbp}
async function put(f){mem.set(f.id,f);const d=await db();if(!d)return;try{await new Promise((ok,no)=>{const t=d.transaction('frames','readwrite');t.objectStore('frames').put(f);t.oncomplete=ok;t.onerror=()=>no(t.error)})}catch(e){toast('Could not save to this browser’s storage.')}}
async function del(id){mem.delete(id);const d=await db();if(!d)return;try{d.transaction('frames','readwrite').objectStore('frames').delete(id)}catch{}}
async function all(){const d=await db();if(d){try{const list=await new Promise((ok,no)=>{const r=d.transaction('frames').objectStore('frames').getAll();r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});list.forEach(f=>mem.set(f.id,f))}catch{}}
  return [...mem.values()].sort((a,b)=>b.t-a.t)}

// ---------- navigation ----------
function show(v){for(const [id,n] of [['vCam','nCam'],['vTable','nTable'],['vDark',null]]){$(id).hidden=id!==v;if(n)$(n).setAttribute('aria-current',id===v?'page':'false')}
  if(v==='vCam')startCam();else stopCam();if(v==='vTable')renderTable();scrollTo(0,0)}
$('nCam').onclick=()=>show('vCam');$('nTable').onclick=()=>show('vTable');$('last').onclick=()=>show('vTable');

// ---------- CAMERA ----------
const vfc=$('vfc');let vfe=null;try{vfe=new Engine(vfc)}catch(e){$('camMsg').textContent=e.message}
const cam={cfg:cfgFor(0),expo:1,target:1,spot:null,lock:false,stream:null,video:null,raf:0,track:null};
$('cStock').onchange=e=>{const i=+e.target.value;cam.cfg={...cfgFor(i),light:cam.cfg.light,ev:cam.cfg.ev}};
$('cLight').onchange=e=>cam.cfg.light=e.target.value;
$('cEv').oninput=e=>{cam.cfg.ev=Math.round(+e.target.value*3)/3;$('cEvV').textContent=(cam.cfg.ev>0?'+':'')+cam.cfg.ev.toFixed(1)+' EV'};
const mc=document.createElement('canvas'),mctx=mc.getContext('2d',{willReadFrequently:true});

async function startCam(){
  if(cam.stream||!vfe)return;
  if(!navigator.mediaDevices?.getUserMedia){camOff(inClaude?'Live camera isn’t available inside Claude. Install the app version for a live viewfinder.':'This browser can’t open a live camera.');return}
  try{
    const s=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1440}},audio:false});
    cam.stream=s;cam.track=s.getVideoTracks()[0];
    const v=cam.video=document.createElement('video');v.playsInline=true;v.muted=true;v.srcObject=s;await v.play();
    $('camOff').hidden=true;$('vf').style.aspectRatio=v.videoWidth+'/'+v.videoHeight;loop();
  }catch(e){camOff(inClaude?'Live camera isn’t available inside Claude. Use Open camera, or install the app version for a live viewfinder.':'Camera permission was refused or no camera was found.')}
}
function camOff(msg){$('camMsg').textContent=msg;$('camOff').hidden=false}
function stopCam(){cancelAnimationFrame(cam.raf);if(cam.stream){cam.stream.getTracks().forEach(t=>t.stop());cam.stream=null}}
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopCam();else if(!$('vCam').hidden)startCam()});

function loop(){
  cam.raf=requestAnimationFrame(loop);const v=cam.video;if(!v||v.readyState<2)return;
  const vw=v.videoWidth,vh=v.videoHeight,sc=Math.min(1,1080/Math.max(vw,vh)),W=Math.round(vw*sc),H=Math.round(vh*sc);
  if(vfc.width!==W||vfc.height!==H){vfc.width=W;vfc.height=H}
  // small linear copy: metering and halation source
  const ms=160/Math.max(vw,vh),mw=Math.round(vw*ms),mh=Math.round(vh*ms);mc.width=mw;mc.height=mh;mctx.drawImage(v,0,0,mw,mh);
  const d=mctx.getImageData(0,0,mw,mh).data,lin=new Float32Array(mw*mh*3);
  for(let i=0,j=0;i<d.length;i+=4,j+=3){lin[j]=toLin[d[i]];lin[j+1]=toLin[d[i+1]];lin[j+2]=toLin[d[i+2]]}
  if(!cam.lock){let L;
    if(cam.spot){const cx=cam.spot[0]*mw,cy=cam.spot[1]*mh,r=Math.max(2,mw*.05);let s=0,n=0;
      for(let y=Math.max(0,cy-r|0);y<Math.min(mh,cy+r);y++)for(let x=Math.max(0,cx-r|0);x<Math.min(mw,cx+r);x++){const i=(y*mw+x)*3;s+=Math.log(.2126*lin[i]+.7152*lin[i+1]+.0722*lin[i+2]+1e-4);n++}
      L=Math.exp(s/Math.max(1,n));cam.target=Math.max(.05,Math.min(40,.18/L))}else cam.target=1; // average: trust the phone's own exposure
   cam.expo+=(cam.target-cam.expo)*.2}
  const sig=0.22*Math.max(mw,mh)/36,hres=new Float32Array(lin.length);
  for(let k=0;k<3;k++){const a=new Float32Array(mw*mh);for(let i=0;i<a.length;i++)a[i]=lin[i*3+k];
    const b1=gblur(a,mw,mh,sig),b2=gblur(a,mw,mh,sig*3);for(let i=0;i<a.length;i++)hres[i*3+k]=.65*b1[i]+.35*b2[i]}
  vfe.setHalo(hres,mw,mh);vfe.setFrame(v);
  cam.cfg.seed=(cam.cfg.seed+1)>>>0;vfe.draw(cam.cfg,W,H,cam.expo);
}
// tap = spot meter, hold = lock
let holdT=0,held=false;
$('vf').addEventListener('pointerdown',e=>{if(e.target.closest('.badge,.off'))return;held=false;holdT=setTimeout(()=>{held=true;cam.lock=!cam.lock;badge()},550)});
$('vf').addEventListener('pointerup',e=>{clearTimeout(holdT);if(held||e.target.closest('.badge,.off'))return;
  const r=vfc.getBoundingClientRect();cam.spot=[(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height];cam.lock=false;
  const ring=$('ring');ring.hidden=false;ring.style.left=cam.spot[0]*100+'%';ring.style.top=cam.spot[1]*100+'%';badge()});
$('vf').addEventListener('pointercancel',()=>clearTimeout(holdT));
$('meterBadge').onclick=()=>{cam.spot=null;cam.lock=false;$('ring').hidden=true;badge()};
function badge(){const b=$('meterBadge');b.textContent=cam.lock?'AE-L':cam.spot?'Spot':'Average';b.classList.toggle('lock',cam.lock)}

$('shutter').onclick=async()=>{
  if(!cam.stream){$('snap').click();return}
  const v=cam.video;let blob=null;
  try{if('ImageCapture' in window){blob=await new ImageCapture(cam.track).takePhoto()}}catch{}
  if(!blob){const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;c.getContext('2d').drawImage(v,0,0);
    blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.96))}
  vfc.style.opacity=.2;setTimeout(()=>vfc.style.opacity=1,120);
  const f={id:crypto.randomUUID?.()||String(Date.now()),t:Date.now(),name:'Frame',kind:'img',blob,expo:cam.expo,cfg:{...cam.cfg,seed:(Math.random()*4e9)>>>0,res:2400}};
  await put(f);openFrame(f);
};
$('snap').onchange=async e=>{const file=e.target.files[0];e.target.value='';if(!file)return;
  const f={id:crypto.randomUUID?.()||String(Date.now()),t:Date.now(),name:'Frame',kind:'img',blob:file,expo:1,cfg:{...cam.cfg,seed:(Math.random()*4e9)>>>0,res:2400}};await put(f);openFrame(f)};
$('imp').onchange=async e=>{const files=[...e.target.files];e.target.value='';let first=null;
  for(const file of files){const f={id:(crypto.randomUUID?.()||String(Date.now()+Math.random())),t:Date.now(),name:file.name,kind:RAW_EXT.test(file.name)?'raw':'img',blob:file,expo:null,cfg:{...cam.cfg,seed:(Math.random()*4e9)>>>0,res:2400}};
    await put(f);first=first||f}
  if(files.length>1){toast(files.length+' frames added to the light table');show('vTable')}else if(first)openFrame(first)};

// ---------- DARKROOM ----------
const dOut=$('dOut');let de=null;try{de=new Engine(dOut)}catch(e){}
const dk={f:null,src:null,mx:.5,my:.5};
async function decode(f){
  if(f.kind==='raw'){
    const {default:LibRaw}=await import('../raw/index.js');const raw=new LibRaw();
    await raw.open(new Uint8Array(await f.blob.arrayBuffer()),{halfSize:true,noAutoBright:true,outputBps:16,gamm:[1,1],useCameraWb:true,outputColor:1,userQual:0});
    const im=await raw.imageData();raw.dispose();let d=im.data;
    if(im.bits===16&&!(d instanceof Uint16Array))d=new Uint16Array(d.buffer,d.byteOffset,d.byteLength>>1);
    return {data:d,w:im.width,h:im.height,stride:im.colors||3,scale:1/(im.bits===16?65535:255)};
  }
  const bmp=await createImageBitmap(f.blob,{imageOrientation:'from-image'}),sc=Math.min(1,5000/Math.max(bmp.width,bmp.height));
  const c=document.createElement('canvas');c.width=Math.round(bmp.width*sc);c.height=Math.round(bmp.height*sc);c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);bmp.close?.();
  const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data,fl=new Float32Array(d.length);for(let i=0;i<d.length;i++)fl[i]=toLin[d[i]];
  return {data:fl,w:c.width,h:c.height,stride:4,scale:1};
}
async function openFrame(f){
  dk.f=f;dk.raw=null;dk.mx=.5;dk.my=.5;show('vDark');syncDark();$('saveBox').hidden=true;
  $('dTitle').textContent=f.kind==='raw'?'RAW negative':'Darkroom';$('dTag').textContent=f.name;
  if(!de){$('dStats').textContent='This browser has no WebGL2, which the simulator needs.';return}
  $('dBusy').hidden=false;$('dBusy').textContent=f.kind==='raw'?'Decoding RAW…':'Developing…';
  try{dk.raw=await decode(f)}catch(e){$('dBusy').textContent='Couldn’t read this file: '+(e.message||e);return}
  if(dk.f!==f)return;prepare();$('dBusy').hidden=true;
}
function prepare(){
  const f=dk.f,r=resample(dk.raw.data,dk.raw.w,dk.raw.h,dk.raw.stride,dk.raw.scale,f.cfg.res);
  if(f.expo==null){f.expo=f.kind==='raw'?meterExpo(r.lin):1;put(f)}
  const halo=buildHalo(r.lin,r.w,r.h);dk.src={lin:r.lin,W:r.w,H:r.h,halo,expo:f.expo};
  dOut.width=r.w;dOut.height=r.h;
  const sc=$('dSrc');sc.width=r.w;sc.height=r.h;const sx=sc.getContext('2d'),id=sx.createImageData(r.w,r.h);
  for(let i=0,j=0;i<r.w*r.h;i++,j+=3){id.data[i*4]=enc(r.lin[j]*f.expo);id.data[i*4+1]=enc(r.lin[j+1]*f.expo);id.data[i*4+2]=enc(r.lin[j+2]*f.expo);id.data[i*4+3]=255}
  sx.putImageData(id,0,0);
  de.setLinear(r.lin,r.w,r.h);de.setHalo(halo.res,halo.w,halo.h);develop();
}
let saveT=0;
function develop(){
  const f=dk.f,s=dk.src;if(!s)return;
  de.gl.activeTexture(de.gl.TEXTURE0);de.gl.bindTexture(de.gl.TEXTURE_2D,de.texImg);de.gl.activeTexture(de.gl.TEXTURE1);de.gl.bindTexture(de.gl.TEXTURE_2D,de.texHalo);
  const P=de.draw(f.cfg,s.W,s.H,s.expo);dk.P=P;
  const n=v=>v>=1e9?(v/1e9).toFixed(1)+' billion':Math.round(v).toLocaleString();
  $('dStats').innerHTML=[['Crystals',n(f.cfg.count)],['Per pixel per layer',n(P.N)],['Median crystal',P.aMed.toFixed(2)+' µm²'],['Halation',s.halo.haloPx.toFixed(0)+' px'],['Scan',s.W+'×'+s.H]].map(([k,v])=>`<span>${k} <b>${v}</b></span>`).join('');
  micro();$('saveBox').hidden=true;clearTimeout(saveT);saveT=setTimeout(saveThumb,600);
}
function micro(){if(!dk.src)return;const m=microscope($('mic'),dk.src,dk.f.cfg,dk.P,dk.mx,dk.my);
  $('mStats').innerHTML=`<span>Crystals in view <b>${m.tot.toLocaleString()}</b></span><span>Developed <b>${(100*m.dev/m.tot).toFixed(0)}%</b></span><span>Field <b>${m.field} µm</b></span>`;
  $('mark').style.left=dk.mx*100+'%';$('mark').style.top=dk.my*100+'%'}
async function saveThumb(){const f=dk.f;if(!f)return;const c=document.createElement('canvas'),s=320/Math.max(dOut.width,dOut.height);
  c.width=Math.round(dOut.width*s);c.height=Math.round(dOut.height*s);c.getContext('2d').drawImage(dOut,0,0,c.width,c.height);
  f.thumb=await new Promise(r=>c.toBlob(r,'image/jpeg',.8));await put(f);setLast()}
function syncDark(){const c=dk.f.cfg;$('dStock').value=c.stock;$('dLight').value=c.light;$('dEv').value=c.ev;$('dCnt').value=Math.log10(c.count);$('dAh').checked=c.ah;
  $('dSb').value=c.sb;$('dSc').value=c.sc;$('dRes').value=c.res;
  $('dEvV').textContent=(c.ev>0?'+':'')+c.ev.toFixed(1)+' EV';$('dCntV').textContent=(c.count/1e9).toFixed(c.count<1e10?2:1)+' B';
  $('dSbV').textContent=(c.sb>0?'+':'')+c.sb.toFixed(2);$('dScV').textContent=c.sc.toFixed(2)+'×'}
let raf=0;const later=()=>{syncDark();cancelAnimationFrame(raf);raf=requestAnimationFrame(develop)};
const C=()=>dk.f.cfg;
$('dStock').onchange=e=>{const i=+e.target.value,s=STOCKS[i];Object.assign(C(),{stock:i,count:s.count,mono:s.mono,ah:s.ah,bal:s.bal});later()};
$('dLight').onchange=e=>{C().light=e.target.value;later()};
$('dEv').oninput=e=>{C().ev=Math.round(+e.target.value*3)/3;later()};
$('dCnt').oninput=e=>{C().count=10**+e.target.value;later()};
$('dAh').onchange=e=>{C().ah=e.target.checked;later()};
$('dSb').oninput=e=>{C().sb=+e.target.value;later()};
$('dSc').oninput=e=>{C().sc=+e.target.value;later()};
$('dRes').onchange=e=>{C().res=+e.target.value;if(dk.raw)prepare()};
$('dReexp').onclick=()=>{C().seed=(Math.random()*4e9)>>>0;develop()};
$('dBack').onclick=()=>show('vTable');
dOut.addEventListener('click',e=>{const r=dOut.getBoundingClientRect();dk.mx=(e.clientX-r.left)/r.width;dk.my=(e.clientY-r.top)/r.height;micro()});
const fr=$('dFrame'),cmp=$('dCmp'),on=e=>{e.preventDefault();fr.classList.add('cmp')},off=()=>fr.classList.remove('cmp');
cmp.addEventListener('pointerdown',on);['pointerup','pointerleave','pointercancel'].forEach(t=>cmp.addEventListener(t,off));
cmp.addEventListener('keydown',e=>{if(e.key===' '||e.key==='Enter')on(e)});cmp.addEventListener('keyup',off);
$('dCopy').onclick=async()=>{const f=dk.f,c={...f,id:crypto.randomUUID?.()||String(Date.now()),t:Date.now(),cfg:{...f.cfg,seed:(Math.random()*4e9)>>>0},thumb:null};
  await put(c);dk.f=c;develop();toast('New copy developed from the same negative')};
let delArm=0;$('dDel').onclick=async()=>{const b=$('dDel');if(Date.now()-delArm>3000){delArm=Date.now();b.textContent='Tap again to delete';setTimeout(()=>b.textContent='Delete frame',3000);return}
  await del(dk.f.id);dk.f=null;dk.src=null;b.textContent='Delete frame';setLast();show('vTable')};

// ---------- export ----------
const fname=ext=>`halide-${STOCKS[C().stock].id}-${new Date(dk.f.t).toISOString().slice(0,19).replace(/[:T]/g,'-')}.${ext}`;
async function saveFile(blob,name){
  if(inClaude){try{const dl=window.claude?.use?await window.claude.use('downloads'):null;if(dl){await dl.save({filename:name,data:blob});return true}}catch(e){if(/declin|cancel|abort/i.test(String(e?.message||e)))return true}}
  else{try{const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),4000);return true}catch{}}
  return false;
}
const jpegBlob=()=>new Promise(r=>dOut.toBlob(r,'image/jpeg',.95));
$('dJpg').onclick=async()=>{if(!dk.src)return;const b=await jpegBlob();if(!await saveFile(b,fname('jpg'))){const im=$('saveImg');im.src=URL.createObjectURL(b);$('saveBox').hidden=false}};
$('dTif').onclick=async()=>{if(!dk.src)return;const px=de.drawFloat(C(),dk.src.W,dk.src.H,dk.src.expo);develop();
  if(!px){toast('This device can’t render 32-bit float. Use JPEG instead.');return}
  if(!await saveFile(tiff32(px,dk.src.W,dk.src.H),fname('tif')))toast('Saving files isn’t available here.')};
if(!inClaude&&navigator.canShare){$('dShare').hidden=false;$('dShare').onclick=async()=>{const b=await jpegBlob(),file=new File([b],fname('jpg'),{type:'image/jpeg'});
  if(navigator.canShare({files:[file]}))navigator.share({files:[file]}).catch(()=>{});else toast('Sharing files isn’t supported here.')}}

// ---------- LIGHT TABLE ----------
const urls=[];
async function renderTable(){const list=await all();urls.splice(0).forEach(u=>URL.revokeObjectURL(u));
  $('empty').hidden=list.length>0;
  $('grid').innerHTML=list.map(f=>{const u=f.thumb?URL.createObjectURL(f.thumb):'';if(u)urls.push(u);
    return `<button class="tile" data-id="${esc(f.id)}">${u?`<img src="${u}" alt="">`:'<img alt="">'}<span><b>${esc(STOCKS[f.cfg.stock].name)}</b>${esc(new Date(f.t).toLocaleString())}${f.kind==='raw'?' · RAW':''}</span></button>`}).join('');
}
$('grid').onclick=e=>{const b=e.target.closest('.tile');if(b){const f=mem.get(b.dataset.id);if(f)openFrame(f)}};
async function setLast(){const list=await all(),f=list.find(x=>x.thumb);const l=$('last');if(l._u)URL.revokeObjectURL(l._u);
  if(f){l._u=URL.createObjectURL(f.thumb);l.style.backgroundImage=`url("${l._u}")`}else l.style.backgroundImage=''}

// ---------- boot ----------
$('where').textContent=inClaude?'In Claude · camera opens your camera app':'';
if(!inClaude&&'serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
setLast();show('vCam');
