"""Train a small symmetric logistic model on simulated dart silhouettes.
This is a geometry prior, not a model validated on photographed darts."""
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import train_test_split
from pathlib import Path
rng=np.random.default_rng(501)
X=[];Y=[]
for i in range(2200):
    length=rng.uniform(24,128); shaft=rng.uniform(.65,3.8); flight=rng.uniform(2.5,15)
    taper=rng.uniform(.10,.30); flightstart=rng.uniform(.57,.84)
    t=np.arange(0,length+1); rel=t/length
    # Shaft, barrel, taper to tip, then a flight whose projection varies.
    width=np.where(rel<taper,np.maximum(.35,shaft*rel/taper),shaft)
    width=np.where((rel>.17)&(rel<.43),width*rng.uniform(1,1.9),width)
    v=np.clip((rel-flightstart)/(1-flightstart),0,1)
    width=np.where(rel>flightstart,np.maximum(shaft,flight*(.22+.78*np.sin(v*np.pi*.8))),width)
    pts=[]
    for a,b in zip(t,width):
        for y in range(int(-np.ceil(b)),int(np.ceil(b))+1):
            if abs(y)<=b+.4 and rng.random()>rng.uniform(.02,.23):
                pts.append([a+rng.normal(0,.35),y+rng.normal(0,.3)])
    if len(pts)<20:continue
    q=np.array(pts);q-=q.mean(axis=0)
    # Simulate lateral projection, slanted flights, camera roll and pixel loss.
    q[:,0]+=q[:,1]*rng.uniform(-.42,.42)
    cov=q.T@q;_,vec=np.linalg.eigh(cov);axis=vec[:,-1];axis*=np.sign(axis[0])
    ts=q@axis;ls=q@np.array([-axis[1],axis[0]])
    lo,hi=np.quantile(ts,[.008,.992]);span=hi-lo
    a=ls[ts<lo+span*.24];b=ls[ts>hi-span*.24]
    f=np.array([np.log((b.std()+.5)/(a.std()+.5)),np.log((len(b)/max(1,span*.24)+.5)/(len(a)/max(1,span*.24)+.5))])
    X.extend([f,-f]);Y.extend([1,0])
xtr,xte,ytr,yte=train_test_split(np.array(X),Y,test_size=.22,random_state=501)
m=LogisticRegression(fit_intercept=False,C=0.25).fit(xtr,ytr)
print('Synthetic held-out accuracy:',m.score(xte,yte),'weights:',m.coef_[0])
weights=', '.join(f'{v:.8f}' for v in m.coef_[0])
Path('web/tip-model.js').write_text("""'use strict';
// A symmetric logistic classifier fitted to simulated dart silhouettes.
// Returns probability that end A is the tip. Used only as a prior.
const TIP_WEIGHTS=[%s];
function tipProbability(a,b){
 const width=Math.log((b.width+.5)/(a.width+.5)),density=Math.log((b.density+.5)/(a.density+.5));
 return 1/(1+Math.exp(-(TIP_WEIGHTS[0]*width+TIP_WEIGHTS[1]*density)));
}
"""%weights)
