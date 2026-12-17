"""Offline camera geometry and JPEG input shared by the private replay tools."""
import io, base64
import numpy as np
from PIL import Image
def homography(src,dst):
    a=[];b=[]
    for (x,y),(u,v) in zip(src,dst):
        a.extend([[x,y,1,0,0,0,-u*x,-u*y],[0,0,0,x,y,1,-v*x,-v*y]]);b.extend([u,v])
    return np.append(np.linalg.solve(a,b),1).reshape(3,3)
def project(h,points):
    p=np.c_[points,np.ones(len(points))]@h.T
    return p[:,:2]/p[:,2,None]
def image(r,k):
    return Image.open(io.BytesIO(base64.b64decode(r[k].split(',')[-1]))).convert('RGB')
