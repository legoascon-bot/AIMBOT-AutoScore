import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';
const context=vm.createContext({console});vm.runInContext(fs.readFileSync('web/tip-model.js','utf8')+'\n'+fs.readFileSync('web/vision.js','utf8')+'\nthis.test={frameDiff,detectComponent,makeLandmarks,estimateShift,registerFrame,majorityMask,changedEvidence};',context);const {frameDiff,detectComponent,makeLandmarks,estimateShift,registerFrame,majorityMask,changedEvidence}=context.test;
const w=640,h=480,mask=new Uint8Array(w*h).fill(1),base=new Uint8ClampedArray(w*h*4).fill(96),after=new Uint8ClampedArray(base);
for(let i=0;i<after.length;i+=4){after[i]+=5;after[i+1]+=5;after[i+2]+=5;}
assert.equal(frameDiff(after,base,24,mask).count,0);
for(let x=300;x<385;x++){const radius=x<320?1:x<350?2:(x-350)/3+3;for(let y=Math.round(200-radius);y<=200+radius;y++){const i=(y*w+x)*4;after[i]=210;after[i+1]=211;after[i+2]=200;}}
const diff=frameDiff(after,base,24,mask),hit=detectComponent(diff.mask,w,h);
assert(hit);console.log({tip:hit.point.map((v,i)=>v*[w,h][i]),taper:hit.taper,confidence:hit.confidence});assert(Math.abs(hit.point[0]*w-300)<4);assert(hit.confidence);

// A shifted, detailed scene must register its fixed features before comparing.
const image=new Uint8ClampedArray(w*h*4);
for(let y=0;y<h;y++)for(let x=0;x<w;x++){let i=(y*w+x)*4;const v=((Math.floor(x/17)+Math.floor(y/21))%2)*155+45;image[i]=image[i+1]=image[i+2]=v;image[i+3]=255;}
const original={width:w,height:h,data:image},landmarks=makeLandmarks(original,mask);
const shifted=registerFrame(original,{dx:-3,dy:2}),shift=estimateShift(shifted,landmarks);
console.log('registration',shift);assert(Math.abs(shift.dx-3)<.6&&Math.abs(shift.dy+2)<.6);
const fixed=registerFrame(shifted,shift);
assert(frameDiff(fixed.data,original.data,24,mask).count<frameDiff(shifted.data,original.data,24,mask).count*.15);
const t=majorityMask([new Uint8Array([1,0,1]),new Uint8Array([1,1,0]),new Uint8Array([0,1,0])]);assert.deepEqual(Array.from(t.mask),[1,1,0]);
const ev=changedEvidence(new Uint8Array([1,1,1,1]),new Uint8Array([1,0,1,0]),new Uint8Array([0,1,1,0]));assert.equal(ev.added,1);assert.equal(ev.removed,1);assert.equal(ev.overlap,1);
