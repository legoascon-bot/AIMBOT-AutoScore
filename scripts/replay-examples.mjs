// Offline replay of private exported image pairs. Requires Python + Pillow.
// No examples are shipped or uploaded; only aggregate metrics are printed.
// Usage: node scripts/replay-examples.mjs /path/export.json /tmp/features.json
import fs from 'node:fs';import vm from 'node:vm';import {spawnSync} from 'node:child_process';
const input=process.argv[2];if(!input)throw Error('Provide training export path');
const ctx=vm.createContext({console});
let code=['geometry.js','tip-model.js','palette.js','vision.js','wires.js','impact.js','point-tip.js','learned-ranker.js','adaptive.js'].map(x=>fs.readFileSync('web/'+x,'utf8')).join('\n');
code=code.replace('return {...top,choices,margin:','return {...top,choices,pool,margin:');
vm.runInContext(code+'\nthis.x={homography,CARDINALS,transform,scorePoint,analyzeImpact,realTipFallback,estimateSteelTip,rankImpactCandidates,mergeLearnedImpact};',ctx);
const {homography,CARDINALS,transform,scorePoint,analyzeImpact,realTipFallback,estimateSteelTip,rankImpactCandidates,mergeLearnedImpact}=ctx.x;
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
 const before=frame(),after=frame(),H=homography(e.calibration,CARDINALS);if(!H)continue;
 if(e.wireWarp)H.wireWarp=e.wireWarp;
 const mask=new Uint8Array(w*h),coarse=H.slice();let count=0;for(let j=0;j<mask.length;j++){let p=transform(coarse,[j%w/w,(j/w|0)/h]);if(p&&Math.hypot(...p)<1.65){mask[j]=1;count++;}}
 // The export does not retain the original empty reference or multiple frames.
 // The before image is used as reference, so this is not a live accuracy test.
 const result=analyzeImpact(after,before,before,mask,H,count),prior=realTipFallback(e.calibration,after);
 const original=estimateSteelTip(result.found,after,before,H,prior),ranked=rankImpactCandidates(result,after,before,H,prior),found=mergeLearnedImpact(original,ranked,result,H,after);
 const label=f=>f?scorePoint(transform(H,f.point)).label:null;
 rows.push({time:e.time,score:e.score,geometry:label(original),ranked:label(found),point:e.point?true:false,pool:(ranked?.pool||[]).map(p=>({label:p.score.label,features:p.features})),protected:!!(original?.verified&&original.tipVisible&&!original.temporalConflict)});
}
const ok=k=>rows.filter(r=>r[k]===r.score).length;
console.log(JSON.stringify({examples:rows.length,exact:rows.filter(r=>r.point).length,geometryCorrect:ok('geometry'),rankedCorrect:ok('ranked'),candidateCoverage:rows.filter(r=>r.pool.some(p=>p.label===r.score)).length}));
if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(rows));
