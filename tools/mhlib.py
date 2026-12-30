import numpy as np, json, os
R=os.environ.get('MH_DATA','makehuman/data').rstrip('/')+'/'
def load():
    V=[];UV=[];F=[];FT=[];G=[];g=None
    for l in open(R+'3dobjs/base.obj'):
        p=l.split()
        if not p: continue
        if p[0]=='v': V.append([float(x) for x in p[1:4]])
        elif p[0]=='vt': UV.append([float(x) for x in p[1:3]])
        elif p[0]=='g': g=p[1]
        elif p[0]=='f':
            a=[q.split('/') for q in p[1:]]
            F.append([int(q[0])-1 for q in a]);FT.append([int(q[1])-1 if len(q)>1 and q[1] else 0 for q in a]);G.append(g)
    return np.array(V),np.array(UV),F,FT,np.array(G)
def tgt(name):
    p=R+'targets/'+name+'.target'
    i=[];d=[]
    for l in open(p):
        if l.startswith('#') or not l.strip(): continue
        q=l.split();i.append(int(q[0]));d.append([float(x) for x in q[1:4]])
    return np.array(i),np.array(d)
def morph(V,spec):
    V=V.copy()
    for n,w in spec.items():
        i,d=tgt(n)
        if len(i): V[i]+=d*w
    return V
