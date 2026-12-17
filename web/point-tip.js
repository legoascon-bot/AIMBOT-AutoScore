'use strict';
// Separate the body/flight silhouette from the small exposed steel point.
// The latter is not always optically resolvable in the black sisal. In that
// situation use a conservative learned length-to-silhouette prior, not an
// invented precise tip; ambiguous scores are always presented for review.
function tipAlong(found,ratio){
 const a=found.bodyPoint,b=found.alternate,w=found.tipFrameWidth||1,h=found.tipFrameHeight||1,t=found.tipLateral||0;
 return [a[0]+(a[0]-b[0])*ratio-(a[1]-b[1])*h/w*t,a[1]+(a[1]-b[1])*ratio+(a[0]-b[0])*w/h*t];
}
// A flight is often asymmetric, and two flights can overlap. Fit a separate
// line through the narrow front half of the new silhouette, rather than
// extrapolating the long axis of the entire flight/body bounding box.
function refineShaftAxis(found,frame){
 const {width:w,height:h}=frame,p=found.point,q=found.alternate,dx=(q[0]-p[0])*w,dy=(q[1]-p[1])*h,len=Math.hypot(dx,dy),unit=Math.max(.8,Math.max(w,h)/430);
 if(!found.component?.ids||len<unit*24)return found;
 const ux=dx/len,uy=dy/len,nx=-uy,ny=ux,bw=Math.max(unit*1.6,len/28),bins=Array.from({length:Math.ceil(len*.48/bw)},()=>[]);
 for(const i of found.component.ids){const x=i%w-p[0]*w,y=(i/w|0)-p[1]*h,t=x*ux+y*uy,n=x*nx+y*ny,j=Math.floor(t/bw);if(j>=0&&j<bins.length&&Math.abs(n)<Math.max(3*unit,len*.11))bins[j].push(n);}
 let pts=bins.map((b,j)=>{if(!b.length)return null;const m=medianNumber(b),spread=medianNumber(b.map(n=>Math.abs(n-m)));return spread<=Math.max(unit*1.9,len*.035)?[(j+.5)*bw,m,Math.min(3,b.length)]:null;}).filter(Boolean);
 if(pts.length<6||pts.at(-1)[0]-pts[0][0]<len*.20||pts[0][0]>len*.12)return found;
 function fit(a){let x=0,y=0,xx=0,xy=0,sw=0;for(const [u,v,w] of a){x+=u*w;y+=v*w;xx+=u*u*w;xy+=u*v*w;sw+=w;}const den=xx-x*x/sw;if(den<1e-6)return null;const m=(xy-x*y/sw)/den;return {m,b:(y-m*x)/sw};}
 let model=fit(pts);if(!model)return found;for(let i=0;i<2;i++){const es=pts.map(([t,l])=>Math.abs(l-model.b-model.m*t)),lim=Math.max(unit*.6,medianNumber(es)*2.8),clean=pts.filter((p,j)=>es[j]<lim);if(clean.length<5)break;const m=fit(clean);if(m)model=m;}
 const residual=medianNumber(pts.map(([t,l])=>Math.abs(l-model.b-model.m*t)));
 if(residual>unit*1.1||Math.abs(model.b)>unit*3.1||Math.abs(model.m)>.14)return found;
 const at=t=>[(p[0]*w+ux*t+nx*(model.b+model.m*t))/w,(p[1]*h+uy*t+ny*(model.b+model.m*t))/h];
 return {...found,point:at(0),alternate:at(len),shaftResidual:residual};
}
function estimateSteelTip(found,frame,reference,H,prior={ratio:.135,spread:.055,count:0}){
 if(!found)return found;
 found=refineShaftAxis(found,frame);
 const w=frame.width,h=frame.height,bodyPoint=found.point,vec=[(bodyPoint[0]-found.alternate[0])*w,(bodyPoint[1]-found.alternate[1])*h],length=Math.hypot(...vec);
 if(length<12)return {...found,bodyPoint,tipRatio:0,tipVisible:false,tipUncertain:true,options:[scorePoint(transform(H,bodyPoint))]};
 const dir=vec.map(v=>v/length),normal=[-dir[1],dir[0]],unit=Math.max(.8,Math.max(w,h)/430);
 const pos=(d,l=0)=>[(bodyPoint[0]*w+dir[0]*d+normal[0]*l),(bodyPoint[1]*h+dir[1]*d+normal[1]*l)];
 function delta(d,l){const p=pos(d,l),a=sampleRGB(frame,...p),b=sampleRGB(reference,...p);return a&&b?rgbDistance(a,b)/Math.sqrt(3):0;}
 // A continuous narrow line of changed pixels outside the thick barrel is
 // direct point evidence. Look on both sides to reject displaced board wires.
 const profile=[];
 for(let d=-length*.115;d<=length*.25;d+=unit*.65){
  const center=Math.max(delta(d,0),delta(d,.65*unit),delta(d,-.65*unit)),side=(delta(d,-2.8*unit)+delta(d,2.8*unit))/2;
  const broad=(delta(d,-1.7*unit)+delta(d,1.7*unit))/2;
  profile.push({d,center,side,broad,signal:center-side});
 }
 let lastBody=-length*.10;
 for(const p of profile)if(p.d<length*.085&&p.center>23&&p.broad>Math.max(14,p.center*.32))lastBody=p.d;
 // A metal point may be one pixel wide. A narrow continuous run needs to
 // start directly at the body, continue several pixels, and end cleanly.
 let thin=[],bestRun=[],gap=0;
 for(const p of profile){
  if(p.d<lastBody-unit*.7||p.d>length*.23)continue;
  if(p.center>11&&p.signal>6&&p.broad<p.center*.6){thin.push(p);gap=0;if(thin.length>bestRun.length)bestRun=thin.slice();}
  else if(++gap>1){if(bestRun.length)break;thin=[];}
 }
 const cut=wireOcclusion(frame,reference,H,bodyPoint,dir,length*.23);
 const visible=bestRun.length>=Math.max(4,Math.round(length*.042/(unit*.65)))&&bestRun[0].d-lastBody<unit*2.7;
 const end=visible?bestRun[bestRun.length-1].d+unit*.25:NaN;
 let ratio=visible?Math.max(-.035,Math.min(.24,end/length)):prior.ratio;
 // Do not infer a score from a random broken wire by itself. A corroborated
 // line crossing can bound the visible point, but is not the landing point.
 if(visible&&cut.length){const near=cut.filter(c=>c.d<=end+unit&&c.d>=end-unit*2);if(near.length)ratio=Math.max(ratio,near[near.length-1].d/length);}
 const d={...found,bodyPoint,tipRatio:ratio,tipVisible:visible,wireCuts:cut.length,tipFrameWidth:w,tipFrameHeight:h,tipLateral:visible?0:(prior.precise>=3?prior.lateral||0:0)};
 d.point=tipAlong(d,ratio);
 // Provide distinct plausible scores along the axis. For a hidden point,
 // an interval based on the prior is essential (a typical point can project
 // as a few pixels or more than a centimeter depending on perspective).
 const uncertainty=visible?Math.max(.009,unit*1.35/length):Math.max(.024,prior.spread);
 const possible=new Map(),sampleAt=(r)=>scorePoint(transform(H,tipAlong(d,r)));
 const selected=sampleAt(ratio);
 possible.set(selected.label,selected);
 for(let i=0;i<=12;i++){
  const t=ratio+uncertainty*(i/6-1),s=sampleAt(Math.max(-.035,Math.min(.24,t)));if(!possible.has(s.label))possible.set(s.label,s);
 }
 d.options=[...possible.values()];
 d.tipUncertain=!visible&&(prior.precise??0)<3||d.options.length>1;
 d.verified=found.verified&&(!d.tipUncertain);
 d.tipEvidence=visible?bestRun.length:0;
 return d;
}
function learnTipPrior(prior,found,H,score,manualPoint=null){
 if(!found?.bodyPoint||!found.alternate)return prior;
 const v=found.bodyPoint.map((x,j)=>x-found.alternate[j]),den=v[0]*v[0]+v[1]*v[1];if(den<1e-8)return prior;
 let ratio;
 if(manualPoint){ratio=((manualPoint[0]-found.bodyPoint[0])*v[0]+(manualPoint[1]-found.bodyPoint[1])*v[1])/den;}
 else{
  // A correction supplies a *zone*, not an exact coordinate. Learn only
  // from the interval of ratios that points into the selected scoring zone.
  const possible=[];for(let i=-6;i<=50;i++){const t=i*.005;if(scorePoint(transform(H,tipAlong(found,t))).label===score.label)possible.push(t);}
  if(!possible.length)return prior;
  ratio=medianNumber(possible);
 }
 if(!Number.isFinite(ratio)||ratio<-.025||ratio>.25)return prior;
 // Exposed point length changes between darts / cameras. Robust shrinkage
 // prevents one erroneous correction from dominating future projections.
 const n=Math.min(8,prior.count||0),next=n?prior.ratio*.7+ratio*.3:ratio;
 const spread=Math.max(.022,Math.min(.075,n?prior.spread*.75+Math.abs(ratio-prior.ratio)*.25:.044));
 return {ratio:next,spread,count:n+1};
}

function pointMatchingScore(found,H,label){
 if(!found?.bodyPoint)return null;let best=null;
 for(let i=-6;i<=50;i++){const t=i*.005,p=tipAlong(found,t);if(scorePoint(transform(H,p)).label===label&&(!best||Math.abs(t-found.tipRatio)<Math.abs(best.t-found.tipRatio)))best={t,p};}
 return best?.p||null;
}
