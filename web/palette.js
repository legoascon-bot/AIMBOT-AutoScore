'use strict';
// Local unsupervised 1-D mixture model. Fit the camera's red/neutral/cool
// chroma centres to actual pixels, rather than assuming fixed RGB thresholds.
// Green and blue both form the cool class; lightness is normalized.
function learnRingPalette(frame){
 const {width:w,height:h,data}=frame,hist=new Float64Array(241);
 const chroma=(r,g,b)=>(r-Math.max(g,b))/(r+g+b+45);
 let n=0;
 for(let y=2;y<h-2;y+=3)for(let x=2;x<w-2;x+=3){
  const k=(y*w+x)*4,v=chroma(data[k],data[k+1],data[k+2]),bin=Math.max(0,Math.min(240,Math.round(v*120+120)));
  const weight=.52+.48*Math.max(0,1-Math.hypot((x-w/2)/w,(y-h/2)/h));hist[bin]+=weight;n+=weight;
 }
 let centers=[-.13,0,.13],mass=[0,0,0];
 for(let iter=0;iter<18;iter++){
  const sums=[0,0,0];mass=[0,0,0];
  for(let i=0;i<241;i++){if(!hist[i])continue;const v=(i-120)/120;let k=0;
   for(let j=1;j<3;j++)if(Math.abs(v-centers[j])<Math.abs(v-centers[k]))k=j;
   sums[k]+=v*hist[i];mass[k]+=hist[i];
  }
  centers=centers.map((v,k)=>mass[k]?sums[k]/mass[k]:v);
  // Keep the neutral component anchored; beige sisal is not red.
  centers[0]=Math.min(-.025,centers[0]);centers[1]=Math.max(-.025,Math.min(.025,centers[1]));centers[2]=Math.max(.025,centers[2]);
 }
 if(mass[0]<n*.003||mass[2]<n*.003||centers[2]-centers[1]<.026||centers[1]-centers[0]<.026)return null;
 const colors=new Float32Array(w*h),samples=[];
 for(let i=0;i<w*h;i++){const k=i*4,v=chroma(data[k],data[k+1],data[k+2]),neutral=centers[1],side=v>=neutral?2:0,relative=(v-neutral)/(centers[side]-neutral);
  colors[i]=Math.sign(v-neutral)*Math.max(0,Math.min(1,(relative-.33)/.5));
 }
 return {colors,centers,mass};
}
