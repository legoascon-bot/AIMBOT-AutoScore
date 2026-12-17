'use strict';
// Pixel-space projective model. The scoring plane is fitted to the red/green
// double and triple bands together (all 20 sectors) and both bulls.
function autoCalibrate(frame,{adaptive=false,seed=null}={}){
 const {width:w,height:h,data}=frame;if(w<100||h<100)return null;
 const learned=adaptive&&typeof learnRingPalette==="function"?learnRingPalette(frame):null;
 if(adaptive&&!learned)return null;
 const colors=learned?learned.colors:new Float32Array(w*h),pixelX=[],pixelY=[],samples=[];
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=y*w+x,k=i*4,r=data[k],g=data[k+1],b=data[k+2];
  const red=Math.max(0,Math.min(1,(r-Math.max(g,b)-8)/38));
  const green=Math.max(0,Math.min(1,(g-Math.max(r,b)-5)/27));
  if(!learned)colors[i]=red-green;
  if((x%2===0&&y%2===0)&&Math.abs(colors[i])>.38&&x>w*.025&&x<w*.975&&y>h*.025&&y<h*.975){pixelX.push(x);pixelY.push(y);samples.push([x,y]);}
 }
 // Large solid red/green objects (wall signs, curtains, flight cases) can
 // skew bounding-box hypotheses. Ignore compact dense blobs only for seeds;
 // the actual colour image remains untouched for ring fitting.
 if(samples.length>80){
  const sw=Math.ceil(w/2),sh=Math.ceil(h/2),map=new Uint8Array(sw*sh),seen=new Uint8Array(sw*sh);
  for(const [x,y] of samples)map[(y>>1)*sw+(x>>1)]=1;
  for(let i=0;i<map.length;i++)if(map[i]&&!seen[i]){
   const stack=[i];seen[i]=1;let x1=sw,y1=sh,x2=0,y2=0;
   for(let j=0;j<stack.length;j++){
    const k=stack[j],x=k%sw,y=(k/sw)|0;x1=Math.min(x1,x);x2=Math.max(x2,x);y1=Math.min(y1,y);y2=Math.max(y2,y);
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){const xx=x+dx,yy=y+dy;if(xx<0||xx>=sw||yy<0||yy>=sh)continue;const n=yy*sw+xx;if(map[n]&&!seen[n]){seen[n]=1;stack.push(n);}}
   }
   const bw=x2-x1+1,bh=y2-y1+1;if(Math.min(bw,bh)>Math.max(10,Math.min(w,h)*.021)&&stack.length/(bw*bh)>.59)for(const k of stack)map[k]=0;
  }
  const filtered=samples.filter(([x,y])=>map[(y>>1)*sw+(x>>1)]);if(filtered.length>samples.length*.35&&filtered.length>80){samples.length=0;pixelX.length=0;pixelY.length=0;for(const p of filtered){samples.push(p);pixelX.push(p[0]);pixelY.push(p[1]);}}
 }
 if(pixelX.length<80)return null;
 const sample=(x,y)=>{
   if(x<0||y<0||x>w-2||y>h-2)return 0;
   const ix=x|0,iy=y|0,dx=x-ix,dy=y-iy,i=iy*w+ix;
   return (colors[i]*(1-dx)+colors[i+1]*dx)*(1-dy)+(colors[i+w]*(1-dx)+colors[i+w+1]*dx)*dy;
 };
 // Fit the projected ring midlines and explicitly reject colour outside the bands.
 const coarse=[],fine=[];
 function add(out,r,t,sign,weight){out.push([r*Math.sin(t),-r*Math.cos(t),sign,weight]);}
 for(let i=0;i<20;i++){
  const a=i*Math.PI/10,sgn=i%2?-1:1;
  for(const r of [.606,.976]){add(coarse,r,a,sgn,1);for(const off of [-.105,-.052,0,.052,.105])add(fine,r,a+off,sgn,1);}
  for(const r of [101/170,105/170,164/170,168/170])for(const off of [-.085,.085])add(fine,r,a+off,sgn,.75);
  for(const r of [96/170,110/170,159/170,173/170])for(const off of [-.085,.085])add(fine,r,a+off,0,.6);
 }
 for(let i=0;i<12;i++){const a=i*Math.PI/6;add(coarse,.015,a,1,.45);add(coarse,.066,a,-1,.45);add(fine,.018,a,1,.65);add(fine,.066,a,-1,.65);add(fine,.11,a,0,.45);}
 function evaluate(p,list){
   let total=0,weight=0;const [cx,cy,a,b,c,d,px,py]=p;
   if(a*d-b*c<300||Math.hypot(px,py)>.52)return -10;
   // Full scoring circle must remain visible, including the diagonal extremes.
   for(let i=0;i<16;i++){const t=i*Math.PI/8,x=1.015*Math.sin(t),y=-1.015*Math.cos(t),z=1+px*x+py*y,u=cx+(a*x+b*y)/z,v=cy+(c*x+d*y)/z;if(u<1||v<1||u>w-2||v>h-2)return -10;}
   for(const [x,y,sgn,wt] of list){const z=1+px*x+py*y,v=sample(cx+(a*x+b*y)/z,cy+(c*x+d*y)/z);total+=wt*(sgn?sgn*v:1-Math.abs(v)*1.6);weight+=wt;}
   return total/weight;
 }
 pixelX.sort((a,b)=>a-b);pixelY.sort((a,b)=>a-b);
 const q=(arr,f)=>arr[Math.min(arr.length-1,Math.floor(arr.length*f))];
 const seeds=[],ranked=[];
 function seedModel(cx,cy,a,b,c,d,px=0,py=0){
  const p=[cx,cy,a,b,c,d,px,py],score=evaluate(p,coarse);if(score>-.2)ranked.push({p,score});
 }
 function rotateBasis(a,b,c,d,t){const cs=Math.cos(t),sn=Math.sin(t);return [a*cs+b*sn,-a*sn+b*cs,c*cs+d*sn,-c*sn+d*cs];}
 function ellipse(cx,cy,rx,ry,angle,projective=false){
  if(Math.min(rx,ry)<33||Math.max(rx,ry)/Math.min(rx,ry)>4.4)return;
  const a=rx*Math.cos(angle),c=rx*Math.sin(angle),b=-ry*Math.sin(angle),d=ry*Math.cos(angle);
  // A red/green ring is periodic over two sectors. Seed the whole period.
  for(let t=-Math.PI/10;t<Math.PI/10-.001;t+=Math.PI/40){
    const [aa,bb,cc,dd]=rotateBasis(a,b,c,d,t);seedModel(cx,cy,aa,bb,cc,dd);
    if(projective)for(const [px,py] of [[.13,0],[-.13,0],[0,.13],[0,-.13],[.23,0],[-.23,0],[0,.23],[0,-.23]]){
     // The ellipse centre and projected bull differ under perspective.
     seedModel(cx+aa*px+bb*py,cy+cc*px+dd*py,aa*(1-Math.abs(px)*.08),bb,cc,dd*(1-Math.abs(py)*.08),px,py);
    }
  }
 }
 // A compact red bull surrounded by a green annulus is a much stronger
 // anchor than global colour quantiles (brand logos, checkout posters).
 if(typeof bullCandidates==='function')for(const q of bullCandidates(colors,w,h)){
  // Red/green wire contrast and low-res pixels can bias the inferred scale.
  // Search local axis scale, roll, and strong projective foreshortening.
  const phi=q.angle,cs=Math.cos(phi),sn=Math.sin(phi);
  const tilt=[0,.12,-.12,.24,-.24,.36,-.36];
  const perspective=[[0,0],...tilt.slice(1).flatMap(v=>[[v,0],[0,v]]),[.16,.16],[-.16,.16],[.16,-.16],[-.16,-.16]];
  for(const sx of [.84,.94,1.04,1.14,1.24])for(const sy of [.86,1,1.14]){
   const a=q.rx*sx*cs,c=q.rx*sx*sn,b=-q.ry*sy*sn,d=q.ry*sy*cs;
   for(let t=-Math.PI/10;t<Math.PI/10;t+=Math.PI/40){
    const [aa,bb,cc,dd]=rotateBasis(a,b,c,d,t),tc=Math.cos(t),ts=Math.sin(t);
    for(const [px,py] of perspective)seedModel(q.cx,q.cy,aa,bb,cc,dd,px*tc+py*ts,-px*ts+py*tc);
   }
  }
 }
 // Robust colour bounds for near-frontal views and modest clutter.
 for(const trim of [.006,.025,.065]){
  const x1=q(pixelX,trim),x2=q(pixelX,1-trim),y1=q(pixelY,trim),y2=q(pixelY,1-trim),rx=(x2-x1)/2,ry=(y2-y1)/2;
  for(const scale of [.98,1.06,1.14]){
    ellipse((x1+x2)/2,(y1+y2)/2,rx*scale,ry*scale,0,trim===.025);
    for(const angle of [-.16,-.08,0,.08,.16])seedModel((x1+x2)/2,(y1+y2)/2,rx*scale*Math.cos(angle),-rx*scale*Math.sin(angle),ry*scale*Math.sin(angle),ry*scale*Math.cos(angle));
  }
 }
 // Principal-axis seeds recover rotated and strongly foreshortened circles.
 for(const trim of [.012,.045]){
  const x1=q(pixelX,trim),x2=q(pixelX,1-trim),y1=q(pixelY,trim),y2=q(pixelY,1-trim);
  const pts=samples.filter(([x,y])=>x>=x1&&x<=x2&&y>=y1&&y<=y2);
  if(pts.length<60)continue;
  const n=pts.length,mx=pts.reduce((a,p)=>a+p[0],0)/n,my=pts.reduce((a,p)=>a+p[1],0)/n;let xx=0,xy=0,yy=0;
  for(const [x,y] of pts){const dx=x-mx,dy=y-my;xx+=dx*dx;xy+=dx*dy;yy+=dy*dy;}
  const phi=.5*Math.atan2(2*xy,xx-yy),cs=Math.cos(phi),sn=Math.sin(phi),u=[],v=[];
  for(const [x,y] of samples){u.push((x-mx)*cs+(y-my)*sn);v.push(-(x-mx)*sn+(y-my)*cs);}
  u.sort((a,b)=>a-b);v.sort((a,b)=>a-b);
  for(const tq of [.008,.025,.06]){
   const u1=q(u,tq),u2=q(u,1-tq),v1=q(v,tq),v2=q(v,1-tq),uc=(u1+u2)/2,vc=(v1+v2)/2;
   for(const scale of [.98,1.055,1.12])ellipse(mx+uc*cs-vc*sn,my+uc*sn+vc*cs,(u2-u1)*scale/2,(v2-v1)*scale/2,phi,tq===.025);
  }
 }
 // Centre-based fallback when background objects are brightly coloured.
 const size=Math.min(w,h);for(const f of [.28,.34,.40,.45])for(const ratio of [.56,.76,1,1.28])ellipse(w/2,h/2,size*f*ratio,size*f,0);
 if(seed&&validCalibration(seed)){
 const h1=homography(CARDINALS,seed);const cx=h1[2]*w,cy=h1[5]*h,px=h1[6],py=h1[7];
 const guess=[cx,cy,h1[0]*w-cx*px,h1[1]*w-cx*py,h1[3]*h-cy*px,h1[4]*h-cy*py,px,py];
 for(const turn of [0,Math.PI/10]){const rotated=rotatePose(guess,turn);seedModel(...rotated);}
 }
 ranked.sort((a,b)=>b.score-a.score);if(!ranked.length)return null;
 // Coordinate descent over projective terms, affine basis and ring centre.
 function refine(input,list,scale,passes){
  let p=[...input],v=evaluate(p,list);const R=(Math.hypot(p[2],p[4])+Math.hypot(p[3],p[5]))/2;
  let steps=[R*scale,R*scale,R*scale,R*scale,R*scale,R*scale,scale,scale];
  for(let pass=0;pass<passes;pass++){
    for(let iter=0;iter<3;iter++){
     let improved=false;
     for(let j=0;j<8;j++){let best=p[j],bestV=v;
      for(const s of [-1,1]){const trial=[...p];trial[j]+=s*steps[j];const sV=evaluate(trial,list);if(sV>bestV+1e-6){bestV=sV;best=trial[j];}}
      if(best!==p[j]){p[j]=best;v=bestV;improved=true;}
     }if(!improved)break;
    }steps=steps.map(s=>s*.57);
  }return {p,score:v};
 }
 // Keep genuinely different hypotheses, not just small variations of one seed.
 const selected=[];for(const item of ranked){if(selected.every(q=>{const a=q.p,b=item.p;return Math.hypot(a[0]-b[0],a[1]-b[1])>5||Math.hypot(a[2]-b[2],a[3]-b[3],a[4]-b[4],a[5]-b[5])>8||Math.hypot(a[6]-b[6],a[7]-b[7])>.06;})){selected.push(item);if(selected.length>=12)break;}}
 for(const item of selected){const r=refine(item.p,coarse,.065,5);seeds.push(refine(r.p,fine,.027,5));}
 seeds.sort((a,b)=>b.score-a.score);
 // Refine against the actual colour boundaries to sub-band precision.
 const detail=[...fine];
 for(let i=0;i<20;i++){const a=i*Math.PI/10,sgn=i%2?-1:1;
  for(const [edge,side] of [[99/170,1],[107/170,-1],[162/170,1],[1,-1]])for(const off of [-.085,0,.085]){
   add(detail,edge+side*.007,a+off,sgn,1.4);add(detail,edge-side*.007,a+off,0,1.2);
  }
  for(const r of [.606,.976]){add(detail,r,a+Math.PI/20-.012,sgn,1.3);add(detail,r,a+Math.PI/20+.012,-sgn,1.3);}
 }
 const finalists=seeds.slice(0,5).map(s=>refine(s.p,detail,.012,7)).sort((a,b)=>b.score-a.score);const winner=finalists[0];let p=winner.p;
 // Verify ring evidence separately: accurate pose must explain most sectors at
 // both rings, not just match the bull or coloured clutter.
 let rings=[0,0],bull=0;
 for(let i=0;i<20;i++)for(let j=0;j<2;j++){const a=i*Math.PI/10,r=j?.976:.606,x=r*Math.sin(a),y=-r*Math.cos(a),z=1+p[6]*x+p[7]*y,v=sample(p[0]+(p[2]*x+p[3]*y)/z,p[1]+(p[4]*x+p[5]*y)/z);if((i%2?-1:1)*v>.3)rings[j]++;}
 bull=sample(p[0],p[1]);
 // Adaptive palette has lower absolute score. Still require aligned
 // independent double/triple rings; ignore weak bull colour evidence.
 if(winner.score<(adaptive?.39:.43)||Math.min(...rings)<(adaptive?13:14)||(bull<.06&&Math.min(...rings)<17))return null;
 // Colour alone repeats every 36 degrees. Read the number ring when visible;
 // otherwise use the physical convention of the 20 above the bull.
 const orientation=orientBoard(frame,p);
 p=orientation.pose;const [cx,cy,a,b,c,d,px,py]=p;
 const pts=CARDINALS.map(([x,y])=>{const z=1+px*x+py*y;return [(cx+(a*x+b*y)/z)/w,(cy+(c*x+d*y)/z)/h];});
 if(!validCalibration(pts))return null;
 const wire=typeof refineWireCalibration==='function'?refineWireCalibration(frame,pts):null;
 const corners=wire?.count>=24?wire.points:pts,dense=denseWireFit(frame,corners);
 return {points:dense?.points||corners,wires:wire?.count||0,wireError:dense?.error??wire?.error??null,denseCount:dense?.count||0,confidence:winner.score,rings,pose:p,numberVerified:orientation.verified,method:adaptive?"adaptive":"standard"};
}
