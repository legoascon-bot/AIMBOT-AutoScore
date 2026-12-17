'use strict';
// Foreground segmentation designed for a real, noisy camera. Estimate a
// separate robust brightness correction for dark, mid and light background
// tones; tolerate small local displacement near wires. Keep thin metal
// shafts where the color cannot be explained by any neighboring background.
function foregroundDiff(frame,reference,mask,threshold=16,{local=2,clean=true}={}){
 const {width:w,height:h,data:a}=frame,b=reference.data;
 const hist=Array.from({length:3},()=>Array.from({length:3},()=>new Int32Array(511))),counts=Array.from({length:3},()=>[0,0,0]);
 const bins=[48,128,208];
 for(let i=17;i<mask.length;i+=31)if(mask[i]){
  const k=i*4;
  for(let c=0;c<3;c++){const t=Math.min(2,b[k+c]>>6);hist[c][t][a[k+c]-b[k+c]+255]++;counts[c][t]++;}
 }
 const bias=hist.map((hs,c)=>hs.map((h,t)=>{
  if(counts[c][t]<15)return null;let n=0;for(let i=0;i<511;i++){n+=h[i];if(n>counts[c][t]/2)return i-255;}return 0;
 }));
 for(const v of bias)for(let i=0;i<3;i++)if(v[i]===null)v[i]=v.find(x=>x!==null)||0;
 const lut=bias.map(v=>Float32Array.from({length:256},(_,x)=>{
  const t=x<128?0:1,u=Math.max(0,Math.min(1,(x-bins[t])/(bins[t+1]-bins[t])));return x+v[t]*(1-u)+v[t+1]*u;
 }));
 const out=new Uint8Array(mask.length),weak=new Uint8Array(mask.length),raw=new Uint8Array(mask.length);
 let count=0,rawCount=0;
 function err(k,j){const r=Math.abs(a[k]-lut[0][b[j]]),g=Math.abs(a[k+1]-lut[1][b[j+1]]),bl=Math.abs(a[k+2]-lut[2][b[j+2]]);return (r+g+bl)/3+.12*Math.max(r,g,bl);}
 for(let i=0;i<mask.length;i++)if(mask[i]){
  const k=i*4;if(a[k+3]===0||b[k+3]===0)continue;const d=err(k,k);
  if(d<threshold*.63)continue;
  if(d>=threshold)raw[i]=1,rawCount++;
  const x=i%w,y=(i/w)|0;let best=d;
  // Only test neighbors at color changes; this prevents moving wire borders
  // becoming a giant connected foreground component on the entire board.
  if(local&&x>=local&&y>=local&&x<w-local&&y<h-local){
   for(let dy=-local;dy<=local&&best>threshold*.53;dy++)for(let dx=-local;dx<=local&&best>threshold*.53;dx++){
    if(!dx&&!dy)continue;const j=(i+dx+dy*w)*4,match=err(k,j);if(match<best)best=match;
   }
  }
  if(best>=threshold)out[i]=1;
  else if(best>=threshold*.62||d>=threshold*1.35&&best>=threshold*.4)weak[i]=1;
 }
 if(clean){
  // Remove isolated sensor noise, retain single-pixel shafts linked along
  // the line, and connect weak signal attached to a genuinely changed pixel.
  const source=out.slice();
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const i=y*w+x;if(!mask[i])continue;
   const near=source[i-1]+source[i+1]+source[i-w]+source[i+w]+source[i-w-1]+source[i-w+1]+source[i+w-1]+source[i+w+1];
   if(source[i]&&near<1)out[i]=0;else if(weak[i]&&near>=2)out[i]=1;
  }
 }
 for(const v of out)count+=v;
 return {mask:out,count,raw,rawCount,bias};
}
// Find connected components instead of allowing distant board/wire changes
// to disqualify an otherwise obvious dart. Each includes its pixel support
// so accepting one does not erase the difference for other thrown darts.
function impactComponents(binary,w,h,{gap=2,minSize=10,maxSize=Infinity}={}){
 const seen=new Uint8Array(binary.length),items=[];
 for(let i=0;i<binary.length;i++){
  if(!binary[i]||seen[i])continue;const ids=[i];seen[i]=1;let minX=w,minY=h,maxX=0,maxY=0,sx=0,sy=0;
  for(let head=0;head<ids.length;head++){
   const k=ids[head],x=k%w,y=(k/w)|0;sx+=x;sy+=y;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
   for(let dy=-gap;dy<=gap;dy++)for(let dx=-gap;dx<=gap;dx++){
    if(!dx&&!dy)continue;const xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h)continue;const n=yy*w+xx;if(binary[n]&&!seen[n]){seen[n]=1;ids.push(n);}
   }
  }
  if(ids.length<minSize||ids.length>maxSize)continue;
  items.push({ids,size:ids.length,cx:sx/ids.length,cy:sy/ids.length,minX,maxX,minY,maxY});
 }
 return items.sort((a,b)=>b.size-a.size);
}
function componentEnds(component,w,h){
 const {ids,cx,cy}=component,n=ids.length;
 let xx=0,xy=0,yy=0;for(const k of ids){const x=k%w-cx,y=(k/w|0)-cy;xx+=x*x;xy+=x*y;yy+=y*y;}
 const angle=.5*Math.atan2(2*xy,xx-yy),dx=Math.cos(angle),dy=Math.sin(angle),axis=ids.map(k=>({t:(k%w-cx)*dx+((k/w|0)-cy)*dy,l:-(k%w-cx)*dy+((k/w|0)-cy)*dx})).sort((a,b)=>a.t-b.t);
 const low=axis[Math.floor(n*.003)].t,high=axis[Math.floor(n*.997)].t,span=high-low;
 if(span<4)return null;
 const ends=[low,high].map((t,index)=>{
  const tail=axis.filter(v=>index?v.t>=high-span*.24:v.t<=low+span*.24);
  const local=axis.filter(v=>index?v.t>=high-Math.max(2,span*.055):v.t<=low+Math.max(2,span*.055));
  const lm=tail.reduce((s,v)=>s+v.l,0)/Math.max(1,tail.length),mean=local.reduce((s,v)=>s+v.l,0)/Math.max(1,local.length);
  const width=Math.sqrt(tail.reduce((s,v)=>s+(v.l-lm)**2,0)/Math.max(1,tail.length));
  return {point:[(cx+t*dx-mean*dy)/w,(cy+t*dy+mean*dx)/h],width,density:tail.length/Math.max(1,span*.24)};
 });
 const learned=typeof tipProbability==='function'?tipProbability(ends[0],ends[1]):.5;
 const narrow=ends[0].width+ends[0].density*.18,wide=ends[1].width+ends[1].density*.18;
 if(learned<.5||learned===.5&&wide<narrow)ends.reverse();
 const taper=Math.max(narrow,wide)/Math.max(.7,Math.min(narrow,wide));
 const anisotropy=(xx+yy+Math.hypot(xx-yy,2*xy))/Math.max(1,xx+yy-Math.hypot(xx-yy,2*xy));
 return {point:ends[0].point,alternate:ends[1].point,ends,span,taper,anisotropy,probability:Math.max(learned,1-learned),component,size:n,confidence:taper>1.5&&anisotropy>2&&span>12&&Math.max(learned,1-learned)>.82};
}
function impactCandidates(binary,w,h,H,maskCount,opts={}){
 const maxSize=maskCount*.14,minSize=Math.max(9,Math.floor(maskCount*.000035));
 const components=impactComponents(binary,w,h,{gap:Math.max(1,Math.min(3,Math.round(Math.max(w,h)/420))),minSize,maxSize});
 const out=[];
 // A dark shaft can disappear against a black segment, splitting it from the flight.
 // Rejoin collinear fragments where their axes indicate one physical dart.
 const ends=new Map(components.slice(0,40).map(c=>[c,componentEnds(c,w,h)]));
 const fragments=[...ends.values()].filter(o=>o&&o.span>=Math.max(7,Math.max(w,h)*.014));
 const merged=[];
 const vec=(a,b)=>[(b[0]-a[0])*w,(b[1]-a[1])*h];
 for(let i=0;i<fragments.length;i++)for(let j=i+1;j<fragments.length;j++){
  const a=fragments[i],b=fragments[j];if(Math.min(a.span,b.span)<Math.max(w,h)*.018)continue;
  const av=vec(a.point,a.alternate),bv=vec(b.point,b.alternate),na=Math.hypot(...av),nb=Math.hypot(...bv);if(Math.abs((av[0]*bv[0]+av[1]*bv[1])/(na*nb))<.87)continue;
  let nearest=null;for(const x of [a.point,a.alternate])for(const y of [b.point,b.alternate]){const v=vec(x,y),dist=Math.hypot(...v),lat=Math.abs(v[0]*av[1]-v[1]*av[0])/na;if(!nearest||dist<nearest.dist)nearest={dist,lat};}
  if(nearest.dist>Math.max(w,h)*.045||nearest.lat>Math.max(4,Math.max(w,h)*.016))continue;
  const ac=a.component,bc=b.component,n=ac.size+bc.size;merged.push({ids:[...ac.ids,...bc.ids],size:n,cx:(ac.cx*ac.size+bc.cx*bc.size)/n,cy:(ac.cy*ac.size+bc.cy*bc.size)/n,minX:Math.min(ac.minX,bc.minX),maxX:Math.max(ac.maxX,bc.maxX),minY:Math.min(ac.minY,bc.minY),maxY:Math.max(ac.maxY,bc.maxY),merged:true});
 }
 for(const component of [...components,...merged]){
  const found=ends.has(component)?ends.get(component):componentEnds(component,w,h);if(!found||found.span<7)continue;
  const a=transform(H,found.point),b=transform(H,found.alternate);
  if(!a||!b)continue;const ar=Math.hypot(...a),br=Math.hypot(...b);
  if(ar>1.19&&br>1.19)continue;
  if(ar>1.10&&br<=1.09){const v=found.point;found.point=found.alternate;found.alternate=v;}
  const tipRadius=Math.hypot(...transform(H,found.point)),tailRadius=Math.hypot(...transform(H,found.alternate));
  if(tipRadius<1.02&&tailRadius>1.13&&found.anisotropy>2&&found.span>Math.max(w,h)*.045)found.confidence=true;
  // A shaft crossing the face can be thin; a flight can be broad.
  // Reject long isolated wire arcs and tiny isolated speckles.
  const radius=Math.min(ar,br),scale=Math.sqrt(maskCount);
  if(found.span>scale*.72||found.anisotropy<1.15&&found.size<minSize*4)continue;
  found.rank=Math.sqrt(found.size)*Math.min(3,1+Math.log1p(found.anisotropy))*(radius<1.05?1:.6)*(component.merged?1.2:1);
  if(tipRadius<1.02&&tailRadius>1.10)found.rank*=1.24;
  if(opts.direction){const v=vec(found.point,found.alternate),n=Math.hypot(...v),dot=(v[0]*opts.direction[0]+v[1]*opts.direction[1])/n;if(dot<-.6&&tailRadius<1.08){const t=found.point;found.point=found.alternate;found.alternate=t;}found.rank*=Math.abs(dot)>.76?1.3:Math.abs(dot)<.4?.53:1;}
  out.push(found);
 }
 return out.sort((a,b)=>b.rank-a.rank);
}
// Compare the new silhouette across frames rather than requiring every
// unrelated camera pixel to remain perfectly still.
function maskOverlap(a,b){
 let both=0,either=0,ac=0,bc=0;for(let i=0;i<a.length;i++){if(a[i])ac++;if(b[i])bc++;if(a[i]&&b[i])both++;if(a[i]||b[i])either++;}
 return {iou:either?both/either:1,coverage:Math.min(ac,bc)?both/Math.min(ac,bc):0,ac,bc};
}
function blendAccepted(base,frame,found,margin=4){
 if(!found?.component)return frame;
 const data=new Uint8ClampedArray(base.data),w=base.width,h=base.height,c=found.component;
 // Update a tight dilation around changed pixels rather than swallowing the
 // entire image if a second dart arrived before the first was scored.
 for(const i of c.ids){const x=i%w,y=(i/w)|0;for(let yy=Math.max(0,y-margin);yy<=Math.min(h-1,y+margin);yy++){
  const start=(yy*w+Math.max(0,x-margin))*4,end=(yy*w+Math.min(w,x+margin+1))*4;
  data.set(frame.data.subarray(start,end),start);
 }}
 return {width:w,height:h,data};
}
// Track the calibrated face in real time using distributed wire/text edges.
// A robust affine fit corrects translation, rotation, scale and mild tilt.
// The original calibrated image remains the reference (no accumulated drift).
function trackPose(frame,landmarks,previous=null){
 const {width:w,height:h,data}=frame;if(landmarks.length<18)return {dx:0,dy:0,a:1,b:0,c:0,d:1,quality:0};
 const cx=w/2,cy=h/2,unit=Math.max(w,h)/420,lim=Math.max(10,Math.min(w,h)*.10);
 const gray=new Float32Array(w*h);for(let i=0;i<gray.length;i++){const k=i*4;gray[i]=data[k]*.299+data[k+1]*.587+data[k+2]*.114;}
 function sample(x,y){const ix=Math.floor(x),iy=Math.floor(y),u=x-ix,v=y-iy,i=iy*w+ix;return (gray[i]*(1-u)+gray[i+1]*u)*(1-v)+(gray[i+w]*(1-u)+gray[i+w+1]*u)*v;}
 function cost(p){
  let loss=0;for(const l of landmarks){
   const u=l.x-cx,v=l.y-cy,x=cx+p[0]+p[2]*u+p[3]*v,y=cy+p[1]+p[4]*u+p[5]*v;
   if(x<2||y<2||x>=w-2||y>=h-2){loss+=1.3;continue;}
   const gx=(sample(x+1,y)-sample(x-1,y))/2,gy=(sample(x,y+1)-sample(x,y-1))/2;
   loss+=Math.min(1.3,Math.hypot(gx*p[2]+gy*p[4]-l.gx,gx*p[3]+gy*p[5]-l.gy)/(15+Math.hypot(l.gx,l.gy)));
  }return loss/landmarks.length;
 }
 let p=previous?.a?[previous.dx,previous.dy,previous.a,previous.b,previous.c,previous.d]:[0,0,1,0,0,1],best=cost(p);
 const identity=[0,0,1,0,0,1],zero=cost(identity);if(zero<best){p=identity;best=zero;}
 function tryP(q){if(Math.abs(q[0])>lim||Math.abs(q[1])>lim||Math.abs(q[2]-1)>.14||Math.abs(q[5]-1)>.14||Math.abs(q[3])>.13||Math.abs(q[4])>.13)return;const s=cost(q);if(s<best-1e-5){p=q;best=s;}}
 if(best>.20){
  // Search a neighborhood around the last reliable pose, and the original.
  for(const origin of [p,identity])for(let dy=-6;dy<=6;dy+=2)for(let dx=-6;dx<=6;dx+=2){const q=origin.slice();q[0]+=dx*unit;q[1]+=dy*unit;tryP(q);}
 }
 for(const step of [2,.9,.4,.18]){
  for(let iter=0;iter<3;iter++){
   const old=best;
   for(let j=0;j<6;j++){const v=p.slice(),delta=j<2?step*unit:step*.009;for(const dir of [-1,1]){const q=v.slice();q[j]+=dir*delta;tryP(q);}}
   if(old-best<.0002)break;
  }
 }
 return carryProjective(previous,{dx:p[0],dy:p[1],a:p[2],b:p[3],c:p[4],d:p[5],quality:1-best,loss:best},w,h);
}
function posePoint(p,pose,w,h,inverse=false){
 if(pose?.projective){const q=transform(inverse?(pose.projectiveInverse||invertProjective(pose.projective)):pose.projective,p);if(q&&q.every(Number.isFinite))return q;}
 const x=p[0]*w-w/2,y=p[1]*h-h/2,t=pose||{},a=t.a??1,b=t.b??0,c=t.c??0,d=t.d??1,dx=t.dx||0,dy=t.dy||0;
 if(inverse){const u=x-dx,v=y-dy,det=a*d-b*c;return [(w/2+(d*u-b*v)/det)/w,(h/2+(-c*u+a*v)/det)/h];}
 return [(w/2+dx+a*x+b*y)/w,(h/2+dy+c*x+d*y)/h];
}
function alignPose(frame,pose){
 const {width:w,height:h,data}=frame,{dx,dy,a=1,b=0,c=0,d=1}=pose;
 if(!pose.projective&&Math.abs(dx)+Math.abs(dy)+w*(Math.abs(a-1)+Math.abs(b))+h*(Math.abs(c)+Math.abs(d-1))<.2)return frame;
 const out=new Uint8ClampedArray(data.length),cx=w/2,cy=h/2;
 const m=pose.projective;
 for(let y=0;y<h;y++){let xx=cx+dx-a*cx+b*(y-cy),yy=cy+dy-c*cx+d*(y-cy);
  let mx=m?m[1]*y/h+m[2]:0,my=m?m[4]*y/h+m[5]:0,md=m?m[7]*y/h+1:1;
  for(let x=0;x<w;x++,xx+=a,yy+=c){const k=(y*w+x)*4;
   const px=m?mx/md*w:xx,py=m?my/md*h:yy;if(m){mx+=m[0]/w;my+=m[3]/w;md+=m[6]/w;}
   if(px<0||py<0||px>=w-1||py>=h-1||!Number.isFinite(px+py)){continue;}
   const ix=px|0,iy=py|0,u=px-ix,v=py-iy,j=(iy*w+ix)*4;
   for(let chan=0;chan<3;chan++)out[k+chan]=(data[j+chan]*(1-u)+data[j+4+chan]*u)*(1-v)+(data[j+w*4+chan]*(1-u)+data[j+w*4+4+chan]*u)*v;
   out[k+3]=255;
  }
 }return {width:w,height:h,data:out};
}
// Occupied pixels relative to the empty board identify additions, not removals
// or slight movements of darts that have already been counted.
function additionMask(change,current,previous,w,h,radius=2){
 const n=change.length,out=new Uint8Array(n);let added=0,removed=0;
 for(let i=0;i<n;i++)if(change[i]){
  if(!current[i]){if(previous[i])removed++;continue;}
  if(previous[i])continue;
  const x=i%w,y=(i/w)|0;let neighbor=false;
  for(let dy=-radius;dy<=radius&&!neighbor;dy++)for(let dx=-radius;dx<=radius;dx++){
   const xx=x+dx,yy=y+dy;if(xx>=0&&xx<w&&yy>=0&&yy<h&&previous[yy*w+xx]){neighbor=true;break;}
  }
  if(!neighbor){out[i]=1;added++;}
 }
 return {mask:out,added,removed};
}

// Evaluate shape and independent segmentation scales, then verify that the
// component appeared on the empty-board foreground rather than disappeared.
function analyzeImpact(frame,baseline,empty,mask,H,maskCount,direction=null,primary=null){
 const {width:w,height:h}=frame,unit=Math.max(w,h)/430,local=Math.max(2,Math.min(4,Math.round(unit*2)));
 const diff=primary||foregroundDiff(frame,baseline,mask,16,{local});
 const alternateDiff=foregroundDiff(frame,baseline,mask,17,{local:local+1});
 const filter=o=>o.span>=Math.max(12,Math.max(w,h)*.039)&&o.size>=Math.max(20,maskCount*.00020);
 // Allocate a restricted copy only if a foreground pixel lies outside the rim.
 let narrow=diff.mask,narrowAlt=alternateDiff.mask;
 for(let i=0;i<mask.length;i++)if(diff.mask[i]||alternateDiff.mask[i]){
  const p=transform(H,[i%w/w,(i/w|0)/h]);if(p&&Math.hypot(...p)<1.43)continue;
  if(diff.mask[i]){if(narrow===diff.mask)narrow=diff.mask.slice();narrow[i]=0;}
  if(alternateDiff.mask[i]){if(narrowAlt===alternateDiff.mask)narrowAlt=alternateDiff.mask.slice();narrowAlt[i]=0;}
 }
 const cache=new Map();
 const variants=[diff.mask,alternateDiff.mask,narrow,narrowAlt].map((m,index)=>{
  if(!cache.has(m))cache.set(m,impactCandidates(m,w,h,H,maskCount,{direction}).filter(filter).slice(0,20));
  return cache.get(m).map(o=>({...o,variant:index}));
 });
 const candidates=variants.flat();
 const current=baseline===empty&&!primary?diff:foregroundDiff(frame,empty,mask,16,{local}),old=baseline===empty?{mask:new Uint8Array(mask.length),count:0}:foregroundDiff(baseline,empty,mask,16,{local});
 const dist=(a,b)=>Math.hypot((a[0]-b[0])*w,(a[1]-b[1])*h);
 let found=null;const eligible=[];
 for(const o of candidates){
  const radius=Math.hypot(...transform(H,o.point));if(radius>1.16)continue;
  const label=scorePoint(transform(H,o.point)).label;const edgeBody=radius>1.015||label==='Miss'; // body outside double ring may still have its tip inside
  let added=0,removed=0,occupied=0;
  for(const i of o.component.ids){if(current.mask[i])occupied++;if(current.mask[i]&&!old.mask[i])added++;if(old.mask[i]&&!current.mask[i])removed++;}
  if(added<Math.max(22,maskCount*.00025,o.size*.20)||added<removed*1.12||occupied<o.size*.35)continue;
  const matches=variants.map((v,i)=>i===o.variant?null:v.find(q=>dist(o.point,q.point)<Math.max(5,unit*6)&&scorePoint(transform(H,q.point)).label===label)).filter(Boolean);
  const match=matches.sort((a,b)=>dist(o.point,a.point)-dist(o.point,b.point))[0],agreement=match?dist(o.point,match.point):Infinity;
  const agreementScales=matches.some(q=>q.variant%2!==o.variant%2);
  // Favor an actual occupied silhouette of meaningful size, not a few shifted
  // wire pixels that happen to form a similarly shaped connected component.
  const worth=o.rank*(radius>1.015?.72:1)*(matches.length?1+matches.length*.26:.52)*(o.confidence?1.18:.82)*Math.min(1.35,.65+added/o.size)*Math.sqrt(added);
  if(!match&&!o.confidence)continue;
  const measured={...o,agreement,verified:o.confidence&&(!!agreementScales&&matches.some(q=>q.confidence)||!!match&&agreement<Math.max(1.6,unit*1.6)&&added>Math.max(o.size*.35,maskCount*.00065)&&added>removed*3),added,removed,worth,match,edgeBody,otherCount:0};eligible.push(measured);if(!edgeBody&&(!found||worth>found.worth))found=measured;
 }
 const independent=[];
 if(found){
  const support=new Set(found.component.ids);
  for(const candidate of eligible.sort((a,b)=>b.worth-a.worth)){
   if(candidate===found||candidate.edgeBody||!candidate.verified||candidate.added<Math.max(28*unit,found.added*.13)||candidate.worth<found.worth*.16)continue;
   if(!separateImpact(found,candidate,w,h,unit,support)||independent.some(x=>!separateImpact(x,candidate,w,h,unit)))continue;
   independent.push(candidate);if(independent.length>=2)break;
  }
  found.otherCount=independent.length;
  // Do not suppress a second dart by consuming the full frame. Independent
  // candidates are only a signal to preserve differences; each is rescored
  // in the following iteration, not assumed to be another hit.
 }
 return {found,diff,current,old,candidates:variants[0],independent,eligible};
}

function separateImpact(a,b,w,h,unit=Math.max(w,h)/430,support=null){
 const distance=(p,q)=>Math.hypot((p[0]-q[0])*w,(p[1]-q[1])*h);
 if(!a?.component||!b?.component||distance(a.point,b.point)<unit*12)return false;
 const aIds=support||new Set(a.component.ids);let common=0;
 for(const i of b.component.ids)if(aIds.has(i))common++;
 if(common>Math.min(a.component.size,b.component.size)*.12)return false;
 // Avoid treating detached flights/shaft fragments as different darts.
 const ax=(a.alternate[0]-a.point[0])*w,ay=(a.alternate[1]-a.point[1])*h,len=Math.hypot(ax,ay);
 if(len<5)return false;
 const bx=(b.point[0]-a.point[0])*w,by=(b.point[1]-a.point[1])*h;
 const lateral=Math.abs(bx*ay-by*ax)/len,projection=(bx*ax+by*ay)/len;
 if(lateral<unit*6&&projection>-unit*15&&projection<len+unit*15)return false;
 if(distance(a.alternate,b.point)<unit*10||distance(a.point,b.alternate)<unit*10)return false;
 return true;
}
