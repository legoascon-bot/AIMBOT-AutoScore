'use strict';
const LEARNING_KEY='aimbot-learning-v11';
function loadLearning(){
 try{const x=JSON.parse(localStorage.getItem(LEARNING_KEY)||'null');if(x&&typeof x==='object'&&Array.isArray(x.profiles))return x;}catch{}
 return {profiles:[]};
}
function calibrationProfile(points,frame,facing,zoom,device=''){
 // Coarse physical viewpoint (aspect ratio, perspective skew, rotation);
 // only numeric geometry and a local device identifier. No images.
 if(!points||points.length!==4||!frame)return 'default';
 const d=(a,b)=>Math.hypot((a[0]-b[0])*frame.width,(a[1]-b[1])*frame.height);
 const vertical=d(points[0],points[2]),horizontal=d(points[1],points[3]),shape=Math.max(.1,horizontal/Math.max(1,vertical));
 const skew=(d(points[0],points[1])-d(points[2],points[3]))/Math.max(1,vertical);
 let hash=0;for(const c of String(device))hash=(Math.imul(hash,31)+c.charCodeAt(0))|0;
 return [facing,hash.toString(36),Math.round(shape*5),Math.round(skew*5),Math.round(zoom*2)].join(':');
}
function correctionFeatures(found,p,w,h){
 if(!found?.bodyPoint||!found.alternate||!p)return null;
 const v=[(found.bodyPoint[0]-found.alternate[0])*w,(found.bodyPoint[1]-found.alternate[1])*h],dx=(p[0]-found.bodyPoint[0])*w,dy=(p[1]-found.bodyPoint[1])*h,len=Math.hypot(...v);
 if(len<12)return null;
 return {ratio:(dx*v[0]+dy*v[1])/(len*len),lateral:(-dx*v[1]+dy*v[0])/(len*len)};
}
function getLearningProfile(store,key){return store.profiles.find(p=>p.key===key)||null;}
function learnedTipPrior(store,key,fallback={ratio:.135,spread:.055,count:0}){
 const profile=getLearningProfile(store,key),samples=(profile?.samples||[]).filter(s=>Number.isFinite(s.ratio)&&s.ratio>=-.025&&s.ratio<=.25);
 if(!samples.length)return {...fallback,lateral:0,precise:0,count:0};
 const exact=samples.filter(s=>s.exact),source=exact.length>=2?exact:samples;
 const center=medianNumber(source.map(s=>s.ratio)),mad=medianNumber(source.map(s=>Math.abs(s.ratio-center)));
 // A zone correction is weak evidence, an explicitly placed point is strong.
 // Robust median suppresses one accidental tap; weak samples never establish
 // a perpendicular correction.
 const weight=Math.min(.94,source.length/(source.length+2)),ratio=fallback.ratio*(1-weight)+center*weight;
 const lateral=exact.length>=3?Math.max(-.035,Math.min(.035,medianNumber(exact.map(s=>s.lateral||0)))):0;
 const spread=Math.max(.022,Math.min(.075,Math.max(mad*1.8,.025)+(exact.length>=3?.004:.025)));
 return {...fallback,ratio,spread,count:samples.length,precise:exact.length,lateral};
}
function storeCorrection(store,key,found,H,score,frame,p=null){
 if(!found?.bodyPoint||!found.alternate||!frame)return false;
 const {width:w,height:h}=frame;
 let features=p?correctionFeatures(found,p,w,h):null;
 if(!features){
  // A score label does not identify a point. Only retain an axial interval
  // when that scoring sector is actually compatible with the observed shaft.
  const possible=[];for(let i=-5;i<=50;i++){const t=i*.005,xy=tipAlong({...found,tipLateral:0},t);if(scorePoint(transform(H,xy)).label===score.label)possible.push(t);}
  if(!possible.length||possible[0]<-.025||possible.at(-1)>.25)return false;
  features={ratio:medianNumber(possible),lateral:0};
 }
 if(!Number.isFinite(features.ratio+features.lateral)||features.ratio<-.025||features.ratio>.25||Math.abs(features.lateral)>.075)return false;
 let profile=getLearningProfile(store,key);if(!profile){profile={key,samples:[],updated:0};store.profiles.push(profile);}
 profile.samples.push({...features,exact:!!p});profile.samples=profile.samples.slice(-30);profile.updated=Date.now();store.profiles.sort((a,b)=>b.updated-a.updated);store.profiles=store.profiles.slice(0,12);
 try{localStorage.setItem(LEARNING_KEY,JSON.stringify(store));}catch{}
 return true;
}
