"""Fit review-only candidate ranking on replay features, never the TFLite model.
Usage: python scripts/train-ranker.py /tmp/features.json
Runs five chronological block folds. Scores are weak labels: multiple points
inside the same scoring zone are equally positive. No image is embedded.
"""
import json, sys
import numpy as np
from sklearn.linear_model import LogisticRegression

rows = json.load(open(sys.argv[1]))
rows.sort(key=lambda r:r["time"])
def fit(rows):
    x,y,weight=[],[],[]
    for r in rows:
        pos=[np.array(p["features"]) for p in r["pool"] if p["label"]==r["score"]]
        neg=[np.array(p["features"]) for p in r["pool"] if p["label"]!=r["score"]]
        if not pos or not neg: continue
        for a in pos:
            for b in neg:
                x.extend([a-b,b-a]);y.extend([1,0])
                weight.extend([1/(2*len(pos)*len(neg))]*2)
    return LogisticRegression(C=3,fit_intercept=False).fit(x,y,sample_weight=weight).coef_[0]

def predict(row,w):
    if row["protected"] or not row["pool"]: return row["geometry"]
    return max(row["pool"],key=lambda p: np.dot(p["features"],w))["label"]

folds=np.array_split(np.arange(len(rows)),5)
cv=0
for block in folds:
    train=[r for i,r in enumerate(rows) if i not in block]
    w=fit(train)
    cv+=sum(predict(rows[i],w)==rows[i]["score"] for i in block)
w=fit(rows)
print(json.dumps({"examples":len(rows),"block_cv_correct":cv,"fit_correct":sum(predict(r,w)==r["score"] for r in rows),"weights":w.tolist()}))
