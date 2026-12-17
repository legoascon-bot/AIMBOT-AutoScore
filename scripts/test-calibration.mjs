import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';
const context=vm.createContext({console});vm.runInContext(fs.readFileSync('web/geometry.js','utf8')+'\n'+fs.readFileSync('web/palette.js','utf8')+'\n'+fs.readFileSync('web/bull.js','utf8')+'\n'+fs.readFileSync('web/orientation.js','utf8')+'\n'+fs.readFileSync('web/wires.js','utf8')+'\n'+fs.readFileSync('web/calibration.js','utf8')+'\nthis.test={autoCalibrate,transform,homography,CARDINALS,scorePoint,MINI_DIGITS,SEGMENTS};',context);const {autoCalibrate,transform,homography,CARDINALS,scorePoint,MINI_DIGITS,SEGMENTS}=context.test;
function mock(pose,labels=false){
 const width=640,height=480,data=new Uint8ClampedArray(width*height*4),[cx,cy,a,b,c,d,px,py]=pose;
 const pts=CARDINALS.map(([x,y])=>{const z=1+px*x+py*y;return [(cx+(a*x+b*y)/z)/width,(cy+(c*x+d*y)/z)/height]});
 const h=homography(pts,CARDINALS);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const [u,v]=transform(h,[x/width,y/height]),r=Math.hypot(u,v),angle=(Math.atan2(u,-v)+2*Math.PI)%(2*Math.PI),n=Math.floor((angle+Math.PI/20)/(Math.PI/10))%20;let col=[46,47,45];if(r<=1.05)col=n%2?[211,201,170]:[29,31,26];if((r>=99/170&&r<=107/170)||(r>=162/170&&r<=1))col=n%2?[40,132,90]:[161,39,39];if(r<15.9/170)col=r<=6.35/170?[161,39,39]:[40,132,90];if(labels&&r>1.02&&r<1.32){const t=n*Math.PI/10,ux=u-1.16*Math.sin(t),vy=v+1.16*Math.cos(t),label=String(SEGMENTS[n]),lh=.13,lw=lh*(label.length*6-1)/7,X=Math.floor((ux/lw+.5)*(label.length*6-1)),Y=Math.floor((vy/lh+.5)*7);if(X>=0&&X<label.length*6-1&&Y>=0&&Y<7){const digit=Math.floor(X/6);if(X%6<5&&MINI_DIGITS[Number(label[digit])][Y][X%6]==='1')col=[238,238,238];}}
 let i=(x+y*width)*4;data[i]=col[0];data[i+1]=col[1];data[i+2]=col[2];data[i+3]=255;}
 return {frame:{width,height,data},pts,h};
}
for(const pose of [[320,240,185,0,0,185,0,0],[290,220,180,18,-16,160,.06,-.045],[329,238,156,-12,7,187,-.1,.035]]){
 const {frame,h,pts}=mock(pose),t=Date.now(),result=autoCalibrate(frame);console.log('test',pose,'time',Date.now()-t,'ms',result?.rings,result?.confidence);assert(result,'Fit failed');const inv=homography(result.points,CARDINALS);let max=0;for(const p of pts){const correct=transform(h,p),found=transform(inv,p);max=Math.max(max,Math.hypot(correct[0]-found[0],correct[1]-found[1]));}console.log('outer normalized error',max);assert(max<.035);
}
assert.equal(autoCalibrate({width:200,height:200,data:new Uint8ClampedArray(200*200*4)}),null);

const additional=[
 [320,240,100,24,-15,180,.07,.07],
 [320,240,190,55,14,100,.10,-.1],
 [320,240,108,-130,130,108,0,0],
 [310,225,65,-105,155,105,.09,-.07],
 [320,240,-172,-5,4,-172,0,0],
];
for(const pose of additional){
 const {frame,h,pts}=mock(pose,true),t=Date.now(),result=autoCalibrate(frame);
 console.log('angled/turned',pose,'time',Date.now()-t,'ms',result?.rings,result?.confidence,'OCR',result?.numberVerified);
 assert(result,'Angled fit failed');const inv=homography(result.points,CARDINALS);let max=0;for(const p of pts){const correct=transform(h,p),found=transform(inv,p);max=Math.max(max,Math.hypot(correct[0]-found[0],correct[1]-found[1]));}console.log('outer normalized error',max);assert(max<.035);
}

// Imperfect lighting, mild blur, wire occlusion and irrelevant red/green clutter.
const testPose=[318,227,112,26,-18,177,.13,-.08];
const realistic=mock(testPose,true);
const {width:rw,height:rh,data:rd}=realistic.frame;
let rng=1947;function rnd(){rng=(rng*1664525+1013904223)>>>0;return rng/4294967296;}
for(let y=0;y<rh;y++)for(let x=0;x<rw;x++){
 const i=(y*rw+x)*4,[u,v]=transform(realistic.h,[x/rw,y/rh]),r=Math.hypot(u,v),a=Math.atan2(u,-v);
 if(r<1.005&&((Math.min(...[99/170,107/170,162/170,1,6.35/170,15.9/170].map(q=>Math.abs(r-q)))<.0028)||(r>.096&&Math.abs(Math.cos(a*10))<.021))){rd[i]=rd[i+1]=rd[i+2]=155;}
 if(x<55&&y>65&&y<120){rd[i]=160;rd[i+1]=35;rd[i+2]=35;}
 if(x>600&&y<200&&y>165){rd[i]=30;rd[i+1]=115;rd[i+2]=52;}
 const light=.67+.34*x/rw+.08*Math.sin(y/rh*5);
 for(let c=0;c<3;c++)rd[i+c]=rd[i+c]*light+(rnd()-.5)*8+4;
}
const blur=new Uint8ClampedArray(rd);for(let y=1;y<rh-1;y++)for(let x=1;x<rw-1;x++){let i=(x+y*rw)*4;for(let c=0;c<3;c++)blur[i+c]=rd[i+c]*.65+(rd[i+c-4]+rd[i+c+4]+rd[i+c-rw*4]+rd[i+c+rw*4])*.0875;}
realistic.frame.data=blur;
const noisy=autoCalibrate(realistic.frame);console.log('noisy angled board',noisy?.rings,noisy?.confidence,'OCR',noisy?.numberVerified);
assert(noisy);const noisyH=homography(noisy.points,CARDINALS);let noisyError=0;for(const p of realistic.pts){const a=transform(realistic.h,p),b=transform(noisyH,p);noisyError=Math.max(noisyError,Math.hypot(a[0]-b[0],a[1]-b[1]));}console.log('noisy pose error',noisyError);assert(noisyError<.035);

// An electronic-style blue ring and desaturated camera colours. The previous
// fixed red/green model fails with blue; learned palette should fit it.
for(const [red,cool] of [[[140,97,96],[59,79,148]],[[112,87,84],[77,95,113]]]){
 const m=mock([320,240,145,13,-12,172,.07,.04],true);
 for(let i=0;i<m.frame.data.length;i+=4){const d=m.frame.data;if(d[i]===161&&d[i+1]===39){d.set(red,i);}else if(d[i]===40&&d[i+1]===132){d.set(cool,i);}}
 const fit=autoCalibrate(m.frame,{adaptive:true});console.log('adaptive palette',red,cool,fit?.rings,fit?.confidence);assert(fit,'adaptive palette failed');
 const fitH=homography(fit.points,CARDINALS);let error=0;for(const p of m.pts){const a=transform(m.h,p),b=transform(fitH,p);error=Math.max(error,Math.hypot(a[0]-b[0],a[1]-b[1]));}console.log('adaptive pose error',error);assert(error<.035);
}
