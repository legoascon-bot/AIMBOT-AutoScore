'use strict';
// Each scoring segment is bounded by two radial wires and circular wires.
// Four radii times twenty sector boundaries gives eighty actual junctions.
// Fit their locally observed image locations to one physical projective plane.
const WIRE_RADII=[99/170,107/170,162/170,1];
function boardPolar(r,t){return [r*Math.sin(t),-r*Math.cos(t)];}
function sampleRGB(frame,x,y){
 const {width:w,height:h,data}=frame;if(x<0||y<0||x>=w-1||y>=h-1)return null;
 const ix=x|0,iy=y|0,u=x-ix,v=y-iy,i=(iy*w+ix)*4;
 return [0,1,2].map(c=>(data[i+c]*(1-u)+data[i+4+c]*u)*(1-v)+(data[i+w*4+c]*(1-u)+data[i+w*4+4+c]*u)*v);
}
function rgbDistance(a,b){return Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);}
function medianNumber(array){if(!array.length)return NaN;const a=array.slice().sort((x,y)=>x-y);return (a[(a.length-1)>>1]+a[a.length>>1])/2;}
function robustWireTransition(sample,span,range){
 // The two color fields on either side identify the wire even on targets
 // with dark metal. Find the center of the color transition, not its edge.
 const a=sample(-span),b=sample(span);if(!a||!b)return null;
 const contrast=rgbDistance(a,b);if(contrast<42)return null;
 const v=b.map((x,i)=>x-a[i]),den=contrast*contrast;
 const values=[];for(let i=0;i<=24;i++){const t=span*(i/12-1),c=sample(t);if(!c)return null;values.push({t,s:c.reduce((n,x,k)=>n+(x-a[k])*v[k],0)/den});}
 const hits=[];
 for(let i=0;i<24;i++){
  const p=values[i],q=values[i+1];if(p.s<=.5&&q.s>=.5&&q.s-p.s>.045){
   const t=p.t+(.5-p.s)*(q.t-p.t)/(q.s-p.s);
   if(Math.abs(t)<=range)hits.push({t,weight:Math.min(1,contrast/120)*(q.s-p.s)});
  }
 }
 if(!hits.length)return null;hits.sort((a,b)=>b.weight-a.weight);
 return hits[0];
}
function collectWireJunctions(frame,inv){
 const {width:w,height:h}=frame,point=(r,t)=>{const p=transform(inv,boardPolar(r,t));return p&&[p[0]*w,p[1]*h];},
 sample=(r,t)=>{const p=point(r,t);return p&&sampleRGB(frame,...p);},out=[];
 for(let sector=0;sector<20;sector++){
  const t=(sector+.5)*Math.PI/10;
  for(const r of WIRE_RADII){
   const radial=[],angular=[];
   for(const at of [-.068,-.040,.040,.068]){
    const f=robustWireTransition(dr=>sample(r+dr,t+at),.025,.018);if(f)radial.push(f.t);
   }
   for(const dr of [-.022,-.012,.012,.022]){
    const f=robustWireTransition(dt=>sample(r+dr,t+dt),.055,.035);if(f)angular.push(f.t);
   }
   if(radial.length<2||angular.length<2)continue;
   const dr=medianNumber(radial),dt=medianNumber(angular),spreadR=medianNumber(radial.map(x=>Math.abs(x-dr))),spreadT=medianNumber(angular.map(x=>Math.abs(x-dt)));
   if(spreadR>.007||spreadT>.014)continue;
   const xy=point(r+dr,t+dt);if(!xy)continue;
   out.push({board:boardPolar(r,t),image:[xy[0]/w,xy[1]/h],weight:1/(1+100*spreadR+45*spreadT),r,t});
  }
 }
 return out;
}
function fitWireHomography(matches){
 const mat=Array.from({length:8},()=>Array(8).fill(0)),right=Array(8).fill(0);
 function add(row,rhs,weight){for(let j=0;j<8;j++){right[j]+=row[j]*rhs*weight;for(let k=0;k<8;k++)mat[j][k]+=row[j]*row[k]*weight;}}
 for(const {board:[x,y],image:[u,v],weight=1} of matches){add([x,y,1,0,0,0,-u*x,-u*y],u,weight);add([0,0,0,x,y,1,-v*x,-v*y],v,weight);}
 return solve(mat,right);
}
function refineWireCalibration(frame,cardinals){
 const {width:w,height:h}=frame;let inv=homography(CARDINALS,cardinals);
 if(!inv)return {points:cardinals,count:0,confidence:0,error:null};
 const dist=(a,b)=>Math.hypot((a[0]-b[0])*w,(a[1]-b[1])*h);
 const original=inv,scale=Math.max(w,h)/430;let good=[],error=null;
 for(let pass=0;pass<2;pass++){
  let observed=collectWireJunctions(frame,inv);
  if(observed.length<24)break;
  // Ensure landmarks are distributed on all sides and over both ring sets.
  if(Array.from({length:4},(_,q)=>observed.filter(o=>Math.floor((o.t%(2*Math.PI))/(Math.PI/2))===q).length).some(n=>n<3))break;
  let fit=fitWireHomography(observed);if(!fit)break;
  for(let i=0;i<3;i++){
   const residual=observed.map(o=>dist(transform(fit,o.board),o.image)),med=medianNumber(residual);
   const max=Math.max(scale*.9,2.7*med);
   observed=observed.filter((o,i)=>residual[i]<=max);
   if(observed.length<24){fit=null;break;}fit=fitWireHomography(observed);if(!fit)break;
  }
  if(!fit)break;
  const corners=CARDINALS.map(p=>transform(fit,p));
  if(!validCalibration(corners)||corners.some((p,i)=>dist(p,cardinals[i])>scale*6))break;
  const before=medianNumber(observed.map(o=>dist(transform(inv,o.board),o.image))),after=medianNumber(observed.map(o=>dist(transform(fit,o.board),o.image)));
  if(after>before+.05||after>scale*2.1)break;
  inv=fit;good=observed;error=after;
 }
 return {points:CARDINALS.map(p=>transform(inv,p)),count:good.length,confidence:good.length/80,error,landmarks:good.map(o=>({board:o.board,image:o.image}))};
}
// Compare thin wire profiles before/after a throw. A cut is evidence for an
// occluding dart, not itself the impact: only use it along the physical axis.
function wireOcclusion(frame,reference,H,point,direction,maxLength){
 const w=frame.width,h=frame.height,unit=Math.max(.85,Math.max(w,h)/430);
 const distances=p=>{const q=transform(H,p);if(!q)return null;const r=Math.hypot(...q),t=Math.atan2(q[0],-q[1]);return [Math.sin((t-Math.PI/20)*10)*r/10,...WIRE_RADII.map(a=>r-a),r-15.9/170,r-6.35/170];};
 let prior=null,cuts=[];
 for(let d=0;d<=maxLength;d+=unit*.60){
  const p=[point[0]+direction[0]*d/w,point[1]+direction[1]*d/h],values=distances(p);if(!values)continue;
  if(prior)for(let k=0;k<values.length;k++)if(values[k]*prior[k]<=0){
   const gx=distances([p[0]+1/w,p[1]])[k]-values[k],gy=distances([p[0],p[1]+1/h])[k]-values[k],len=Math.hypot(gx,gy);if(len<1e-6)continue;
   const nx=gx/len,ny=gy/len,x=p[0]*w,y=p[1]*h;
   const sample=(f,normal,tangent)=>sampleRGB(f,x+nx*normal-ny*tangent,y+ny*normal+nx*tangent);
   const get=(f,t)=>{const a=sample(f,-1.7*unit,t),b=sample(f,1.7*unit,t),c=sample(f,0,t);return a&&b&&c?{contrast:rgbDistance(a,b),center:c}:null;};
   const a=get(reference,0),b=get(frame,0),before=get(reference,-4*unit),after=get(reference,4*unit),left=get(frame,-4*unit),right=get(frame,4*unit);
   if(a&&b&&before&&after&&left&&right&&a.contrast>32&&rgbDistance(a.center,b.center)>25&&b.contrast<a.contrast*.76&&Math.min(left.contrast,right.contrast)>Math.min(before.contrast,after.contrast)*.55)cuts.push({d,point:p,kind:k});
  }
  prior=values;
 }return cuts;
}
function wireTrackingLandmarks(frame,inv){
 const {width:w,height:h,data}=frame,g=(x,y)=>{const k=(y*w+x)*4;return data[k]*.299+data[k+1]*.587+data[k+2]*.114;},out=[];
 const radius=Math.max(2,Math.round(Math.max(w,h)/220));
 for(const r of WIRE_RADII)for(let k=0;k<20;k++){
  const p=transform(inv,boardPolar(r,(k+.5)*Math.PI/10));if(!p)continue;
  const x0=Math.round(p[0]*w),y0=Math.round(p[1]*h);let best=null;
  for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
   const x=x0+dx,y=y0+dy;if(x<8||y<8||x>=w-8||y>=h-8)continue;
   const gx=(g(x+1,y)-g(x-1,y))/2,gy=(g(x,y+1)-g(x,y-1))/2,m=Math.hypot(gx,gy);
   if(m>22&&(!best||m>best.m))best={x,y,gx,gy,m};
  }
  if(best)out.push(best);
 }return out;
}
// Use the full circular colours and straight sector borders, not exclusively
// the 80 crossings. A crossing can be ambiguous (four different colours);
// isolated edge profiles yield a more reliable measurement of the actual wire.
function denseWireMeasurements(frame,inv){
 const {width:w,height:h}=frame;
 const sample=(r,t)=>{const p=transform(inv,boardPolar(r,t));return p&&sampleRGB(frame,p[0]*w,p[1]*h);};
 const out=[];function add(r,t,dr,dt,weight,kind){const image=transform(inv,boardPolar(r+dr,t+dt));if(image)out.push({board:boardPolar(r,t),image,weight,kind,t,r});}
 // Sample away from spokes, for 100 samples on each ring edge.
 for(let k=0;k<20;k++)for(const offset of [-.106,-.054,0,.054,.106]){
  const t=k*Math.PI/10+offset;
  for(const r of WIRE_RADII){
   const f=robustWireTransition(dr=>sample(r+dr,t),.021,.016);if(f)add(r,t,f.t,0,Math.min(1.6,.65+f.weight*3),'ring');
  }
 }
 // Sample all sectors along the large and small singles, as well as both rings.
 for(let k=0;k<20;k++){
  const t=(k+.5)*Math.PI/10;
  for(const r of [.22,.32,.43,.53,.606,.69,.79,.89,.976]){
   const f=robustWireTransition(dt=>sample(r,t+dt),.058,.040);if(f)add(r,t,0,f.t,Math.min(1.5,.65+f.weight*2),'spoke');
  }
 }
 // Both bull boundaries constrain the centre independently of outer colour.
 for(let k=0;k<32;k++){
  const t=k*Math.PI/16+.01;
  for(const r of [6.35/170,15.9/170]){const f=robustWireTransition(dr=>sample(r+dr,t),.017,.012);if(f)add(r,t,f.t,0,1.1,'bull');}
 }
 return out;
}
function denseWireFit(frame,cardinals){
 const {width:w,height:h}=frame,initial=homography(CARDINALS,cardinals);let inv=initial;
 if(!inv)return null;
 const distance=(a,b)=>Math.hypot((a[0]-b[0])*w,(a[1]-b[1])*h),unit=Math.max(.65,Math.max(w,h)/430);
 let result=null;
 for(let pass=0;pass<3;pass++){
  let obs=denseWireMeasurements(frame,inv);
  if(obs.length<220||obs.filter(o=>o.kind==='ring').length<160||obs.filter(o=>o.kind==='spoke').length<65)break;
  const distribution=Array.from({length:4},(_,q)=>obs.filter(o=>o.kind==='ring'&&Math.floor(((o.t+Math.PI*2)%(Math.PI*2))/(Math.PI/2))===q).length);
  if(distribution.some(n=>n<25))break;
  // Robust iteratively reweighted fit, ignoring occlusion and outlying edges.
  const measured=obs.slice();let fit=fitWireHomography(obs);if(!fit)break;
  for(let i=0;i<4;i++){
   const errors=measured.map(o=>distance(transform(fit,o.board),o.image)),med=medianNumber(errors),cut=Math.max(unit*.6,med*2.7);
   obs=measured.map((o,j)=>({...o,weight:o.weight*(errors[j]<=cut?1:Math.pow(cut/errors[j],2))}));
   fit=fitWireHomography(obs);if(!fit)break;
  }
  if(!fit)break;
  const corners=CARDINALS.map(p=>transform(fit,p));if(!validCalibration(corners)||corners.some((p,i)=>distance(p,cardinals[i])>unit*10))break;
  const before=medianNumber(measured.map(o=>distance(transform(inv,o.board),o.image))),after=medianNumber(measured.map(o=>distance(transform(fit,o.board),o.image)));
  if(after>before+.04)break;
  inv=fit;result={points:corners,count:measured.length,error:after,ringError:medianNumber(measured.filter(o=>o.kind==='ring').map(o=>distance(transform(fit,o.board),o.image)))};
 }
 return result;
}
// A real sisal board and phone lens are not mathematically perfect circles.
// Save small measured corrections at each ring and each radial wire. These
// offsets are learned from the empty board, never from a dart's colour.
function localWireMap(frame,inv){
 const R=[0,6.35/170,15.9/170,...WIRE_RADII,1.3],A=[0,.22,.32,.43,.53,.606,.69,.79,.89,.976,1.3],n=20;
 const sample=(r,t)=>{const p=transform(inv,boardPolar(r,t));return p&&sampleRGB(frame,p[0]*frame.width,p[1]*frame.height);};
 function robust(values,limit){if(values.length<2)return null;const m=medianNumber(values),dev=medianNumber(values.map(v=>Math.abs(v-m)));return dev<=limit*.45&&Math.abs(m)<limit?m:null;}
 const radial=R.map((r,j)=>Array.from({length:n},(_,k)=>{
  if(j===0||j===R.length-1)return 0;const t=k*Math.PI/10,limit=j<3?.010:.015,span=j<3?.017:.022;
  const vals=[-.095,-.047,0,.047,.095].map(a=>robustWireTransition(dr=>sample(r+dr,t+a),span,limit)).filter(Boolean).map(f=>f.t);
  return robust(vals,limit);
 }));
 const angular=A.map((r,j)=>Array.from({length:n},(_,k)=>{
  if(j===0||j===A.length-1)return 0;const t=(k+.5)*Math.PI/10;
  const vals=[-.022,-.011,0,.011,.022].map(d=>robustWireTransition(dt=>sample(r+d,t+dt),.055,.035)).filter(Boolean).map(f=>f.t);
  return robust(vals,.033);
 }));
 // At a missing (occluded/low contrast) ray, interpolate from its adjacent
 // neighbors rather than inventing a landmark. Shrink isolated noisy offsets.
 function smooth(rows,cap){return rows.map(row=>row.map((v,k)=>{
  const a=row[(k+n-1)%n],b=row[(k+1)%n],valid=[a,v,b].filter(Number.isFinite);
  if(!valid.length)return 0;const m=medianNumber(valid),x=v===null?m:v*.74+m*.26;return Math.max(-cap,Math.min(cap,x));
 }));}
 const ringCount=radial.slice(3,7).flat().filter(Number.isFinite).length,spokeCount=angular.slice(1,-1).flat().filter(Number.isFinite).length;
 if(ringCount<45||spokeCount<70)return null;
 return {radii:R,angles:A,radial:smooth(radial,.013),angular:smooth(angular,.028),ringCount,spokeCount};
}
function wireMapOffset(rows,radii,r,t,phase){
 let k=(t/(Math.PI/10)-phase)%20;if(k<0)k+=20;const i=Math.floor(k)%20,j=(i+1)%20,f=k-Math.floor(k);
 let hi=1;while(hi<radii.length-1&&r>radii[hi])hi++;const lo=hi-1,g=Math.max(0,Math.min(1,(r-radii[lo])/(radii[hi]-radii[lo])));
 const a=rows[lo][i]*(1-f)+rows[lo][j]*f,b=rows[hi][i]*(1-f)+rows[hi][j]*f;return a*(1-g)+b*g;
}
function warpBoardPoint(p,warp,reverse=false){
 if(!warp)return p;const r=Math.hypot(...p);if(r<1e-8||r>1.3)return p;const t=Math.atan2(p[0],-p[1]);
 if(!reverse)return boardPolar(Math.max(0,r+wireMapOffset(warp.radial,warp.radii,r,t,0)),t+wireMapOffset(warp.angular,warp.angles,r,t,.5));
 let rr=r,tt=t;for(let i=0;i<3;i++){rr=Math.max(0,r-wireMapOffset(warp.radial,warp.radii,rr,tt,0));tt=t-wireMapOffset(warp.angular,warp.angles,rr,tt,.5);}
 return boardPolar(rr,tt);
}
// Real-time wire registration: compare measured edges in the new frame to
// the same measured edges on the empty reference (not an idealized circle).
// This complements gradient tracking, especially when a slight tilt/scale
// change moves the scoring bands independently across the image.
function wirePoseReference(frame,inv){return denseWireMeasurements(frame,inv.slice());}
function correctWirePoseAffine(frame,reference,inv,pose){
 if(!reference||reference.length<220||!inv||pose.quality<.55)return pose;
 const {width:w,height:h}=frame,base=inv.slice(),current=homography(CARDINALS,CARDINALS.map(q=>posePoint(transform(base,q),pose,w,h)));
 if(!current)return pose;
 const key=o=>o.kind+':'+o.r+':'+o.t,map=new Map(reference.map(o=>[key(o),o]));
 let pairs=denseWireMeasurements(frame,current).map(o=>{const ref=map.get(key(o));return ref&&{p:posePoint(ref.image,pose,w,h),q:o.image,kind:o.kind};}).filter(Boolean);
 if(pairs.length<180||pairs.filter(p=>p.kind==='ring').length<100)return pose;
 const unit=Math.max(.85,Math.max(w,h)/430),err=(p,q)=>Math.hypot((p[0]-q[0])*w,(p[1]-q[1])*h);
 // Fit a small affine correction to the candidate registration. Restrict
 // displacement to the range in which the same wire identity is unambiguous.
 pairs=pairs.filter(o=>err(o.p,o.q)<unit*4.5);if(pairs.length<150)return pose;
 function affine(items){const mat=Array.from({length:3},()=>Array(3).fill(0)),x=Array(3).fill(0),y=Array(3).fill(0);
  for(const {p,q} of items){const row=[p[0]-.5,p[1]-.5,1];for(let j=0;j<3;j++){x[j]+=row[j]*(q[0]-p[0]);y[j]+=row[j]*(q[1]-p[1]);for(let k=0;k<3;k++)mat[j][k]+=row[j]*row[k];}}
  const a=solve(mat,x),b=solve(mat,y);return a&&b?[a,b]:null;
 }
 const delta=(p,ab)=>[p[0]+ab[0][0]*(p[0]-.5)+ab[0][1]*(p[1]-.5)+ab[0][2],p[1]+ab[1][0]*(p[0]-.5)+ab[1][1]*(p[1]-.5)+ab[1][2]];
 let ab=affine(pairs);if(!ab)return pose;
 for(let k=0;k<3;k++){const es=pairs.map(o=>err(delta(o.p,ab),o.q)),lim=Math.max(unit*.8,medianNumber(es)*2.5),keep=pairs.filter((o,i)=>es[i]<lim);if(keep.length<130)break;const a=affine(keep);if(!a)break;ab=a;}
 const before=medianNumber(pairs.map(o=>err(o.p,o.q))),after=medianNumber(pairs.map(o=>err(delta(o.p,ab),o.q)));
 if(after>before*.94||after>unit*1.5||CARDINALS.some(q=>{const p=transform(current,q);return err(delta(p,ab),p)>unit*3.2;}))return pose;
 const [a,b]=ab,A=1+a[0],B=a[1]*w/h,C=b[0]*h/w,D=1+b[1],tx=a[2]*w,ty=b[2]*h;
 return {...pose,dx:A*pose.dx+B*pose.dy+tx,dy:C*pose.dx+D*pose.dy+ty,a:A*pose.a+B*pose.c,b:A*pose.b+B*pose.d,c:C*pose.a+D*pose.c,d:C*pose.b+D*pose.d,wireResidual:after};
}

// Re-estimate camera perspective against the original empty-board landmarks.
// Fit on one set of wire samples, compare the error on a disjoint holdout set,
// and never allow a large unsupported change in the scoring boundary.
function correctWirePose(frame,reference,inv,pose){
 if(!reference||reference.length<220||!inv||pose.quality<.55)return pose;
 const {width:w,height:h}=frame,unit=Math.max(.85,Math.max(w,h)/430);
 const d=(p,q)=>p&&q?Math.hypot((p[0]-q[0])*w,(p[1]-q[1])*h):Infinity;
 const plain={...pose};delete plain.projective;delete plain.projectiveInverse;
 const affine=correctWirePoseAffine(frame,reference,inv,plain);
 // Retain already validated projective correction relative to the affine
 // tracker, but use a fresh estimate whenever distributed wires support it.
 const previous=pose.projective?carryProjective(pose,affine,w,h):affine;
 const base=inv.slice();
 const current=homography(CARDINALS,CARDINALS.map(q=>posePoint(transform(base,q),previous,w,h)));
 if(!current)return previous;
 const key=o=>o.kind+':'+o.r+':'+o.t,refMap=new Map(reference.map(o=>[key(o),o]));
 let pairs=denseWireMeasurements(frame,current).map(o=>{
  const r=refMap.get(key(o));
  return r&&{board:r.image,image:o.image,kind:o.kind,t:o.t,weight:Math.min(r.weight,o.weight)};
 }).filter(o=>o&&d(posePoint(o.board,previous,w,h),o.image)<unit*4.5);
 if(pairs.length<175||pairs.filter(p=>p.kind==='ring').length<100)return previous;
 if(Array.from({length:4},(_,q)=>pairs.filter(o=>o.kind==='ring'&&Math.floor(((o.t+Math.PI*2)%(Math.PI*2))/(Math.PI/2))===q).length).some(n=>n<12))return previous;
 let train=pairs.filter((_,i)=>i%5!==0),test=pairs.filter((_,i)=>i%5===0);
 let fit=fitWireHomography(train);if(!fit)return previous;
 for(let pass=0;pass<4;pass++){
  const errors=train.map(o=>d(transform(fit,o.board),o.image)),lim=Math.max(unit*.65,medianNumber(errors)*2.5);
  const next=fitWireHomography(train.map((o,i)=>({...o,weight:o.weight*Math.min(1,(lim/Math.max(.001,errors[i]))**2)})));if(!next)break;fit=next;
 }
 const affineError=medianNumber(test.map(o=>d(posePoint(o.board,affine,w,h),o.image)));
 const previousError=medianNumber(test.map(o=>d(posePoint(o.board,previous,w,h),o.image)));
 const newError=medianNumber(test.map(o=>d(transform(fit,o.board),o.image)));
 const priorError=Math.min(previousError,affineError);
 const ringPoints=Array.from({length:20},(_,i)=>transform(base,boardPolar(1,i*Math.PI/10)));
 const inverse=invertProjective(fit),bounded=ringPoints.every(p=>d(transform(fit,p),posePoint(p,previous,w,h))<=unit*4.0);
 if(!inverse||!bounded||newError>unit*1.35||newError>priorError*.90-.025*unit){
  // If the affine fit is demonstrably better, drop the stale correction.
  return previousError>affineError*1.1+.05*unit?affine:previous;
 }
 return {...affine,projective:fit,projectiveInverse:inverse,wireResidual:newError,projectiveInliers:pairs.length};
}
