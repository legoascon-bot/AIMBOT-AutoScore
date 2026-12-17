"""Offline, private paired-image test of the two original InstaDarts models.
Usage: python scripts/benchmark-neural.py EXPORT.json MODEL_DIR
Install ai-edge-litert, numpy, Pillow locally. No image is transmitted.
This is a proposal benchmark, not full live pipeline accuracy: images are JPEG
pairs, without camera pose history or the original empty-board reference.
"""
import json, math, sys, time
from pathlib import Path
import numpy as np
from PIL import Image
from ai_edge_litert.interpreter import Interpreter
SECTORS=[20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5]
from replay_common import homography, project, image
def label(p):
    x,y=p;r=np.hypot(x,y)
    if r>1:return 'Miss'
    if r<=6.35/170:return 'Bull'
    if r<=15.9/170:return '25'
    n=SECTORS[int((math.atan2(x,-y)+math.pi*2+math.pi/20)%(math.pi*2)/(math.pi/10))]
    return ('D' if r>=162/170 else 'T' if 99/170<=r<=107/170 else '')+str(n)
def infer(m,im,crop,s):
    x,y,z=crop
    a=np.asarray(im.transform((s,s),Image.Transform.EXTENT,(x,y,x+z,y+z),resample=Image.Resampling.BILINEAR,fillcolor=(119,119,119)),dtype=np.float32).transpose(2,0,1)[None]/255
    m.set_tensor(m.get_input_details()[0]['index'],a);m.invoke()
    outputs=[m.get_tensor(v['index'])[0] for v in m.get_output_details()]
    t=next(t for t in outputs if t.shape[0]==3)
    p=t[:,t[0]>=.12].T
    if not len(p):return []
    if np.max(np.abs(p[:,1:]))>2:p[:,1:]/=s
    p[:,1:]=p[:,1:]*z+[x,y]
    out=[]
    for c,u,v in sorted(p.tolist(),reverse=True):
        if 0<=u<im.width and 0<=v<im.height and all(np.hypot(u-x,v-y)>=max(3,z*.009) for _,x,y in out):
            out.append((c,u,v))
        if len(out)==12:break
    return out
def candidates(before,after,old,new,H):
    w,h=after.size;unit=max(.8,max(w,h)/430)
    diff=np.abs(np.asarray(after,dtype=np.int16)-np.asarray(before,dtype=np.int16)).mean(2)
    result=[]
    for c,x,y in new:
        if c<.35:continue
        point=np.array([x/w,y/h]);q=project(H,[point])[0];score=label(q)
        if score=='Miss' or any(np.hypot(x-u,y-v)<unit*3.4 for _,u,v in old):continue
        rad=round(unit*8);left=max(0,round(x)-rad);right=min(w,round(x)+rad+1);top=max(0,round(y)-rad);bottom=min(h,round(y)+rad+1)
        yy,xx=np.mgrid[top:bottom,left:right];dist=np.hypot(xx-x,yy-y);ch=(diff[top:bottom,left:right]>20)&(dist<=rad)
        if ch.sum()<max(3,round(unit*2)) or np.min(dist[ch])>unit*5:continue
        rank=c+min(.1,ch.sum()/(unit*unit*160))
        result.append((rank,score,point.tolist()))
    return sorted(result,reverse=True)
rows=json.load(open(sys.argv[1]))['examples']
rows=[r for r in rows if r.get('score') and r.get('source')!='automatique non vérifié']
o={};predictions={}
crop_sweep='--sweep' in sys.argv
compare='--compare' in sys.argv
for s in ((960,) if crop_sweep or compare else (960,1280)):
    m=Interpreter(model_path=str(Path(sys.argv[2])/f's_{s}.tflite'),num_threads=4);m.allocate_tensors()
    keys=('board','full','tight105','tight112','tight120','wide145','square','combined') if crop_sweep else ('board','full','tight120','square','combined','board+square','board+tight120') if compare else ('board','full','combined')
    stats={k:[0,0,0] for k in keys};start=time.monotonic()
    for i,r in enumerate(rows):
        before,after=image(r,'before'),image(r,'after');w,h=after.size
        H=homography(r['calibration'],[[0,-1],[1,0],[0,1],[-1,0]])
        angles=np.arange(48)*math.pi/24;rim=project(np.linalg.inv(H),np.c_[np.sin(angles),np.cos(angles)])*[w,h]
        lo=rim.min(0);hi=rim.max(0);cx,cy=(lo+hi)/2;span=max(hi-lo)*1.31
        crops={'board':(cx-span/2,cy-span/2,span),'full':((w-max(w,h))/2,(h-max(w,h))/2,max(w,h))}
        if crop_sweep or compare:
            for k,f in [('tight105',1.05),('tight112',1.12),('tight120',1.20),('wide145',1.45)]:
                if compare and k!='tight120':continue
                z=span/1.31*f;crops[k]=(cx-z/2,cy-z/2,z)
            z=min(w,h);crops['square']=((w-z)/2,(h-z)/2,z)
        proposals={}
        for k,crop in crops.items():
            a=infer(m,before,crop,s);b=infer(m,after,crop,s)
            proposals[k]=candidates(before,after,a,b,H)
        proposals['combined']=sorted(sum(proposals.values(),[]),reverse=True)
        if compare:
            for k in ('square','tight120'):
                proposals['board+'+k]=sorted(proposals['board']+proposals[k],reverse=True)
        for k,p in proposals.items():
            stats[k][0]+=bool(p)
            stats[k][1]+=bool(p and p[0][1]==r['score'])
            stats[k][2]+=any(x[1]==r['score'] for x in p[:3])
        predictions[(s,i)]=proposals['combined']
    o[str(s)]={'n':len(rows),'seconds':round(time.monotonic()-start,1),'formats':{k:dict(zip(['proposed','correct_top','correct_top3'],v)) for k,v in stats.items()}}
    print(json.dumps({str(s):o[str(s)]}),flush=True)
# Union across resolutions, not a statistically independent validation set.
for name in ([] if crop_sweep or compare else ['combined']):
    v=[sorted(predictions[(960,i)]+predictions[(1280,i)],reverse=True) for i in range(len(rows))]
    print(json.dumps({'both_sizes':{'n':len(rows),'proposed':sum(bool(p) for p in v),'correct_top':sum(bool(p and p[0][1]==r['score']) for p,r in zip(v,rows)),'correct_top3':sum(any(x[1]==r['score'] for x in p[:3]) for p,r in zip(v,rows))}}),flush=True)
