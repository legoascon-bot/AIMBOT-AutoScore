// node scripts/replay-hybrid.mjs EXPORT CACHE [--details] [--base=gitSHA]
// One exposure per impact. Comparison of FIRST suggestions, not auto-confirmations.
import fs from 'node:fs';import {execFileSync,spawnSync} from 'node:child_process';
const useDetail=!process.argv.includes('--no-detail');
const base=process.argv.find(s=>s.startsWith('--base='))?.slice(7);
const source=f=>base?execFileSync('git',['show',base+':web/'+f],{encoding:'utf8'}):fs.readFileSync('web/'+f,'utf8');
const input=process.argv[2],sets=JSON.parse(fs.readFileSync(process.argv[3]));
const app=source('app.js'),score=app.slice(app.indexOf('async function scoreWithAI('),app.indexOf('function resumeEmpty('));
const code=['geometry.js','tip-model.js','palette.js','vision.js','wires.js','impact.js','point-tip.js','learned-ranker.js','adaptive.js','neural.js','temporal.js'].map(source).join('\n');
const exec=new Function(code+`
return async function replay(before,frame,e,set,useDetail){
 const {width:w,height:h}=frame,H=homography(e.calibration,CARDINALS),invH=homography(CARDINALS,e.calibration);
 if(e.wireWarp){H.wireWarp=invH.wireWarp=e.wireWarp;invH.toImage=true;}
 const mask=new Uint8Array(w*h),coarse=H.slice();let maskCount=0;
 for(let j=0;j<mask.length;j++){let p=transform(coarse,[j%w/w,(j/w|0)/h]);if(p&&Math.hypot(...p)<1.65){mask[j]=1;maskCount++;}}
 const result=analyzeImpact(frame,before,before,mask,H,maskCount),diff=result.diff,tipPrior=realTipFallback(e.calibration,frame);
 const decode=k=>decodeDartAI(set[k][1],set[k][0],set[k][2]);
 const acceptedMarkers=decode('pre').tips.filter(p=>p.confidence>=.5).map(p=>p.point);
 const pose={dx:0,dy:0,quality:1},stream={},mode='ready',baseline=before,emptyFrame=before,game={matchId:1,turn:[]},gameEpoch=0,tipDirection=null;
 const repointIndex=null,candidate=null,manual=false,awaitEmpty=false,awaitClear=false,poseLost=false,allowAction=()=>true,$=()=>({open:false}),setMessage=()=>{},dartAI={state:'ready'},lastShift=pose,calibrationPrecise=true;
 let aiPending=false,aiLast=0,aiRetryAfter=0,output=null,detailUsed=false;
 const inferWithDeadline=async (f,inv,crop)=>{
  const k=['board','wide','tight'].find(k=>['x','y','size'].every(axis=>Math.abs(crop[axis]-set[k][0][axis])<.1));
  if(!k)throw Error('Missing matching crop for replay');
  return decode(k);
 };
 const inferDetail=async ()=>{detailUsed=useDetail;return useDetail?decode('hi'):null;};
 const record=(d,p)=>{output=p;return false},autoRecord=f=>output=f.point,propose=p=>output=p;
 `+score+`
 await scoreWithAI(frame,frame,pose,diff,result,true,null,{raw:frame,pose,frameId:1});
 if(dartAI.error)throw Error(dartAI.error);
 const label=p=>p?scorePoint(transform(H,p)).label:null;
 return {detailUsed,actual:e.score,first:label(output),proposals:['board','wide','tight','hi'].map(k=>decode(k).tips.slice(0,4).map(t=>[label(t.point),Math.round(100*t.confidence),Math.round(Math.min(999,...acceptedMarkers.map(p=>Math.hypot((t.point[0]-p[0])*w,(t.point[1]-p[1])*h))))]))};
}`)();
const py=`import sys,json,base64,io,struct
from PIL import Image
rows=json.load(open(sys.argv[1]))['examples']
for e in sorted(rows,key=lambda x:x['time']):
 if not e.get('score') or e.get('source')=='automatique non vérifié': continue
 pics=[]
 for k in ('before','after'):
  im=Image.open(io.BytesIO(base64.b64decode(e[k].split(',')[-1]))).convert('RGBA')
  pics.append(im)
 if pics[0].size!=pics[1].size: continue
 meta={k:v for k,v in e.items() if k not in ('before','after','id')}
 meta['w'],meta['h']=pics[0].size
 b=json.dumps(meta).encode()
 sys.stdout.buffer.write(struct.pack('<I',len(b))+b+pics[0].tobytes()+pics[1].tobytes())
`;
const data=spawnSync('python3',['-c',py,input],{maxBuffer:300*1024*1024});if(data.status!==0)throw Error(data.stderr.toString());
const rows=[];let i=0;
while(i<data.stdout.length){const n=data.stdout.readUInt32LE(i);i+=4;const e=JSON.parse(data.stdout.subarray(i,i+n));i+=n;const {w,h}=e,bytes=w*h*4;
 const frame=()=>{const out={width:w,height:h,data:new Uint8ClampedArray(data.stdout.subarray(i,i+bytes))};i+=bytes;return out;};

 const before=frame(),after=frame();
 rows.push(await exec(before,after,e,sets[rows.length],useDetail));
}
if(rows.length!==sets.length)throw Error('Different cache size');
if(process.argv.includes('--details'))console.log(JSON.stringify(rows));
else console.log({n:rows.length,detail:rows.filter(r=>r.detailUsed).length,correct:rows.filter(r=>r.first===r.actual).length,missing:rows.filter(r=>!r.first).length});
