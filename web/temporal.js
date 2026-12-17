'use strict';
// Keep only a tiny, volatile history of mutually consistent, registered
// frames. No recording or upload: these arrays live in memory during play.
class StableImpactBuffer{
 constructor(max=3){this.max=max;this.items=[];this.reference=null;}
 clear(){this.items=[];this.reference=null;}
 push(ref,item){
  if(this.reference!==ref){this.clear();this.reference=ref;}
  const last=this.items.at(-1),d=item.diff;
  if(last){
   // A stalled camera can expose the same video frame in several animation
   // callbacks. It is not independent temporal evidence.
   if(item.frameId!=null&&item.frameId===last.frameId)return this.items.length;
   const overlap=maskOverlap(last.diff.mask,d.mask),time=item.time-last.time;
   if(time>1300||time<0||overlap.coverage<.62||overlap.iou<.44)this.items=[];
  }
  this.items.push(item);if(this.items.length>this.max)this.items.shift();
  return this.items.length;
 }
 result(){
  const last=this.items.at(-1);if(!last)return null;
  if(this.items.length<3)return {...last,history:this.items.slice(),temporalCount:this.items.length};
  // Majority vote rejects transient shadows/noise yet retains thin metal
  // tips seen repeatedly. A per-channel median denoises the stable scene.
  const a=this.items.at(-3),b=this.items.at(-2),c=last,n=c.diff.mask.length;
  const mask=new Uint8Array(n),data=new Uint8ClampedArray(c.frame.data),vote=(x,y,z)=>x+y+z>=2;let count=0;
  for(let i=0;i<n;i++){
   if(!vote(a.diff.mask[i],b.diff.mask[i],c.diff.mask[i]))continue;
   mask[i]=1;count++;
   const j=i*4;
   if(a.frame.data[j+3]&&b.frame.data[j+3]&&c.frame.data[j+3]){
    for(let k=0;k<3;k++){
     const x=a.frame.data[j+k],y=b.frame.data[j+k],z=c.frame.data[j+k];
     data[j+k]=x+y+z-Math.min(x,y,z)-Math.max(x,y,z);
    }
   }
  }
  // If a fresh throw changes the silhouette, don't average it away.
  const use=count>=last.diff.count*.69&&count<=last.diff.count*1.25;
  return {...last,frame:use?{width:c.frame.width,height:c.frame.height,data}:c.frame,diff:use?{...c.diff,mask,count}:c.diff,history:this.items.slice(),temporalCount:use?3:1};
 }
}
function temporalGeometry(result,buffer,base,empty,mask,H,maskCount,direction,prior){
 if(!result.found)return null;
 const found=estimateSteelTip(result.found,buffer.frame,base,H,prior);
 found.temporalCount=buffer.temporalCount;found.temporalVerified=false;
 if(buffer.temporalCount<3)return found;
 // Compare the majority-mask fit with a fit of the latest *original* frame.
 // This is a separate estimate, not the same hypothesis counted twice.
 const latest=buffer.history.at(-1);
 const individual=analyzeImpact(latest.frame,base,empty,mask,H,maskCount,direction,latest.diff).found;
 if(individual){
  const next=estimateSteelTip(individual,latest.frame,base,H,prior),w=latest.frame.width,h=latest.frame.height,u=Math.max(.8,Math.max(w,h)/430);
  const distance=Math.hypot((next.point[0]-found.point[0])*w,(next.point[1]-found.point[1])*h);
  found.temporalDistance=distance;
  const one=scorePoint(transform(H,found.point)),two=scorePoint(transform(H,next.point));
  found.temporalVerified=one.label===two.label&&distance<u*5;
  if(!found.temporalVerified&&next.verified&&distance<u*13){
   found.temporalAlternative=next.point;found.temporalConflict=one.label!==two.label;
   if(found.temporalConflict)found.options=[...new Map([...found.options,two].map(d=>[d.label,d])).values()];
  }
 }
 return found;
}
function imagePoseDrift(p,q,w,h){
 if(!p||!q)return Infinity;
 return Math.max(...[[.2,.2],[.8,.2],[.2,.8],[.8,.8],[.5,.5]].map(x=>{
  const a=posePoint(x,p,w,h),b=posePoint(x,q,w,h);return Math.hypot((a[0]-b[0])*w,(a[1]-b[1])*h);
 }));
}

// A small dart can occupy far less than 0.6% of the image. Require a real
// reduction from the occupied reference as well as an absolute noise limit.
function clearSceneLimit(maskCount,lastPresent){
 const absolute=Math.max(75,maskCount*.006);
 return lastPresent>0?Math.min(absolute,Math.max(8,lastPresent*.25)):absolute;
}
