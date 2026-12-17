"""Generate compact offline model outputs privately for replay-hybrid.mjs.
Usage: python scripts/replay-tensors.py export.json models_dir /tmp/results.json
No score, photos or labels written to the cache. Use only in private scratch.
"""
from pathlib import Path
import numpy as np,sys,json,math
from PIL import Image
from ai_edge_litert.interpreter import Interpreter
# Reuse input decoding and the same projective transform as benchmark-neural.
from replay_common import homography, project, image
rows=sorted([r for r in json.load(open(sys.argv[1]))['examples'] if r.get('score') and r.get('source')!='automatique non vérifié'],key=lambda r:r['time'])
cache=[{} for _ in rows]
for s in (960,1280):
 m=Interpreter(model_path=str(Path(sys.argv[2])/f's_{s}.tflite'),num_threads=4)
 m.allocate_tensors()
 for i,r in enumerate(rows):
  before,after=image(r,'before'),image(r,'after');w,h=after.size
  H=homography(r['calibration'],[[0,-1],[1,0],[0,1],[-1,0]])
  angles=np.arange(48)*math.pi/24;rim=project(np.linalg.inv(H),np.c_[np.sin(angles),np.cos(angles)])*[w,h]
  lo=rim.min(0);hi=rim.max(0);cx,cy=(lo+hi)/2;span=max(hi-lo)
  for factor in ([1.31,0,1.12] if s==960 else [1.31]):
   z=span*factor or max(w,h);x=(cx if factor else w/2)-z/2;y=(cy if factor else h/2)-z/2
   for mode,im in [('pre',before),('post',after)]:
    if mode=='pre' and (s!=960 or factor!=1.31):continue
    a=np.asarray(im.transform((s,s),Image.Transform.EXTENT,(x,y,x+z,y+z),resample=Image.Resampling.BILINEAR,fillcolor=(119,119,119)),dtype=np.float32).transpose(2,0,1)[None]/255
    m.set_tensor(m.get_input_details()[0]['index'],a);m.invoke()
    outputs={v['shape'][-2]:m.get_tensor(v['index'])[0] for v in m.get_output_details()}
    single,multi=outputs[10],outputs[3]
    # Keep every above-floor tip and each landmark argmax for JS decoding.
    single=single[:,np.unique(single[:8].argmax(1))]
    multi=multi[:,np.unique(np.r_[np.where(multi[0]>=.1)[0],multi[0].argmax()])]
    key='pre' if mode=='pre' else ('hi' if s==1280 else {1.31:'board',0:'wide',1.12:'tight'}[factor])
    cache[i][key]=[dict(x=x,y=y,size=z,w=w,h=h),[dict(data=t.flatten().tolist(),shape=list(t.shape)) for t in (single,multi)],s]
 print('Done',s,flush=True)
 Path(sys.argv[3]).write_text(json.dumps(cache))
