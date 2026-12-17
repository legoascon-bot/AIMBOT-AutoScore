'use strict';
// Independently implemented adapter for the publicly released InstaDarts s_960 and s_1280
// keypoint model. The unmodified model is fetched directly from its author.
// No camera frame is transmitted; the Google LiteRT runtime runs locally.
const DART_AI_SIZE=960;
const DART_AI_RUNTIME='https://cdn.jsdelivr.net/npm/@litertjs/core@2.5.3/+esm';
const DART_AI_WASM='https://cdn.jsdelivr.net/npm/@litertjs/core@2.5.3/wasm/';
const DART_AI_MODEL='https://raw.githubusercontent.com/Instadarts/instadarts/099b272fff407485c8d70c75184f0945877bad4a/src/client/public/models/s_960.tflite';
const DART_AI_MODEL_ALT='https://cdn.jsdelivr.net/gh/Instadarts/instadarts@099b272fff407485c8d70c75184f0945877bad4a/src/client/public/models/s_960.tflite';

function decodeDartAI(tensors, crop, size=DART_AI_SIZE){
 const multi=tensors.find(t=>t.shape?.[t.shape.length-2]===3);
 const single=tensors.find(t=>t.shape?.[t.shape.length-2]===10);
 if(!multi||!single)throw Error('Sorties du modèle incompatibles');
 const read=(tensor,channels)=>{
  const data=tensor.data,n=data.length/channels;
  if(!Number.isInteger(n)||n<=0)throw Error('Dimensions incompatibles');
  const points=[];
  for(let cls=0;cls<channels-2;cls++){
   let best=-Infinity,idx=-1;
   for(let i=0;i<n;i++){
    const c=data[cls*n+i];
    if(channels===3){if(c>=.12)points.push({x:data[(channels-2)*n+i],y:data[(channels-1)*n+i],confidence:c,cls:8});}
    else if(c>best){best=c;idx=i;}
   }
   if(channels!==3&&best>=.12)points.push({x:data[(channels-2)*n+idx],y:data[(channels-1)*n+idx],confidence:best,cls});
  }
  return points;
 };
 const all=[...read(single,10),...read(multi,3)].filter(p=>Number.isFinite(p.confidence)&&Number.isFinite(p.x)&&Number.isFinite(p.y));
 const normalized=all.every(p=>Math.max(Math.abs(p.x),Math.abs(p.y))<=2);
 const map=p=>({...p,point:[(crop.x+p.x/(normalized?1:size)*crop.size)/crop.w,(crop.y+p.y/(normalized?1:size)*crop.size)/crop.h]});
 const board=all.filter(p=>p.cls!==8).map(map).filter(p=>p.point.every(v=>Number.isFinite(v)&&v>=0&&v<=1));
 const tips=[];
 for(const a of all.filter(p=>p.cls===8).sort((a,b)=>b.confidence-a.confidence).map(map)){
  if(!a.point.every(Number.isFinite)||a.point.some(v=>v<0||v>1))continue;
  if(!tips.some(b=>Math.hypot((a.point[0]-b.point[0])*crop.w,(a.point[1]-b.point[1])*crop.h)<Math.max(3,crop.size*.009)))tips.push(a);
  if(tips.length>=12)break;
 }
 return {board,tips};
}
function aiCrop(frame,inv=null){
 const w=frame.width,h=frame.height;
 let l=0,r=w,t=0,b=h;
 if(inv){
  const pts=Array.from({length:48},(_,i)=>transform(inv,[Math.sin(i*Math.PI/24)*1.25,Math.cos(i*Math.PI/24)*1.25])).filter(Boolean);
  if(pts.length){l=Math.max(0,Math.min(...pts.map(p=>p[0]*w)));r=Math.min(w,Math.max(...pts.map(p=>p[0]*w)));t=Math.max(0,Math.min(...pts.map(p=>p[1]*h)));b=Math.min(h,Math.max(...pts.map(p=>p[1]*h)));}
 }
 // Square with padding rather than stretching an oblique board or cropping a scoring edge.
 const size=Math.max(1,r-l,b-t),cx=(l+r)/2,cy=(t+b)/2;
 const place=(center,extent)=>extent>=size?Math.min(Math.max(0,center-size/2),extent-size):(extent-size)/2;
 return {x:place(cx,w),y:place(cy,h),size,w,h};
}
let dartRuntimePromise=null;
class LocalDartAI{
 constructor(size=DART_AI_SIZE){this.size=size;this.state='idle';this.promise=null;this.runner=null;this.busy=false;this.error='';this.inputBuffer=null;this.sourceCanvas=null;this.inputCanvas=null;}
 async load(){
  if(this.runner){this.state='ready';return this.runner;}
  if(this.promise)return this.promise;
  this.state='loading';
  this.promise=(async()=>{
   if(!dartRuntimePromise)dartRuntimePromise=import(DART_AI_RUNTIME).then(async lib=>{await lib.loadLiteRt(DART_AI_WASM);return lib;}).catch(e=>{dartRuntimePromise=null;throw e;});
   const lib=await dartRuntimePromise;
   let modelError;
   // Load only the original public model, not a cloud inference endpoint.
   for(const url of [DART_AI_MODEL,DART_AI_MODEL_ALT].map(u=>u.replace('s_960', 's_'+this.size))){
    for(const accelerator of (navigator.gpu?['webgpu','wasm']:['wasm'])){
     try{const model=await lib.loadAndCompile(url,{accelerator,cpuOptions:{numThreads:1}});return {lib,model,accelerator,url};}catch(e){modelError=e;}
    }
   }
   throw modelError||Error('Modèle indisponible');
  })().then(r=>{this.runner=r;this.state='ready';return r;}).catch(e=>{this.state='error';this.error=String(e?.message||e);this.promise=null;throw e;});
  return this.promise;
 }
 async infer(frame,inv=null,cropOverride=null){
  // Own the lock across both GPU execution and any CPU fallback.
  if(this.busy)throw Error('Analyse déjà en cours');this.busy=true;
  try{
   try{return await this.runOnce(frame,inv,cropOverride);}
   catch(e){
    if(this.runner?.accelerator!=='webgpu')throw e;
    const {lib,model,url}=this.runner;
    try{model.delete?.();}catch{}
    this.runner=null;this.promise=null;
    const cpu=await lib.loadAndCompile(url,{accelerator:'wasm',cpuOptions:{numThreads:1}});
    this.runner={lib,model:cpu,accelerator:'wasm',url};this.state='ready';
    return await this.runOnce(frame,inv,cropOverride);
   }
  }finally{this.busy=false;}
 }
 async runOnce(frame,inv=null,cropOverride=null){
  let input,deviceInput,outputs;
  try{
   const {lib,model,accelerator}=await this.load(),crop=cropOverride||aiCrop(frame,inv),size=this.size;
   const src=this.sourceCanvas||(this.sourceCanvas=document.createElement('canvas'));if(src.width!==frame.width||src.height!==frame.height){src.width=frame.width;src.height=frame.height;}src.getContext('2d').putImageData(frame instanceof ImageData?frame:new ImageData(frame.data,frame.width,frame.height),0,0);
   const dst=this.inputCanvas||(this.inputCanvas=document.createElement('canvas'));if(dst.width!==size||dst.height!==size)dst.width=dst.height=size;
   const ctx=dst.getContext('2d',{willReadFrequently:true});ctx.fillStyle='#777';ctx.fillRect(0,0,size,size);ctx.imageSmoothingQuality='high';
   ctx.drawImage(src,-crop.x*size/crop.size,-crop.y*size/crop.size,frame.width*size/crop.size,frame.height*size/crop.size);
   const pixels=ctx.getImageData(0,0,size,size).data,n=size**2,data=this.inputBuffer||(this.inputBuffer=new Float32Array(n*3));
   for(let i=0;i<n;i++){data[i]=pixels[i*4]/255;data[i+n]=pixels[i*4+1]/255;data[i+2*n]=pixels[i*4+2]/255;}
   input=new lib.Tensor(data,[1,3,size,size]);
   if(accelerator==='webgpu')try{deviceInput=await input.moveTo('webgpu');}catch{}
   outputs=await model.run(deviceInput||input);
   const readbacks=await Promise.allSettled(Array.from(outputs).map(async out=>{
    let cpu=out;try{if(accelerator==='webgpu'&&out.accelerator!=='wasm')cpu=await out.moveTo('wasm');return {shape:Array.from(cpu.shape||out.shape||[]),data:Float32Array.from(cpu.toTypedArray())};}finally{if(cpu!==out)cpu.delete?.();out.delete?.();}
   }));
   const failed=readbacks.find(x=>x.status==='rejected');if(failed)throw failed.reason;
   const tensors=readbacks.map(x=>x.value);
   // Some runtime versions don't expose .shape on the Tensor wrapper: use the
   // model's own shape metadata, not assumptions about output order.
   const details=model.getOutputDetails?.();
   for(let i=0;i<tensors.length;i++)if(tensors[i].shape.length===0)tensors[i].shape=Array.from(details?.[i]?.shape||details?.[i]?.dimensions||[]);
   return decodeDartAI(tensors,crop,size);
  }finally{try{outputs?.delete?.();}catch{}try{if(deviceInput&&deviceInput!==input)deviceInput.delete?.();}catch{}try{input?.delete?.();}catch{}}
 }
}

// Eight semantic landmarks of the published model: outer double wire,
// between the listed sectors, expressed with AIMBOT's board convention.
// They are an independent calibration seed; the measured wires must still
// validate the resulting projection before it is accepted.
const AI_ANCHOR_SECTORS=[[18,4],[4,13],[10,15],[15,2],[7,16],[16,8],[14,9],[9,12]];
function neuralBoardSeed(pred,frame){
 const picks=pred.board.filter(p=>p.confidence>=.65);
 if(picks.length<5||new Set(picks.map(p=>Math.floor(p.cls/2))).size<3)return null;
 const matches=picks.map(p=>{const [a,b]=AI_ANCHOR_SECTORS[p.cls],t=(SEGMENTS.indexOf(a)+SEGMENTS.indexOf(b))*Math.PI/20;return {board:[Math.sin(t),-Math.cos(t)],image:p.point,weight:p.confidence};});
 let best=null;const scale=Math.max(frame.width,frame.height),err=(h,m)=>{const p=transform(h,m.board);return p?Math.hypot((p[0]-m.image[0])*frame.width,(p[1]-m.image[1])*frame.height):Infinity;};
 for(let a=0;a<matches.length-3;a++)for(let b=a+1;b<matches.length-2;b++)for(let c=b+1;c<matches.length-1;c++)for(let d=c+1;d<matches.length;d++){
  const h=fitWireHomography([matches[a],matches[b],matches[c],matches[d]]);if(!h)continue;
  const good=matches.filter(m=>err(h,m)<Math.max(3,scale*.008)),mean=good.reduce((s,m)=>s+err(h,m),0)/Math.max(1,good.length);
  if(good.length>=5&&(!best||good.length>best.good.length||good.length===best.good.length&&mean<best.mean))best={good,mean};
 }
 if(!best)return null;
 const fit=fitWireHomography(best.good),pts=CARDINALS.map(p=>transform(fit,p));
 if(!pts.every(p=>p&&p.every(v=>Number.isFinite(v)&&v>=0&&v<=1))||!validCalibration(pts))return null;
 const dense=denseWireFit(frame,pts);
 if(!dense||dense.count<220||dense.error>Math.max(1.2,scale*.003))return null;
 return {points:dense.points,numberVerified:true,method:'neural-wires',wires:dense.count,wireError:dense.error};
}
function neuralCrops(raw,inv,pose,w,h){
 const full=aiCrop(raw),pts=[];
 for(let i=0;i<48;i++){const t=i*Math.PI/24,p=transform(inv,[Math.sin(t),Math.cos(t)]);if(p)pts.push(posePoint(p,pose,w,h));}
 if(!pts.length)return [full];
 const xs=pts.map(p=>p[0]*raw.width),ys=pts.map(p=>p[1]*raw.height);
 const cx=(Math.min(...xs)+Math.max(...xs))/2,cy=(Math.min(...ys)+Math.max(...ys))/2,span=Math.max(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys));
 const make=f=>({x:cx-span*f/2,y:cy-span*f/2,size:span*f,w:raw.width,h:raw.height});
 // The wider view preserves the flight; the tighter view gives the tip more pixels.
 const primary=make(1.31),extra=make(1.12);
 const center={...full,x:(raw.width-full.size)/2,y:(raw.height-full.size)/2};
 return [primary, Math.abs(primary.size-center.size)/primary.size>.12||Math.hypot(primary.x-center.x,primary.y-center.y)>primary.size*.09?center:extra];
}
function neuralEvidence(predictions,pose,frame,H,diff,oldPoints,found=null,inv=null){
 const {width:w,height:h}=frame,unit=Math.max(.8,Math.max(w,h)/430),dist=(a,b)=>Math.hypot((a[0]-b[0])*w,(a[1]-b[1])*h);
 const groups=[];
 for(let pass=0;pass<predictions.length;pass++)for(const p of predictions[pass].tips){
  const observation=predictions[pass],pt=posePoint(p.point,observation.pose||pose,w,h,true),q=transform(H,pt);
  if(!q||!q.every(Number.isFinite)||Math.hypot(...q)>1.005)continue;
  const nearOld=oldPoints.some(x=>dist(x,pt)<Math.max(3,unit*3.4));
  const x=Math.round(pt[0]*w),y=Math.round(pt[1]*h),radius=Math.max(4,Math.round(unit*8));
  let changed=0,near=Infinity;
  for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++)if(dx*dx+dy*dy<=radius*radius&&x+dx>=0&&x+dx<w&&y+dy>=0&&y+dy<h&&diff.mask[(y+dy)*w+x+dx]){changed++;near=Math.min(near,Math.hypot(dx,dy));}
  const geom=found?Math.min(dist(pt,found.point),found.bodyPoint?dist(pt,found.bodyPoint):Infinity,...(found.geometryAlternatives||[]).map(q=>dist(pt,q))):Infinity;
  // A stationary number ring, a previous dart, or a distant object cannot be a newly landed tip.
  if(changed<Math.max(3,Math.round(unit*2))&&geom>unit*5)continue;
  // The silhouette may point at the barrel rather than the steel tip.
  // Preserve a separate high-confidence hypothesis if nearby *new* pixels
  // support it. It remains review-only when the geometry disagrees.
  const independentNovelty=!!found&&geom>unit*22;
  if(independentNovelty&&(p.confidence<.75||near>unit*4||changed<Math.max(8,Math.round(unit*6))))continue;
  // Tight groups can contain two real tips only a few pixels apart. Allow a
  // new silhouette to support a nearby proposal, but mark it review-only.
  if(nearOld&&(!found||geom>unit*5||changed<Math.max(6,Math.round(unit*4))))continue;
  if(!found&&(p.confidence<.45||near>unit*5))continue;
  const g=groups.find(g=>dist(g.point,pt)<Math.max(3,unit*4));
  const evidence={point:pt,confidence:p.confidence,changed,near,geom,nearOld,independentNovelty,pass,frameId:observation.frameId??pass};
  if(g){g.hits.push(evidence);if(p.confidence>g.confidence)Object.assign(g,{...evidence,hits:g.hits});}
  else groups.push({...evidence,hits:[evidence]});
 }
 for(const g of groups){
  g.nearOld=g.hits.some(p=>p.nearOld);
  g.independentNovelty=g.hits.every(p=>p.independentNovelty);
  g.agreement=new Set(g.hits.map(p=>p.pass)).size;
  g.frames=new Set(g.hits.map(p=>p.frameId)).size;
  // Robust coordinates from corroborating exposures: retain the score of the
  // best point if another observation crosses a scoring wire.
  const labels=new Set(g.hits.map(p=>scorePoint(transform(H,p.point)).label));
  g.modelConflict=labels.size>1;
  if(g.modelConflict){
   const label=scorePoint(transform(H,g.point)).label;
   const rival=g.hits.filter(p=>scorePoint(transform(H,p.point)).label!==label).sort((a,b)=>b.confidence-a.confidence)[0];
   if(rival)g.rival={point:rival.point,score:scorePoint(transform(H,rival.point))};
  }else if(g.frames>=2){
   // Take one best-quality vote per actual exposure.
   const byFrame=new Map();
   for(const hit of g.hits)if(!byFrame.has(hit.frameId)||hit.confidence>byFrame.get(hit.frameId).confidence)byFrame.set(hit.frameId,hit);
   g.point=fuseBoardTips([...byFrame.values()],g.point,H,inv);
  }
  g.score=scorePoint(transform(H,g.point));g.rank=g.confidence+.055*(g.agreement-1)+.09*(g.frames-1)+Math.min(.10,g.changed/(unit*unit*160))-(found?Math.min(.18,g.geom/(unit*100)):0);
 }
 const ranked=groups.filter(g=>g.score.label!=='Miss').sort((a,b)=>b.rank-a.rank);
 // Distinct groups can still be competing point estimates of the same dart.
 // A similar-confidence hypothesis on the other side of a wire is a review,
 // not evidence that the first group is precise.
 for(const g of ranked){
  const rival=ranked.find(q=>q!==g&&q.score.label!==g.score.label&&dist(q.point,g.point)<=unit*12&&q.rank>=g.rank-.12);
  if(rival){g.modelConflict=true;g.rival??={point:rival.point,score:rival.score};}
 }
 return ranked;
}

/*
Port of the weighted board-coordinate fusion and wire guard from ThrowVision
(scorer.py, 02ec1c658b5f0456a75e8e63c0e3b838ad9e8b28). AIMBOT uses different
observations of a single camera and its own calibrated wire distance.
MIT License

Copyright (c) 2025 kashiwagiren

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
function fuseBoardTips(hits,best,H,inv){
 if(!inv||hits.length<2)return best;
 const board=transform(H,best),label=scorePoint(board).label;
 let sum=0,x=0,y=0;
 for(const hit of hits){
  const q=transform(H,hit.point),w=hit.confidence;
  if(!q||!board||!q.every(Number.isFinite)||!Number.isFinite(w)||w<=0||
     scorePoint(q).label!==label||Math.hypot(q[0]-board[0],q[1]-board[1])*170>6)return best;
  sum+=w;x+=q[0]*w;y+=q[1]*w;
 }
 const mean=[x/sum,y/sum];
 if(scoringBoundaryMm(mean)<6||scorePoint(mean).label!==label)return best;
 const point=transform(inv,mean);
 return point&&point.every(v=>Number.isFinite(v)&&v>=0&&v<=1)&&scorePoint(transform(H,point)).label===label?point:best;
}

// This is an optional second opinion. A model change does not add another
// exposure, and a detail-only prediction cannot commit a score.
function needsDetail(ai,found,H){
 if(!ai)return !!found;
 if(!found)return ai.confidence<.8||ai.modelConflict;
 if(ai.modelConflict)return true;
 if(ai.agreement>=2&&ai.confidence>=.85)return false;
 return ai.score.label!==scorePoint(transform(H,found.point)).label||
  (ai.confidence<.85&&scoringBoundaryMm(transform(H,ai.point))<=1.5);
}
function reviewTips(primary,detail,found,frame,H){
 const cv=found&&{point:found.point,score:scorePoint(transform(H,found.point))};
 const ai=primary[0],u=Math.max(.8,Math.max(frame.width,frame.height)/430);
 const dist=(a,b)=>Math.hypot((a.point[0]-b.point[0])*frame.width,(a.point[1]-b.point[1])*frame.height);
 const distanceToShape=q=>Math.min(q.geom??Infinity,cv?dist(q,cv):Infinity);
 const strongDetail=detail.filter(d=>d.confidence>=.78&&!d.nearOld&&d.near<=u*4);
 const candidates=primary.filter(q=>q.confidence>=.5||q.agreement>=2);
 // A shifted old tip may still have the highest model confidence. Prefer a
 // nearby pair of detectors when the visible silhouette supports it.
 const local=cv&&candidates.find(q=>q.confidence>=.65&&dist(q,cv)<u*8&&strongDetail.some(d=>dist(d,q)<u*5));
 const pick=local||candidates[0];
 const support=pick&&strongDetail.find(d=>dist(d,pick)<u*5);
 const conflict=support&&support.score.label!==pick.score.label;
 const prefer=pick&&(!cv||pick.nearOld||(!found.verified&&pick.confidence>=.75&&
  (distanceToShape(pick)<u*8||pick.independentNovelty&&pick.confidence>=.90))||
  (found.tipVisible&&pick.confidence>=.82&&distanceToShape(pick)<u*7.5));
 let first=prefer?pick:cv;
 if(conflict&&(prefer||local)&&support.confidence>pick.confidence+.10)first=support;
 if(!pick&&strongDetail.length&&(!cv||!found.verified&&dist(strongDetail[0],cv)<u*8))first=strongDetail[0];
 if(!first)return [];
 const temporal=found?.temporalAlternative;
 const choices=[first,cv,pick,support,ai?.rival,...candidates,...strongDetail,...(found?.aiChoices||[]),
  temporal&&{point:temporal,score:scorePoint(transform(H,temporal))}];
 const seen=new Set(),out=[];
 for(const q of choices){
  if(!q||seen.has(q.score.label))continue;
  seen.add(q.score.label);out.push({point:q.point,score:q.score});
 }
 return out;
}
