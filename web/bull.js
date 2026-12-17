'use strict';
// Locate compact warm centres surrounded by the opposite colour. Estimate
// the local scale/orientation from the *whole* bull instead of the bounding
// box of all reddish/green objects elsewhere in the image.
function bullCandidates(colors,w,h){
 const seen=new Uint8Array(w*h),out=[];
 const maxSize=Math.max(50,w*h*.004),minSize=5;
 for(let i=0;i<colors.length;i++){
  if(seen[i]||colors[i]<.42)continue;
  const stack=[i];seen[i]=1;let minX=w,minY=h,maxX=0,maxY=0,sx=0,sy=0;
  for(let j=0;j<stack.length;j++){
   const k=stack[j],x=k%w,y=(k/w)|0;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);sx+=x;sy+=y;
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    if(!dx&&!dy)continue;const xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h)continue;const n=yy*w+xx;if(!seen[n]&&colors[n]>.42){seen[n]=1;stack.push(n);}
   }
  }
  if(stack.length<minSize||stack.length>maxSize)continue;
  const rw=(maxX-minX+1)/2,rh=(maxY-minY+1)/2,cx=sx/stack.length,cy=sy/stack.length;
  if(rw<1.4||rh<1.4||Math.max(rw,rh)/Math.min(rw,rh)>4.8||stack.length/(4*rw*rh)<.39)continue;
  if(cx<rw*4||cx>w-rw*4||cy<rh*4||cy>h-rh*4)continue;
  // Verify a green annulus rather than a nearby colored object or logo.
  let hits=0,opposite=0;
  for(let j=0;j<24;j++){
   const t=j*Math.PI/12;let best=0;
   for(const r of [1.5,1.8,2.1,2.4]){
    const x=Math.round(cx+rw*r*Math.cos(t)),y=Math.round(cy+rh*r*Math.sin(t));
    if(x>=0&&x<w&&y>=0&&y<h)best=Math.max(best,-colors[y*w+x]);
   }
   if(best>.28)hits++;opposite+=best;
  }
  if(hits<17)continue;
  // Fit covariance of the red disk plus the adjacent green ring.
  let n=0,mx=0,my=0,xx=0,xy=0,yy=0;
  for(let y=Math.max(0,Math.floor(cy-3.3*rh));y<Math.min(h,cy+3.3*rh);y++)for(let x=Math.max(0,Math.floor(cx-3.3*rw));x<Math.min(w,cx+3.3*rw);x++){
   if(Math.hypot((x-cx)/rw,(y-cy)/rh)>3.4)continue;
   const val=colors[y*w+x],inside=Math.hypot((x-cx)/rw,(y-cy)/rh);
   if(!(val<-.28||val>.32&&inside<1.4))continue;
   const dx=x-cx,dy=y-cy;n++;mx+=dx;my+=dy;xx+=dx*dx;xy+=dx*dy;yy+=dy*dy;
  }
  if(n<stack.length*2.1||n>stack.length*12)continue;
  mx/=n;my/=n;xx=xx/n-mx*mx;xy=xy/n-mx*my;yy=yy/n-my*my;
  const d=Math.hypot(xx-yy,2*xy),major=(xx+yy+d)/2,minor=(xx+yy-d)/2;
  if(minor<.6||major/minor>19)continue;
  const angle=.5*Math.atan2(2*xy,xx-yy),factor=2*170/15.9;
  const rx=Math.sqrt(major)*factor,ry=Math.sqrt(minor)*factor;
  if(ry<24||rx>Math.max(w,h)*.8)continue;
  out.push({cx:cx+mx*.25,cy:cy+my*.25,rx,ry,angle,rank:hits+opposite*.12});
 }
 return out.sort((a,b)=>b.rank-a.rank).slice(0,5);
}
