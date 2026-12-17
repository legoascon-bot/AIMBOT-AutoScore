'use strict';
// Standard board geometry in normalized units: radius 1 is outer double edge.
const SEGMENTS=[20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5];
const CARDINALS=[[0,-1],[1,0],[0,1],[-1,0]];
function solve(A,b){
  const n=b.length,M=A.map((r,i)=>[...r,b[i]]);
  for(let i=0;i<n;i++){let p=i;for(let j=i+1;j<n;j++)if(Math.abs(M[j][i])>Math.abs(M[p][i]))p=j;
    if(Math.abs(M[p][i])<1e-10)return null;
    [M[i],M[p]]=[M[p],M[i]]; const d=M[i][i];for(let j=i;j<=n;j++)M[i][j]/=d;
    for(let k=0;k<n;k++)if(k!==i){const f=M[k][i];for(let j=i;j<=n;j++)M[k][j]-=f*M[i][j];}
  }return M.map(r=>r[n]);
}
function homography(from,to){
 const A=[],b=[];for(let i=0;i<4;i++){const [x,y]=from[i],[u,v]=to[i];A.push([x,y,1,0,0,0,-u*x,-u*y],[0,0,0,x,y,1,-v*x,-v*y]);b.push(u,v);}return solve(A,b);
}
function transform(H,p){if(!H)return null;if(H.wireWarp&&H.toImage)p=warpBoardPoint(p,H.wireWarp);const [x,y]=p,d=H[6]*x+H[7]*y+1;if(Math.abs(d)<1e-8)return null;const out=[(H[0]*x+H[1]*y+H[2])/d,(H[3]*x+H[4]*y+H[5])/d];return H.wireWarp&&!H.toImage?warpBoardPoint(out,H.wireWarp,true):out;}
function scorePoint(p){if(!p||!p.every(Number.isFinite))return {label:'Miss',value:0,mult:0};const [x,y]=p,r=Math.hypot(x,y),angle=(Math.atan2(x,-y)+Math.PI*2)%(Math.PI*2),idx=Math.floor((angle+Math.PI/20)/(Math.PI/10))%20,n=SEGMENTS[idx];
 if(r>1)return {label:'Miss',value:0,mult:0};if(r<=6.35/170)return {label:'Bull',value:50,mult:2};if(r<=15.9/170)return {label:'25',value:25,mult:1};
 if(r>=162/170)return {label:'D'+n,value:2*n,mult:2};if(r>=99/170&&r<=107/170)return {label:'T'+n,value:3*n,mult:3};return {label:String(n),value:n,mult:1};}
function validCalibration(points){
 if(points.length!==4)return false;const a=points.map((p,i)=>{const q=points[(i+1)%4],r=points[(i+2)%4];return (q[0]-p[0])*(r[1]-q[1])-(q[1]-p[1])*(r[0]-q[0]);});
 return a.every(z=>z>0.005)&&!!homography(points,CARDINALS);
}
if(typeof module!=='undefined')module.exports={SEGMENTS,CARDINALS,homography,transform,scorePoint,validCalibration};

// Composition and inversion of normalized-coordinate projective transforms.
// Keep the camera-pose mapping separate from the board's scoring-plane warp.
function composeProjective(a,b){
 if(!a||!b)return null;const A=[...a.slice(0,8),1],B=[...b.slice(0,8),1],c=[];
 for(let i=0;i<3;i++)for(let j=0;j<3;j++)c.push(A[i*3]*B[j]+A[i*3+1]*B[3+j]+A[i*3+2]*B[6+j]);
 return Math.abs(c[8])>1e-10?c.slice(0,8).map(v=>v/c[8]):null;
}
function invertProjective(h){
 if(!h)return null;const [a,b,c,d,e,f,g,i]=h,z=a*e-b*d;
 const out=[e-f*i,c*i-b,b*f-c*e,f*g-d,a-c*g,c*d-a*f,d*i-e*g,b*g-a*i,z];
 return Math.abs(z)>1e-10?out.slice(0,8).map(v=>v/z):null;
}
function affinePoseMatrix(p,w,h){
 const a=p?.a??1,b=(p?.b??0)*h/w,c=(p?.c??0)*w/h,d=p?.d??1;
 return [a,b,.5+(p?.dx||0)/w-(a+b)/2,c,d,.5+(p?.dy||0)/h-(c+d)/2,0,0];
}
function carryProjective(previous,next,w,h){
 if(!previous?.projective||!next||next.quality<.53)return next;
 const step=composeProjective(affinePoseMatrix(next,w,h),invertProjective(affinePoseMatrix(previous,w,h)));
 const matrix=composeProjective(step,previous.projective),inverse=invertProjective(matrix);
 return inverse?{...next,projective:matrix,projectiveInverse:inverse}:next;
}

// Distance to a scoring boundary on the physical board, not in camera pixels.
// The radial spoke is a finite segment between the outer bull and outer double.
function scoringBoundaryMm(point){
 if(!point||point.length!==2||!point.every(Number.isFinite))return 0;
 const x=point[0]*170,y=point[1]*170,r=Math.hypot(x,y);
 let best=Math.min(...[6.35,15.9,99,107,162,170].map(v=>Math.abs(r-v)));
 for(let j=0;j<20;j++){
  const theta=(j+.5)*Math.PI/10,ux=Math.sin(theta),uy=-Math.cos(theta);
  const t=Math.max(15.9,Math.min(170,x*ux+y*uy));
  best=Math.min(best,Math.hypot(x-t*ux,y-t*uy));
 }
 return best;
}
function physicalAlternatives(point,H,invH,radiusMm=3){
 const q=transform(H,point);if(!q||!q.every(Number.isFinite)||!invH)return [];
 const selected=scorePoint(q),options=new Map([[selected.label,{point,score:selected}]]);
 if(scoringBoundaryMm(q)>radiusMm)return [...options.values()];
 for(let k=0;k<32;k++){
  const a=k*Math.PI/16,r=radiusMm/170,p=[q[0]+r*Math.cos(a),q[1]+r*Math.sin(a)],score=scorePoint(p),image=transform(invH,p);
  if(image&&image.every(Number.isFinite)&&!options.has(score.label))options.set(score.label,{point:image,score});
 }
 return [...options.values()];
}
