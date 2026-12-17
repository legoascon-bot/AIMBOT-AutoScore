'use strict';
// Stable RGB difference compensates small exposure/white-balance drift.
function frameDiff(a,b,threshold,mask){
 const out=new Uint8Array(mask.length),hist=[new Int32Array(511),new Int32Array(511),new Int32Array(511)];let samples=0;
 for(let i=0;i<mask.length;i+=43)if(mask[i]){const k=i*4;for(let c=0;c<3;c++)hist[c][a[k+c]-b[k+c]+255]++;samples++;}
 const offsets=hist.map(h=>{let cum=0;for(let i=0;i<511;i++){cum+=h[i];if(cum>samples/2)return i-255;}return 0;});
 let count=0;
 for(let i=0;i<mask.length;i++)if(mask[i]){const k=i*4;
  const r=Math.abs(a[k]-b[k]-offsets[0]),g=Math.abs(a[k+1]-b[k+1]-offsets[1]),bl=Math.abs(a[k+2]-b[k+2]-offsets[2]);
  if((r+g+bl)/3>threshold||Math.max(r,g,bl)>threshold*2.15){out[i]=1;count++;}
 }return {mask:out,count,offsets};
}
function detectComponent(binary,w,h){
 const seen=new Uint8Array(binary.length);let best=[],second=0;
 for(let i=0;i<binary.length;i++){if(!binary[i]||seen[i])continue;
  const stack=[i],pts=[];seen[i]=1;
  for(let head=0;head<stack.length;head++){
    const k=stack[head],x=k%w,y=(k/w)|0;pts.push([x,y]);
    for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
      if(!dx&&!dy)continue;const nx=x+dx,ny=y+dy;if(nx<0||nx>=w||ny<0||ny>=h)continue;const n=ny*w+nx;if(binary[n]&&!seen[n]){seen[n]=1;stack.push(n);}
    }
  }if(pts.length>best.length){second=best.length;best=pts;}else second=Math.max(second,pts.length);
 }
 if(best.length<12)return null;
 const n=best.length;let cx=0,cy=0;for(const p of best){cx+=p[0];cy+=p[1];}cx/=n;cy/=n;
 let xx=0,xy=0,yy=0;for(const [x,y] of best){const a=x-cx,b=y-cy;xx+=a*a;xy+=a*b;yy+=b*b;}
 const angle=.5*Math.atan2(2*xy,xx-yy),dx=Math.cos(angle),dy=Math.sin(angle);
 const axes=best.map(([x,y])=>({t:(x-cx)*dx+(y-cy)*dy,l:-(x-cx)*dy+(y-cy)*dx})).sort((a,b)=>a.t-b.t);
 const low=axes[Math.floor(n*.008)].t,high=axes[Math.floor(n*.992)].t,span=high-low;
 if(span<5)return null;
 const ends=[low,high].map((t,idx)=>{
  const subset=axes.filter(obj=>idx?obj.t>high-span*.24:obj.t<low+span*.24);
  const local=axes.filter(obj=>idx?obj.t>high-Math.max(2,span*.065):obj.t<low+Math.max(2,span*.065));
  let avg=0,mean=0;for(const q of subset)mean+=q.l;mean/=Math.max(1,subset.length);for(const q of subset)avg+=(q.l-mean)**2;
  const tipMean=local.reduce((s,p)=>s+p.l,0)/Math.max(1,local.length);
  return {point:[(cx+t*dx-tipMean*dy)/w,(cy+t*dy+tipMean*dx)/h],width:Math.sqrt(avg/Math.max(1,subset.length)),density:subset.length/Math.max(1,span*.24)};
 });
 const narrow=ends[0].width+ends[0].density*.18,wide=ends[1].width+ends[1].density*.18;
 const learned=typeof tipProbability==='function'?tipProbability(ends[0],ends[1]):null;
 if(learned!==null?learned<.5:wide<narrow)ends.reverse();
 const taper=Math.max(narrow,wide)/Math.max(.7,Math.min(narrow,wide));
 const anisotropy=(xx+yy+Math.hypot(xx-yy,2*xy))/Math.max(1,xx+yy-Math.hypot(xx-yy,2*xy));
 const confidence=taper>=1.8&&anisotropy>3&&second<best.length*.55&&span>12&&(learned===null||Math.max(learned,1-learned)>.85);
 return {point:ends[0].point,alternate:ends[1].point,size:n,span,taper,confidence};
}
// Fixed-camera image registration: a sparse map of strong stable board edges
// estimates small displacement before differencing, reducing wire-edge ghosts.
function makeLandmarks(frame,mask){
 const {width:w,height:h,data}=frame,g=new Float32Array(w*h);
 for(let i=0;i<g.length;i++){const k=i*4;g[i]=data[k]*.299+data[k+1]*.587+data[k+2]*.114;}
 const points=[];
 const cell=Math.max(14,Math.floor(Math.min(w,h)/18));
 for(let sy=8;sy<h-8;sy+=cell)for(let sx=8;sx<w-8;sx+=cell){
  let best=null,mag=25;
  for(let y=sy;y<Math.min(sy+cell,h-8);y+=2)for(let x=sx;x<Math.min(sx+cell,w-8);x+=2){const i=y*w+x;if(!mask[i])continue;
   const gx=(g[i+1]-g[i-1])/2,gy=(g[i+w]-g[i-w])/2,m=Math.hypot(gx,gy);
   if(m>mag){mag=m;best={x,y,gx,gy};}
  }if(best)points.push(best);
 }return points;
}
function estimateShift(frame,landmarks){
 const {width:w,height:h,data}=frame;if(landmarks.length<18)return {dx:0,dy:0,quality:0};
 const gray=(x,y)=>{const i=(y*w+x)*4;return data[i]*.299+data[i+1]*.587+data[i+2]*.114;};
 const sample=(x,y)=>{const ix=Math.floor(x),iy=Math.floor(y),u=x-ix,v=y-iy;return (gray(ix,iy)*(1-u)+gray(ix+1,iy)*u)*(1-v)+(gray(ix,iy+1)*(1-u)+gray(ix+1,iy+1)*u)*v;};
 let best={dx:0,dy:0,loss:Infinity};
 function cost(dx,dy){
  let loss=0;for(const l of landmarks){
   const x=l.x+dx,y=l.y+dy,gx=(sample(x+1,y)-sample(x-1,y))/2,gy=(sample(x,y+1)-sample(x,y-1))/2;
   // Gradient sign & orientation matter more than overall exposure.
   const denom=12+Math.hypot(l.gx,l.gy);loss+=Math.min(1.7,Math.hypot(gx-l.gx,gy-l.gy)/denom);
  }return loss/landmarks.length;
 }
 const zero=cost(0,0);
 for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const loss=cost(dx,dy);if(loss<best.loss)best={dx,dy,loss};}
 for(const step of [.5,.25]){const origin={...best};for(const dy of [-step,0,step])for(const dx of [-step,0,step]){const x=origin.dx+dx,y=origin.dy+dy;if(Math.abs(x)>4.5||Math.abs(y)>4.5)continue;const loss=cost(x,y);if(loss<best.loss)best={dx:x,dy:y,loss};}}
 if(zero-best.loss<.028||best.loss>.88)return {dx:0,dy:0,quality:1-zero};
 return {dx:best.dx,dy:best.dy,quality:1-best.loss};
}
function registerFrame(frame,shift){
 const {width:w,height:h,data}=frame,{dx,dy}=shift;
 if(Math.abs(dx)+Math.abs(dy)<.12)return frame;
 const out=new Uint8ClampedArray(data.length),x0=Math.floor(dx),y0=Math.floor(dy),a=dx-x0,b=dy-y0;
 for(let y=0;y<h;y++){const yy=Math.min(h-2,Math.max(0,y+y0));
  for(let x=0;x<w;x++){const xx=Math.min(w-2,Math.max(0,x+x0)),i=(y*w+x)*4,j=(yy*w+xx)*4;
   if(a===0&&b===0){out[i]=data[j];out[i+1]=data[j+1];out[i+2]=data[j+2];}
   else for(let c=0;c<3;c++)out[i+c]=(data[j+c]*(1-a)+data[j+4+c]*a)*(1-b)+(data[j+w*4+c]*(1-a)+data[j+w*4+4+c]*a)*b;
   out[i+3]=255;
  }
 }return {width:w,height:h,data:out};
}
function majorityMask(masks){
 const out=new Uint8Array(masks[0].length);const min=Math.floor(masks.length/2)+1;let count=0;
 for(let i=0;i<out.length;i++){let hits=0;for(const m of masks)hits+=m[i];if(hits>=min){out[i]=1;count++;}}
 return {mask:out,count};
}
// Isolate newly occupied pixels; a previously counted dart jiggling or being
// removed has nearly symmetric added / removed evidence.
function changedEvidence(diff,current,previous){
 let added=0,removed=0,overlap=0;const additions=new Uint8Array(diff.length);
 for(let i=0;i<diff.length;i++)if(diff[i]){if(current[i]&&!previous[i]){added++;additions[i]=1;}else if(previous[i]&&!current[i])removed++;else if(current[i]&&previous[i]){overlap++;additions[i]=1;}}
 return {added,removed,overlap,mask:additions};
}
