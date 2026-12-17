import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';
const data=new Map(),storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)};
const ctx=vm.createContext({console,localStorage:storage});
vm.runInContext(['geometry.js','impact.js','wires.js','point-tip.js','temporal.js','adaptive.js'].map(x=>fs.readFileSync('web/'+x,'utf8')).join('\n')+'\nthis.x={StableImpactBuffer,loadLearning,storeCorrection,learnedTipPrior,calibrationProfile,homography,CARDINALS,posePoint,imagePoseDrift,composeProjective,invertProjective};',ctx);
const {StableImpactBuffer,loadLearning,storeCorrection,learnedTipPrior,homography,CARDINALS,posePoint,imagePoseDrift,composeProjective,invertProjective}=ctx.x;
const buffer=new StableImpactBuffer(3),base={};
function observation(mask,t,value){const data=new Uint8ClampedArray(mask.length*4);for(let i=0;i<mask.length;i++)data.set([value,value,value,255],i*4);return {time:t,frameId:t,frame:{width:mask.length,height:1,data},diff:{mask:new Uint8Array(mask),count:mask.reduce((s,n)=>s+n,0)}};}
buffer.push(base,observation([1,1,1,0,0],100,30));buffer.push(base,observation([1,1,1,1,0],300,90));buffer.push(base,observation([1,1,1,0,0],500,50));
const r=buffer.result();assert.equal(r.temporalCount,3);assert.equal(r.diff.count,3);assert.equal(r.frame.data[0],50);
buffer.push(base,observation([0,0,0,1,1],700,40));assert.equal(buffer.result().temporalCount,1);
buffer.push({},observation([0,0,0,1,1],900,40));assert.equal(buffer.items.length,1);buffer.clear();assert.equal(buffer.result(),null);
const H=homography([[.5,.1],[.9,.5],[.5,.9],[.1,.5]],CARDINALS);
const store=loadLearning(),found={bodyPoint:[.5,.5],alternate:[.7,.5],tipFrameWidth:400,tipFrameHeight:400},frame={width:400,height:400};
for(let i=0;i<3;i++)assert(storeCorrection(store,'a',found,H,{label:'25'},frame,[.48,.503]));
assert.equal(learnedTipPrior(store,'a').precise,3);assert.equal(learnedTipPrior(store,'b').count,0);assert.equal(loadLearning().profiles.length,1);
const p={dx:0,dy:0,projective:[1,.01,.004,-.01,1,.005,.02,-.01,1]};assert(imagePoseDrift(p,{dx:0,dy:0},400,400)>1);
const q=posePoint([.5,.6],p,400,400),back=posePoint(q,p,400,400,true);assert(Math.hypot(back[0]-.5,back[1]-.6)<1e-8);
console.log('V11: consensus, reset, local learning isolation, projective round-trip passed.');
