'use strict';
// V12: a small weakly supervised ranking model fitted to real, confirmed
// scoring zones. No image, individual score or point-coordinate is embedded.
// The 15 features have no sector-number input. Used only on similar views and
// as supporting evidence; it never grants automatic certainty by itself.
const REAL_RANK_WEIGHTS=[2.22075333,.23981964,.32895908,.24724212,.50495004,.50516709,-.39983019,.15029081,.38048039,.20865396,-3.03965447,-.04069727,-.20612524,-1.02606120,-.38181589];
function learnedView(points,frame){
 if(!points||points.length!==4||!frame)return false;
 const d=(a,b)=>Math.hypot((points[a][0]-points[b][0])*frame.width,(points[a][1]-points[b][1])*frame.height);
 const v=d(0,2),h=d(1,3),shape=h/Math.max(1,v),skew=(d(0,1)-d(2,3))/Math.max(1,v),side=(d(1,2)-d(3,0))/Math.max(1,v);
 return shape>=.66&&shape<=.91&&skew>=-.19&&skew<=.04&&side>=-.22&&side<=.025;
}
function realTipFallback(points,frame){
 return learnedView(points,frame)?{ratio:.044,spread:.075,count:0,realView:true}:{ratio:.135,spread:.055,count:0,realView:false};
}
function rankImpactCandidates(result,frame,reference,H,prior,weights=REAL_RANK_WEIGHTS){
 if(!prior?.realView||!result?.eligible?.length)return null;
 const w=frame.width,h=frame.height,unit=Math.max(.8,Math.max(w,h)/430),list=result.eligible.slice().sort((a,b)=>b.worth-a.worth).slice(0,20);
 if(!list[0]?.worth)return null;
 const pool=[],seen=[];
 for(const a of list){
  const ff=estimateSteelTip(a,frame,reference,H,prior);
  if(!ff?.bodyPoint)continue;
  const ratios=[...new Set([ff.tipRatio,.044,.08,.135,Math.max(-.025,ff.tipRatio-.04),Math.min(.245,ff.tipRatio+.04),...(!ff.tipVisible?[-.025,0,.18,.23]:[])])];
  for(const ratio of ratios){
   const point=tipAlong(ff,ratio),score=scorePoint(transform(H,point));if(score.label==='Miss')continue;
   if(seen.some(q=>q.label===score.label&&Math.hypot((q.point[0]-point[0])*w,(q.point[1]-point[1])*h)<Math.max(1,unit*.955)))continue;
   seen.push({point,label:score.label});
   const v=[Math.log(Math.max(.001,a.worth/list[0].worth)),Math.log1p(a.span/unit)/4,Math.log1p(a.anisotropy)/5,Math.min(3,a.taper)/3,a.confidence?1:0,a.verified?1:0,Math.min(10,a.agreement/unit)/10,a.added/a.size,ff.tipVisible?1:0,Math.min(1,ff.tipEvidence/20),Math.abs(ratio-ff.tipRatio),ratio,Math.min(1,(ff.shaftResidual||2)/4),Math.abs(ratio-.044),Math.hypot(...(transform(H,ff.bodyPoint)||[Infinity,Infinity]))>1.015?1:0];
   const rank=v.reduce((s,x,i)=>s+x*weights[i],0);
   if(Number.isFinite(rank))pool.push({point,score,ratio,rank,found:ff,features:v});
  }
 }
 if(!pool.length)return null;
 pool.sort((a,b)=>b.rank-a.rank);const top=pool[0],choices=[...new Map(pool.slice().reverse().map(v=>[v.score.label,v])).values()].sort((a,b)=>b.rank-a.rank).slice(0,4);
 return {...top,choices,margin:top.rank-(choices[1]?.rank??top.rank-1)};
}
function mergeLearnedImpact(original,ranked,result,H,frame){
 if(!ranked)return original;
 const top=ranked.score.label,old=original&&scorePoint(transform(H,original.point)).label;
 if(original&&top===old)return original;
 // A learned candidate may replace only a missing or uncertain geometric
 // proposal. Strong independently verified visible tips retain priority.
 if(original?.verified&&original.tipVisible&&!original.temporalConflict)return {...original,learnedAlternative:ranked};
 const f=ranked.found,options=[{point:ranked.point,score:ranked.score}];
 if(original&&old!=='Miss')options.push({point:original.point,score:scorePoint(transform(H,original.point))});
 for(const c of ranked.choices)if(!options.some(x=>x.score.label===c.score.label))options.push({point:c.point,score:c.score});
 const other=original&&separateImpact(f,original,frame.width,frame.height)?1:0;
 return {...f,point:ranked.point,tipRatio:ranked.ratio,verified:false,tipUncertain:true,learnedReview:true,aiReview:true,learnedAlternative:ranked,geometryAlternatives:original?[original.point,original.bodyPoint].filter(Boolean):[],aiChoices:options,options:options.map(x=>x.score),otherCount:Math.max(f.otherCount||0,original?.otherCount||0,other)};
}
