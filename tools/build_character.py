"""Membangun karakter upacara dari basis MakeHuman (CC0) -> GLB. Pakai: python build_char.py <m|f|madult> <keluaran.glb>
Butuh: pip install bpy numpy pillow, dan variabel MH_DATA = folder makehuman/data dari github.com/makehumancommunity/makehuman"""
import sys, json, math, numpy as np, bpy, bmesh
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mhlib import *
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image, ImageFilter, ImageDraw
kind, out = sys.argv[1], sys.argv[2]
FEM = kind.startswith('f'); ADULT = kind.endswith('adult')
S = 'female' if FEM else 'male'
yo = 1.0 if ADULT else 0.72; ch = 1 - yo
V, UV, F, FT, G = load()
spec = {}
for age, w in (('young', yo), ('child', ch)):
    if w <= 0: continue
    a, b = (0.8, 0.2)
    spec[f'macrodetails/asian-{S}-{age}'] = w * 1.0
    mm = 'averagemuscle'
    spec[f'macrodetails/universal-{S}-{age}-{mm}-averageweight'] = w * (0.75 if not ADULT else 0.7)
    spec[f'macrodetails/universal-{S}-{age}-{mm}-' + ('minweight' if not ADULT else 'maxweight')] = w * (0.25 if not ADULT else 0.3)
    spec[f'macrodetails/proportions/{S}-{age}-{mm}-averageweight-idealproportions'] = w * 0.6
V = morph(V, spec)
rig = json.load(open(R + 'rigs/default.mhskel')); W = json.load(open(R + 'rigs/default_weights.mhw'))['weights']
J = {k: V[v].mean(0) for k, v in rig['joints'].items()}
ground = V[np.unique([v for f, g in zip(F, G) if g == 'body' for v in f])][:, 1].min()
sc = 0.1
V = (V - [0, ground, 0]) * sc; J = {k: (p - [0, ground, 0]) * sc for k, p in J.items()}
def bh(b): return J[rig['bones'][b]['head']]
def bt(b): return J[rig['bones'][b]['tail']]
# ---------- kerangka ringkas ----------
BONES = [('hips', None, bh('root')), ('spine', 'hips', bh('spine04')), ('chest', 'spine', bh('spine02')), ('neck', 'chest', bh('neck01')), ('head', 'neck', bh('head'))]
for s, n in (('L', '.L'), ('R', '.R')):
    BONES += [('clav' + s, 'chest', bh('clavicle' + n)), ('uarm' + s, 'clav' + s, bh('upperarm01' + n)), ('farm' + s, 'uarm' + s, bh('lowerarm01' + n)), ('hand' + s, 'farm' + s, bh('wrist' + n)),
              ('thigh' + s, 'hips', bh('upperleg01' + n)), ('shin' + s, 'thigh' + s, bh('lowerleg01' + n)), ('foot' + s, 'shin' + s, bh('foot' + n))]
BN = [b[0] for b in BONES]; BP = {b[0]: b[2] for b in BONES}
def group(b):
    s = b[-1] if b[-2:] in ('.L', '.R') else ''
    q = b.lower()
    if q.startswith(('root', 'pelvis', 'spine05')): return 'hips'
    if q.startswith(('spine04', 'spine03')): return 'spine'
    if q.startswith(('spine', 'breast')): return 'chest'
    if q.startswith('neck'): return 'neck'
    if q.startswith(('clavicle', 'shoulder')): return 'clav' + s
    if q.startswith('upperarm'): return 'uarm' + s
    if q.startswith('lowerarm'): return 'farm' + s
    if q.startswith(('wrist', 'finger', 'metacarpal')): return 'hand' + s
    if q.startswith('upperleg'): return 'thigh' + s
    if q.startswith('lowerleg'): return 'shin' + s
    if q.startswith(('foot', 'toe')): return 'foot' + s
    return 'head'
WM = np.zeros((len(V), len(BN)))
for b, l in W.items():
    k = BN.index(group(b))
    for v, w in l: WM[v, k] += w
z = WM.sum(1) == 0
gi = {g: np.unique([v for f, gg in zip(F, G) if gg == g for v in f]) for g in set(G)}
WM = WM / np.maximum(WM.sum(1, keepdims=True), 1e-9)
bodyv = gi['body']
from mathutils.kdtree import KDTree
kd = KDTree(len(bodyv))
for i in bodyv: kd.insert(V[i], int(i))
kd.balance()
def near_w(P, k=6):
    r = np.zeros((len(P), len(BN)))
    for i, p in enumerate(P):
        for co, ix, d in kd.find_n(p, k): r[i] += WM[ix] / (d + 1e-3)
    return r / r.sum(1, keepdims=True)
for i in np.where(z)[0]: WM[i] = near_w(V[i:i + 1], 3)[0]
def normals(P, faces):
    N = np.zeros_like(P)
    for f in faces:
        a = P[f]; n = np.cross(a[2] - a[0], a[-1] - a[1]) if len(f) > 3 else np.cross(a[1] - a[0], a[2] - a[0])
        for v in f: N[v] += n
    return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
def smooth(P, faces, it, lam=0.5, fix=None):
    n = len(P); E = set()
    for f in faces:
        for a, b in zip(f, f[1:] + f[:1]): E.add((a, b)); E.add((b, a))
    E = np.array(list(E)); P = P.copy(); deg = np.bincount(E[:, 0], minlength=n)
    for _ in range(it):
        s = np.zeros_like(P); np.add.at(s, E[:, 0], P[E[:, 1]])
        q = np.where(deg[:, None] > 0, s / np.maximum(deg, 1)[:, None], P)
        d = (q - P) * lam
        if fix is not None: d *= (1 - fix)[:, None]
        P += d
    return P
def sel(g, pred): return [(f, t) for f, t, gg in zip(F, FT, G) if gg == g and pred(np.array(f))]
def compact(P, fts, uv=None, w=None):
    faces = [list(f) for f, _ in fts]; used = np.unique(np.concatenate([np.array(f) for f in faces])); m = -np.ones(len(P), int); m[used] = np.arange(len(used))
    return P[used], [[int(m[v]) for v in f] for f in faces], used
yk = BP['thighL'][1]; belt = BP['hips'][1] + (0.075 if FEM else 0.055)
headc = V[[i for i in bodyv if WM[i, BN.index('head')] > .8]]
top = headc[:, 1].max(); eyeL = V[gi['helper-l-eye']].mean(0); eyeR = V[gi['helper-r-eye']].mean(0); eyey = eyeL[1]
hx = (headc[:, 0].max() + headc[:, 0].min()) / 2; hz = (headc[:, 2].max() + headc[:, 2].min()) / 2
print(kind, 'tinggi', round(top, 3), 'eye', eyeL, 'belt', belt)
parts = {}  # name -> dict(P, faces, uv(per loop), w)
def armt(p, s):
    a, b = BP['uarm' + s], BP['farm' + s]; d = b - a; return float(np.dot(p - a, d) / np.dot(d, d))
def side(p): return 'L' if p[0] > 0 else 'R'
idx = {b: i for i, b in enumerate(BN)}
armw = lambda v: WM[v, idx['uarmL']] + WM[v, idx['uarmR']] + WM[v, idx['farmL']] + WM[v, idx['farmR']] + WM[v, idx['handL']] + WM[v, idx['handR']]
SLEEVE = 0.80 if not ADULT else 0.86
# ---- kulit terlihat ----
def vis(f):
    p = V[f].mean(0); aw = armw(f).mean()
    if FEM and aw > .5: return WM[f, idx['handL']].mean() + WM[f, idx['handR']].mean() > .12
    if aw > .5: return armt(p, side(p)) > SLEEVE - .32
    return p[1] > BP['neck'][1] - .055
def visF(f):
    p = V[f].mean(0); aw = armw(f).mean()
    if aw > .5: return armt(p, side(p)) > SLEEVE - .32
    return p[1] > BP['neck'][1] - .055
bf = sel('body', vis)
P, faces, used = compact(V, bf)
parts['skin'] = dict(P=P, faces=faces, uv=[[UV[t] for t in ft] for _, ft in bf], w=WM[used], src=used)
# ---- mata ----
ef = [(f, t) for f, t, g in zip(F, FT, G) if g in ('helper-l-eye', 'helper-r-eye')]
P, faces, used = compact(V, ef); uv = []
er = (V[gi['helper-l-eye']][:, 0].max() - V[gi['helper-l-eye']][:, 0].min()) / 2
for f in faces:
    c = eyeL if P[f].mean(0)[0] > 0 else eyeR
    uv.append([[.5 + (P[v][0] - c[0]) / er * .5, .5 + (P[v][1] - c[1]) / er * .5] if P[v][2] > c[2] - .002 else [.02, .02] for v in f])
w = np.zeros((len(P), len(BN))); w[:, idx['head']] = 1
parts['eyes'] = dict(P=P, faces=faces, uv=uv, w=w)
# ---- kemeja (dari helper-tights, dihaluskan lalu dikembangkan) ----
TF = [f for f, g in zip(F, G) if g == 'helper-tights']
T = smooth(V, TF, 6 if not FEM else 5, .5)
NT = normals(T, TF)
def cloth(pred, off, extra=0):
    fs = sel('helper-tights', pred); P, faces, used = compact(T, fs)
    n = NT[used]; o = np.array([off(T[v], v) for v in used]); return P + n * o[:, None], faces, used
def shirtpred(f):
    p = T[f].mean(0); aw = armw(f).mean()
    if FEM and aw > .5: return WM[f, idx['handL']].mean() + WM[f, idx['handR']].mean() < .45
    if aw > .5: return armt(p, side(p)) < SLEEVE
    return p[1] > belt - .002 and p[1] < BP['neck'][1] + .012 
def shirtoff(p, v):
    aw = armw(v); 
    if aw > .5:
        t = armt(p, side(p)); return .010 + .013 * np.clip(t, 0, 1) - (.012 * np.clip((t - 1.5) / .4, 0, 1) if FEM else 0)
    k = np.clip((p[1] - belt) / .12, 0, 1); return .008 + .009 * math.sin(k * math.pi / 2) * (1 if p[1] < BP['neck'][1] - .08 else .55)
P, faces, used = cloth(shirtpred, shirtoff)
if ADULT or True:  # kain jatuh longgar di atas sabuk
    for i, p in enumerate(P):
        d = p[1] - belt
        if armw(used[i]) < .5 and 0 < d < .13:
            b = math.exp(-((d - .035) / .035) ** 2) * .009; r = np.array([p[0], 0, p[2] - BP['hips'][2]]); r /= np.linalg.norm(r) + 1e-9; P[i] = p + r * b
ymin, ymax = belt - .03, BP['neck'][1] + .04; xw = .30
def planar(P, faces):
    N = normals(P, faces); r = []
    for f in faces:
        nz = N[f].mean(0)[2]; r.append([[(.25 if nz >= 0 else .75) + np.clip(P[v][0] / xw, -1, 1) * .245 * (1 if nz >= 0 else -1), np.clip((P[v][1] - ymin) / (ymax - ymin), 0, 1)] for v in f])
    return r
parts['shirt'] = dict(P=P, faces=faces, uv=planar(P, faces), w=WM[used])
def ring(y, src, pad, n=40, cx=0, cz=None):
    pts = src[(abs(src[:, 1] - y) < .03)]; cz = pts[:, 2].mean() if cz is None else cz; r = []
    for k in range(n):
        a = 2 * math.pi * k / n; d = np.array([math.sin(a), math.cos(a)]); r.append(max((pts[:, [0, 2]] - [cx, cz]) @ d) if len(pts) else .1)
    r = np.array(r)
    for _ in range(3): r = (np.roll(r, 1) + r * 2 + np.roll(r, -1)) / 4
    return np.array([[cx + math.sin(2 * math.pi * k / n) * (r[k] + pad), y, cz + math.cos(2 * math.pi * k / n) * (r[k] + pad)] for k in range(n)])
def strip(rings, close=True):
    n = len(rings[0]); P = np.concatenate(rings); fs = []; uv = []
    for a in range(len(rings) - 1):
        for k in range(n if close else n - 1):
            k2 = (k + 1) % n; fs.append([a * n + k, a * n + k2, (a + 1) * n + k2, (a + 1) * n + k]); u, u2 = k / n * 4, (k + 1) / n * 4
            uv.append([[u, a / len(rings)], [u2, a / len(rings)], [u2, (a + 1) / len(rings)], [u, (a + 1) / len(rings)]])
    return P, fs, uv
torso = P[[i for i, u in enumerate(used) if armw(u) < .3]]
# ---- celana / rok ----
if not FEM:
    def pantpred(f):
        p = T[f].mean(0); return armw(f).mean() < .3 and p[1] < belt + .012 and p[1] > BP['footL'][1] - .035
    kn = BP['shinL'][1]
    def pantoff(p, v):
        if p[1] > yk: return .009
        return .013 + .012 * np.clip((yk - p[1]) / (yk - kn), 0, 1) + .006 * np.clip((kn - p[1]) / kn, 0, 1)
    P2, f2, u2 = cloth(pantpred, pantoff)
    P2 = smooth(P2, f2, 3, .4)
    cnt = {}
    for f in f2:
        for a, b in zip(f, f[1:] + f[:1]): cnt[(min(a, b), max(a, b))] = cnt.get((min(a, b), max(a, b)), 0) + 1
    bd = {v for e, c in cnt.items() if c == 1 for v in e}
    for v in bd:
        if P2[v][1] < kn: P2[v][1] = BP['footL'][1] - .03
        else: P2[v][1] = belt + .010
    uv2 = [[[P2[v][0] * 4 + P2[v][2] * 4, P2[v][1] * 4] for v in f] for f in f2]
    parts['bottom'] = dict(P=P2, faces=f2, uv=uv2, w=WM[u2])
else:
    rows = []; ys = np.linspace(belt + .015, BP['footL'][1] + .05, 14); legs = T[[i for i in np.unique(np.concatenate(TF)) if armw(i) < .3]]; prev = None
    for y in ys:
        q = ring(y, legs, .012, 56, cz=BP['hips'][2]); c = np.array([0, y, BP['hips'][2]]); r = np.linalg.norm(q - c, axis=1); t = (belt - y) / belt
        if prev is not None: r = np.maximum(r, prev * (1.0 + .012))
        prev = r.copy(); a = np.arange(56) / 56 * 2 * math.pi
        r2 = r * (1 + .035 * np.clip(t * 1.8, 0, 1) * np.sign(np.sin(a * 14)) * abs(np.sin(a * 14)) ** .5)
        rows.append(np.stack([np.sin(a) * r2, np.full(56, y), c[2] + np.cos(a) * r2], 1))
    P2, f2, uv2 = strip(rows); f2 = [f[::-1] for f in f2]; uv2 = [u[::-1] for u in uv2]
    w = np.zeros((len(P2), len(BN)))
    for i, p in enumerate(P2):
        k = np.clip((yk + .05 - p[1]) / .35, 0, 1); lr = np.clip(.5 + p[0] / .16, 0, 1); w[i, idx['hips']] = 1 - k * .8; w[i, idx['thighL']] = k * .8 * lr; w[i, idx['thighR']] = k * .8 * (1 - lr)
    parts['bottom'] = dict(P=P2, faces=f2, uv=uv2, w=w)
# ---- sepatu + kaus kaki ----
def footpred(f): 
    p = V[f].mean(0); return p[1] < BP['footL'][1] + .02 and armw(f).mean() < .1
ff = sel('helper-tights', footpred); P3, f3, u3 = compact(V, ff); P3 = smooth(P3, f3, 4, .5); N3 = normals(P3, f3); P3 = P3 + N3 * .009
P3[:, 1] = np.maximum(P3[:, 1], .0); toe = P3[:, 2] > BP['footL'][2] + .05; P3[P3[:, 1] < .018, 1] = 0
parts['shoes'] = dict(P=P3, faces=f3, uv=[[[P3[v][0] * 6, P3[v][2] * 6] for v in f] for f in f3], w=WM[u3])
sf = sel('helper-tights', lambda f: armw(f).mean() < .1 and BP['footL'][1] - .03 < T[f].mean(0)[1] < BP['footL'][1] + .16)
P3, f3, u3 = compact(T, sf); parts['socks'] = dict(P=P3 + NT[u3] * .005, faces=f3, uv=[[[0, 0]] * len(f) for f in f3], w=WM[u3])
# ---- sabuk ----
if not FEM or True:
    rs = [ring(belt - .016, torso, .004), ring(belt - .016, torso, .008), ring(belt + .016, torso, .008), ring(belt + .016, torso, .004)]
    for r, y in zip(rs, (-.016, -.015, .015, .016)): r[:, 1] = belt + y
    Pb, fb, ub = strip(rs); fz = rs[1][0][2]
    n0 = len(Pb); bx = np.array([[x, belt + y, fz + zz] for zz in (.0, .005) for x, y in ((-.02, -.017), (.02, -.017), (.02, .017), (-.02, .017))])
    parts['belt'] = dict(P=Pb, faces=[f for f in fb], uv=ub, w=near_w(Pb))
    parts['buckle'] = dict(P=bx, faces=[[4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]], uv=[[[0, 0]] * 4] * 5, w=near_w(bx))
# ---- kerah ----
nb = BP['neck']; neckpts = V[[i for i in bodyv if abs(V[i, 0]) < .085 and nb[1] - .02 < V[i, 1] < nb[1] + .07 and armw(i) < .05 and WM[i, idx['head']] < .7]]
def nring(y, pad, tilt, n=36, gap=0):
    r = []
    q = neckpts[abs(neckpts[:, 1] - y) < .02]; cz = q[:, 2].mean()
    for k in range(n + 1):
        a = gap + (2 * math.pi - 2 * gap) * k / n; d = np.array([math.sin(a), math.cos(a)]); e = max((q[:, [0, 2]] - [0, cz]) @ d) + pad
        r.append([d[0] * e, y - tilt * (math.cos(a) * .5 + .5), cz + d[1] * e])
    r = np.array(r)
    for _ in range(6): r[1:-1] = (r[:-2] + 2 * r[1:-1] + r[2:]) / 4
    return r
if not FEM:
    y0 = nb[1] + .030
    rs = [nring(y0 - .035, .006, .034, gap=.12), nring(y0, .006, .036, gap=.16), nring(y0 + .002, .010, .037, gap=.16), nring(y0 - .022, .022, .048, gap=.10), nring(y0 - .034, .034, .056, gap=.20)]
    Pc, fc, uc = strip(rs, close=False); parts['collar'] = dict(P=Pc, faces=fc, uv=uc, w=near_w(Pc))
# ---- dasi ----
def front_z(x, y):
    q = torso[(abs(torso[:, 0] - x) < .03) & (abs(torso[:, 1] - y) < .025)]; return q[:, 2].max() if len(q) else None
if not FEM and not ADULT:
    y0 = nb[1] - .035; pr = [(0, .014, .014), (-.012, .017, .016), (-.026, .012, .010), (-.034, .013, .006), (-.12, .021, .005), (-.24, .030, .005), (-.262, .001, .005)]; Pt = []
    zc = None
    for dy, wd, dz in pr:
        y = y0 + dy; zf = front_z(0, y) or zc; zc = zf
        if dy > -.03: zf = max(zf, nring(nb[1] - .0, .012, 0)[0][2])
        Pt += [[-wd, y, zf + .003], [0, y, zf + .004 + dz], [wd, y, zf + .003]]
    Pt = np.array(Pt); ft = []; 
    for a in range(len(pr) - 1):
        for k in range(2): ft.append([a * 3 + k, (a + 1) * 3 + k, (a + 1) * 3 + k + 1, a * 3 + k + 1])
    w = np.zeros((len(Pt), len(BN)))
    for i, p in enumerate(Pt):
        k = np.clip((p[1] - BP['spine'][1]) / (BP['chest'][1] + .05 - BP['spine'][1]), 0, 1); w[i, idx['chest']] = k; w[i, idx['spine']] = 1 - k
    parts['tie'] = dict(P=Pt, faces=ft, uv=[[[Pt[v][0] * 10, Pt[v][1] * 10] for v in f] for f in ft], w=w)
# ---- rambut / peci / topi / kerudung ----
hb = np.zeros(len(BN)); hb[idx['head']] = 1
earY = eyey - .012; fz = headc[:, 2].max(); bz = headc[:, 2].min(); Hd = fz - bz
NB = normals(V, [f for f, g in zip(F, G) if g == 'body'])
def hairline(p):
    t = np.clip((p[2] - (bz + Hd * .42)) / (Hd * .42), 0, 1); s = np.clip((bz + Hd * .42 - p[2]) / (Hd * .4), 0, 1)
    return (eyey + .002) + t ** 1.6 * .066 - s * .055
if not FEM:
    hf = sel('body', lambda f: WM[f, idx['head']].mean() > .6 and V[f].mean(0)[1] > hairline(V[f].mean(0)) and not (abs(V[f].mean(0)[0]) > .069 and V[f].mean(0)[1] < eyey + .022 and abs(V[f].mean(0)[2] - (bz + Hd * .44)) < .035))
    Ph, fh, uh = compact(V, hf); Ph0 = smooth(Ph, fh, 4, .5); rng = np.random.default_rng(3); o = []
    for i, p in enumerate(Ph0):
        d = p[1] - hairline(p); k = np.clip(d / .035, 0, 1); o.append(.0015 + k * .013)
    Ph = Ph0 + NB[uh] * np.array(o)[:, None]
    uvh = [[[math.atan2(Ph[v][0], Ph[v][2] - hz) * 1.6, Ph[v][1] * 9] for v in f] for f in fh]
    for u in uvh:
        m = [q[0] for q in u]
        if max(m) - min(m) > 5:
            for q in u:
                if q[0] < 0: q[0] += 2 * math.pi * 1.6
    parts['hair'] = dict(P=Ph, faces=fh, uv=uvh, w=np.tile(hb, (len(Ph), 1)))
up = headc[headc[:, 1] > eyey + .045]
def hring(y, src, pad, n=40, tz=0):
    r = ring(y, src, pad, n, cz=hz); return r
if True:  # peci (songkok) hitam
    y1 = eyey + .040; base = hring(eyey + .058, up, .016 if not FEM else .02); rs = []
    H = .092 if not FEM else .088
    for t, sx, dy in ((0, 1.0, 0), (.02, 1.012, 0), (.5, .985, 0), (.96, .95, 0), (1.0, .925, .002)):
        q = base.copy(); c = np.array([0, 0, hz]); q[:, [0, 2]] = (q[:, [0, 2]] - c[[0, 2]]) * [sx, sx] + c[[0, 2]]
        q[:, 1] = y1 + t * H + dy + (1 - t) * 0.012 * np.cos(np.arange(40) / 40 * 2 * math.pi) * 1.0 + t * .006 * np.cos(np.arange(40) / 40 * 2 * math.pi); rs.append(q)
    q = rs[-1].copy(); q[:, [0, 2]] = (q[:, [0, 2]] - [0, hz]) * .5 + [0, hz]; q[:, 1] -= .003; rs.append(q); q = q.copy(); q[:, [0, 2]] = (q[:, [0, 2]] - [0, hz]) * .02 + [0, hz]; rs.append(q)
    Pp, fp, uvp = strip(rs); parts['peci'] = dict(P=Pp, faces=fp, uv=uvp, w=np.tile(hb, (len(Pp), 1)))
if True:  # topi sekolah
    y1 = eyey + .050; base = hring(eyey + .058, up, .017 if not FEM else .021); rs = []; a = np.arange(40) / 40 * 2 * math.pi
    CH = top + (.022 if not FEM else .026) - y1
    for t in (0, .15, .35, .55, .72, .86, .95, .995):
        k = math.sqrt(max(0, 1 - t ** 2.6)); q = base.copy(); q[:, [0, 2]] = (q[:, [0, 2]] - [0, hz]) * k + [0, hz]; q[:, 1] = y1 + t * CH + (1 - t) * .010 * np.cos(a); rs.append(q)
    Pq, fq, uq = strip(rs); parts['cap'] = dict(P=Pq, faces=fq, uv=uq, w=np.tile(hb, (len(Pq), 1)))
    n = 16; Pv = []; 
    for lay in (0, -.004):
        for j in range(5):
            s = j / 4
            for k in range(n + 1):
                an = (k / n - .5) * 2.1; ii = an / (2 * math.pi) * 40; i0 = int(math.floor(ii)); fr = ii - i0; b = base[i0 % 40] * (1 - fr) + base[(i0 + 1) % 40] * fr
                ext = .068 * math.cos(an / 2.1 * math.pi) ** .55 if abs(an) < 1.049 else 0
                Pv.append([b[0] * (1 + .05 * s), y1 + .010 * math.cos(an) - .016 * s - .012 * s * s * (1 if True else 0) - .012 * (abs(an) / 1.05) ** 2 * s + lay, b[2] + ext * s])
    Pv = np.array(Pv); fv = []; m = n + 1
    for lay in (0, 1):
        for j in range(4):
            for k in range(n):
                q = [lay * 5 * m + j * m + k, lay * 5 * m + (j + 1) * m + k, lay * 5 * m + (j + 1) * m + k + 1, lay * 5 * m + j * m + k + 1]; fv.append(q if lay == 0 else q[::-1])
    for k in range(n): fv.append([4 * m + k, 9 * m + k, 9 * m + k + 1, 4 * m + k + 1])
    parts['brim'] = dict(P=Pv, faces=fv, uv=[[[Pv[v][0] * 8, Pv[v][2] * 8] for v in f] for f in fv], w=np.tile(hb, (len(Pv), 1)))
if FEM:  # kerudung putih
    allv = np.concatenate([V[bodyv][[WM[i, idx['handL']] + WM[i, idx['handR']] + WM[i, idx['farmL']] + WM[i, idx['farmR']] < .1 for i in bodyv]], P]); allv = allv[allv[:, 1] > BP['chest'][1] - .02]
    n = 64; m = 34; ytop = top + .020; ybot = BP['chest'][1] + .045; cz0 = hz; rows = []; prev = None; crown = None
    for j in range(m):
        t = j / (m - 1); y = ytop - (ytop - ybot) * (t ** 1.25 if t < 1 else 1); r = []
        q = allv[abs(allv[:, 1] - y) < .022]; cz = cz0 
        for k in range(n):
            a = 2 * math.pi * k / n; d = np.array([math.sin(a), math.cos(a)])
            pr = (q[:, [0, 2]] - [0, cz]); pj = pr @ d; pe = abs(pr @ np.array([d[1], -d[0]])); s = pj[(pe < .035) & (pj > 0)]; r.append((s.max() if len(s) else 0.02) + .013)
        r = np.array(r)
        for _ in range(2): r = (np.roll(r, 1) + 2 * r + np.roll(r, -1)) / 4
        yc = eyey + .035
        if y > yc:
            if crown is None: crown = np.maximum(r, prev if prev is not None else r)
        if y > yc: hc = np.linalg.norm(hring(eyey + .045, headc, .015, n)[:, [0, 2]] - [0, hz], axis=1); r = hc * math.sqrt(max(0, 1 - ((y - yc) / (ytop - yc)) ** 2.5)) + .001
        if prev is not None and y < eyey - .02: r = np.maximum(r, prev * .955)
        if prev is not None and y < yc: r = np.minimum(r, prev + .022)
        prev = r; rows.append(np.array([[math.sin(2 * math.pi * k / n) * r[k], y, cz + math.cos(2 * math.pi * k / n) * r[k]] for k in range(n)]))
    Pk, fk, uvk = strip(rows); mouthy = eyey - .062; fcy = eyey - .026; rx, ry = .0555, .069
    yb = rows[-1][:, 1]
    for k in range(n):  # tepi bawah meruncing di depan & belakang
        a = 2 * math.pi * k / n; Pk[(m - 1) * n + k][1] -= .05 * max(0, math.cos(a)) ** 2 + .03 * max(0, -math.cos(a)) ** 2; Pk[(m - 2) * n + k][1] -= .025 * max(0, math.cos(a)) ** 2
    e = lambda p: ((p[0]) / rx) ** 2 + ((p[1] - fcy) / ry) ** 2
    for i, p in enumerate(Pk):  # rapatkan titik ke tepi bukaan wajah
        if p[2] > hz + .02:
            v = e(p)
            if .60 < v < 1.45: s = 1 / math.sqrt(v); Pk[i] = [p[0] * s, fcy + (p[1] - fcy) * s, p[2]]
    keep = [i for i, f in enumerate(fk) if not (Pk[f].mean(0)[2] > hz + .02 and e(Pk[f].mean(0)) < .97)]
    fk = [fk[i][::-1] for i in keep]; uvk = [uvk[i][::-1] for i in keep]
    crownfix = np.array([1.0 if i < 4 * n else 0.0 for i in range(len(Pk))]); Pk = smooth(Pk, fk, 3, .4, crownfix)
    FBV = BVHTree.FromPolygons([Vector(p) for p in V[bodyv]], [[int(np.searchsorted(bodyv, v)) for v in f] for f, g in zip(F, G) if g == 'body'])
    for i, p in enumerate(Pk):
        if p[2] > hz + .01 and p[1] > fcy - ry * .72:
            v = math.sqrt(e(p)); k = np.clip(1 - (v - 1) / .38, 0, 1); k = k * k * (3 - 2 * k)
            if k > 0:
                h = FBV.ray_cast(Vector((p[0], p[1], 1)), Vector((0, 0, -1)))
                if h[0] is not None and h[0][2] > hz - .02:
                    zt = h[0][2] + .006 + .006 * (1 - k); Pk[i][2] = p[2] * (1 - k) + min(zt, p[2]) * k
    Pk = smooth(Pk, fk, 1, .3, crownfix)
    w = near_w(Pk, 8)
    for i, p in enumerate(Pk):
        k = np.clip((p[1] - (nb[1] + .02)) / .06, 0, 1); w[i] = w[i] * (1 - k) + hb * k; ar = idx['uarmL'], idx['uarmR'], idx['farmL'], idx['farmR']
        s = w[i][list(ar)].sum() * .6; w[i][list(ar)] *= .4; w[i][idx['chest']] += s
    parts['hijab'] = dict(P=Pk, faces=fk, uv=uvk, w=w)
    # tutup kepala bagian dalam (ciput)
# ---- syal/hasduk merah putih utk paskibra ----
# ---------- AO per titik ----------
hide_ao = {'peci', 'cap', 'brim'}
AP = []; AF = []; o = 0
for k, d in parts.items():
    if k in hide_ao: continue
    AP += [Vector(p) for p in d['P']]; AF += [[v + o for v in f] for f in d['faces']]; o += len(d['P'])
bvh = BVHTree.FromPolygons(AP, AF); rng = np.random.default_rng(1); dirs = rng.normal(size=(48, 3)); dirs /= np.linalg.norm(dirs, axis=1, keepdims=True)
for k, d in parts.items():
    N = normals(d['P'], d['faces']); ao = []
    for p, n in zip(d['P'], N):
        hit = 0; c = 0
        for q in dirs:
            if q @ n < .1: continue
            c += 1; h = bvh.ray_cast(Vector(p + n * .004), Vector(q), .12)
            if h[0] is not None: hit += 1 - h[3] / .12
        ao.append(1 - .85 * hit / max(c, 1))
    ao = np.array(ao); nb_ = [set() for _ in ao]
    for f in d['faces']:
        for v in f: nb_[v].update(f)
    for _ in range(3): ao = np.array([np.mean([ao[u] for u in q]) if q else ao[i] for i, q in enumerate(nb_)])
    d['ao'] = np.clip(ao, .3, 1)
# ---------- tekstur kulit ----------
TS = 1024
def raster_skin():
    d = parts['skin']; col = np.zeros((TS, TS, 3)); mask = np.zeros((TS, TS), bool); P = d['P']; hw = d['w'][:, idx['head']]; hands = d['w'][:, idx['handL']] + d['w'][:, idx['handR']]
    mouth = J.get('joint-mouth'); 
    mj = [k for k in rig['joints'] if 'mouth' in k or 'oris' in k]
    lips = np.zeros(len(V))
    for b, l in W.items():
        if b.lower().startswith('oris'):
            for v, w in l: lips[v] += w
    lp = lips[d['src']]
    def fill(uv, vals):
        q = np.array(uv) * [TS, -TS] + [0, TS]; mn = np.floor(q.min(0)).astype(int) - 1; mx = np.ceil(q.max(0)).astype(int) + 1; mn = np.maximum(mn, 0); mx = np.minimum(mx, TS - 1)
        X, Y = np.meshgrid(np.arange(mn[0], mx[0] + 1), np.arange(mn[1], mx[1] + 1)); X = X + .5; Y = Y + .5
        (x0, y0), (x1, y1), (x2, y2) = q; D = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(D) < 1e-9: return
        a = ((y1 - y2) * (X - x2) + (x2 - x1) * (Y - y2)) / D; b = ((y2 - y0) * (X - x2) + (x0 - x2) * (Y - y2)) / D; c = 1 - a - b; eps = -.06
        ok = (a >= eps) & (b >= eps) & (c >= eps)
        yy, xx = np.where(ok); B = np.stack([a[ok], b[ok], c[ok]], 1); posm[yy + mn[1], xx + mn[0]] = B @ vals; mask[yy + mn[1], xx + mn[0]] = True
    posm = np.zeros((TS, TS, 6)); N = normals(P, d['faces'])
    A = np.concatenate([P, lp[:, None], hw[:, None], hands[:, None]], 1)
    for f, u in zip(d['faces'], d['uv']):
        for t in ((0, 1, 2), (0, 2, 3)):
            if max(t) < len(f): fill([u[i] for i in t], A[[f[i] for i in t]])
    x, y, zz, lipw, hd, hn = [posm[..., i] for i in range(6)]
    base = np.array([198, 146, 112.]) / 255; img = np.tile(base, (TS, TS, 1))
    r = np.random.default_rng(5)
    def noise(s, amp):
        n = Image.fromarray((r.random((TS // s, TS // s)) * 255).astype('uint8')).resize((TS, TS), Image.BICUBIC); return (np.asarray(n) / 255. - .5) * amp
    img *= (1 + noise(2, .05) + noise(8, .05) + noise(48, .07))[..., None]
    def g(cx, cy, cz, sx, sy, sz=.05): return np.exp(-(((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2 + ((zz - cz) / sz) ** 2)) * (hd > .5)
    ex = eyeL[0]; nz = fz
    def tint(m, c): img[:] = img * (1 - m[..., None]) + np.array(c) / 255. * m[..., None]
    for s in (1, -1): tint(g(s * (ex + .012), eyey - .036, nz - .03, .022, .02) * .28, (205, 112, 88))
    tint(g(0, eyey - .034, nz, .016, .014, .03) * .22, (200, 105, 82))
    for s in (1, -1): tint(g(s * ex, eyey, eyeL[2] + .01, .021, .0135, .03) * .35, (120, 74, 58))
    # alis
    for s in (1, -1):
        u = (x * s - (ex - .017)) / .040; arc = eyey + .0165 + .0055 * np.sin(np.clip(u, 0, 1) * math.pi * .8) - .002 * u
        th = .0036 * (1 - .55 * np.clip(u, 0, 1)) * (1 if not FEM else .7); m = np.exp(-((y - arc) / th) ** 2) * (u > -.05) * (u < 1.05) * (hd > .5) * (zz > hz + .02); m *= np.clip((u + .05) / .15, 0, 1) * np.clip((1.05 - u) / .25, 0, 1)
        st = (.72 + .45 * (np.sin(x * 5200 + y * 2600) * .5 + .5)); tint(np.clip(m * st, 0, 1) * .88, (32, 22, 18))
    # garis bulu mata
    for s in (1, -1):
        d2 = ((x * s - ex) / .0165) ** 2 + ((y - eyey) / .0075) ** 2; m = np.exp(-((d2 - 1) / .35) ** 2) * (y > eyey - .001) * (hd > .5) * (zz > hz + .03); tint(m * .7, (35, 22, 18))
    lm = np.clip((lipw - .45) / .3, 0, 1)
    # bibir: dari posisi mulut
    mv = V[[i for i in bodyv if lips[i] > .8]]; 
    if len(mv):
        my = mouthY; m = np.exp(-(np.abs(x) / .0235) ** 4 - ((y - my) / .0078) ** 4) * (hd > .5) * (zz > nz - .045); tint(np.clip(m, 0, 1) * (.62 if not FEM else .7), (168, 82, 74)); tint(np.exp(-(np.abs(x) / .022) ** 4 - ((y - my) / .0011) ** 2) * (hd > .5) * (zz > nz - .045) * .55, (92, 40, 38))
    if not FEM: tint(np.exp(-((y - (eyey - .085)) / .03) ** 2) * (hd > .6) * (zz > hz) * (.10 if not ADULT else .2), (120, 92, 78))
    tint((hn > .6) * (.10 + noise(16, .12)), (190, 110, 86))
    # rambut tipis di kulit kepala
    if not FEM:
        hl = (eyey + .002) + np.clip((zz - (bz + Hd * .42)) / (Hd * .42), 0, 1) ** 1.6 * .066 - np.clip((bz + Hd * .42 - zz) / (Hd * .4), 0, 1) * .055
        ear = (abs(x) > .069) & (y < eyey + .022) & (abs(zz - (bz + Hd * .44)) < .035)
        tint(np.clip((y - hl + .004) / .010, 0, 1) * (hd > .6) * (~ear) * .93, (26, 20, 18))
    im = (np.clip(img, 0, 1) * 255).astype('uint8'); 
    return Image.fromarray(im)
# cari mulut: sudut bibir dari titik oris
lv = [v for b, l in W.items() if b.lower() in ('oris03.l', 'oris04.l', 'oris06.l', 'oris02', 'oris05') for v, w in l if w > .5]
prof = V[[i for i in bodyv if abs(V[i, 0]) < .004 and eyey - .10 < V[i, 1] < eyey - .035 and V[i, 2] > fz - .06]]
lipsn = [k for k in rig['joints'] if 'oris' in k]
mouthY = float(np.mean([V[rig['joints'][rig['bones'][b]['tail']]].mean(0)[1] for b in ('oris02', 'oris05')])) if 'oris02' in rig['bones'] else eyey - .068
print('mouthY rel', mouthY - eyey, 'faces', {k: len(d['faces']) for k, d in parts.items()})
tex = {}
skin = raster_skin(); tex['skin'] = skin
# mata
e = Image.new('RGB', (256, 256), (228, 222, 216)); dr = ImageDraw.Draw(e)
for r, c in ((62, (24, 15, 12)), (56, (62, 36, 22)), (40, (84, 50, 30)), (26, (8, 6, 6))): dr.ellipse([128 - r, 128 - r, 128 + r, 128 + r], fill=c)
e = e.filter(ImageFilter.GaussianBlur(2)); dr = ImageDraw.Draw(e); dr.ellipse([136, 92, 150, 106], fill=(250, 250, 250)); tex['eyes'] = e
# kemeja: putih (diwarnai ulang di game utk seragam lain)
def shirt_tex():
    w, h = 1024, 512; r = np.random.default_rng(8); a = np.full((h, w), .97)
    n = np.asarray(Image.fromarray((r.random((h, w)) * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(.6))) / 255.; a += (n - .5) * .05
    im = Image.fromarray((np.clip(a, 0, 1) * 255).astype('uint8')).convert('RGB'); d = ImageDraw.Draw(im)
    X = lambda m: 256 + m / xw * .245 * w; Y = lambda y: h - (y - ymin) / (ymax - ymin) * h
    ln = (188, 188, 192)
    d.line([X(.014), Y(ymax), X(.014), Y(ymin)], fill=ln, width=2); d.line([X(-.014), Y(ymax), X(-.014), Y(ymin)], fill=(214, 214, 217), width=1)
    y = nb[1] - .07
    while y > belt: d.ellipse([X(0) - 4, Y(y) - 4, X(0) + 4, Y(y) + 4], fill=(232, 230, 222), outline=(150, 150, 150)); y -= .075
    for s in ((1,) if not ADULT else (1, -1)):  # saku
        x0, x1, y0, y1 = s * .045, s * .125, nb[1] - .145, nb[1] - .245; x0, x1 = sorted((x0, x1))
        d.line([X(x0), Y(y0), X(x1), Y(y0), X(x1), Y(y1 + .015), X((x0 + x1) / 2), Y(y1), X(x0), Y(y1 + .015), X(x0), Y(y0)], fill=ln, width=2); d.line([X(x0), Y(y0 - .022), X(x1), Y(y0 - .022)], fill=ln, width=2)
    return im
tex['shirt'] = shirt_tex()
def fold_normal(seed, size=512, strength=2.2):
    r = np.random.default_rng(seed); h = np.zeros((size, size))
    for sx, sy, amp in ((6, 14, 1.0), (10, 26, .6), (24, 48, .25)):
        n = Image.fromarray((r.random((sy, sx)) * 255).astype('uint8')); n = Image.fromarray(np.tile(np.asarray(n), (3, 3))).resize((size * 3, size * 3), Image.BICUBIC).crop((size, size, 2 * size, 2 * size)); h += np.asarray(n) / 255. * amp
    wv = (np.sin(np.arange(size) * math.pi / 2)[None] * .0015 + np.sin(np.arange(size) * math.pi / 2)[:, None] * .0015); h = h + wv
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * size / 90 * strength; gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * size / 90 * strength; n = np.stack([-gx, gy, np.ones_like(h)], -1); n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return Image.fromarray(((n * .5 + .5) * 255).astype('uint8'))
fn = fold_normal(4)
def hair_tex():
    r = np.random.default_rng(2); a = np.repeat(r.random((8, 256)), 32, 0); a = np.asarray(Image.fromarray((a * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(1))) / 255.; c = np.array([30, 23, 20.]) / 255; im = c * (0.55 + a[..., None] * 1.1); return Image.fromarray((np.clip(im, 0, 1) * 255).astype('uint8'))
tex['hair'] = hair_tex()
# ---------- Blender ----------
bpy.ops.wm.read_factory_settings(use_empty=True)
sceneC = bpy.context.scene.collection
arm = bpy.data.armatures.new('rig'); ao = bpy.data.objects.new('rig', arm); sceneC.objects.link(ao); bpy.context.view_layer.objects.active = ao
B = lambda p: Vector((p[0], -p[2], p[1]))
bpy.ops.object.mode_set(mode='EDIT')
kids = {}
for n, par, h in BONES:
    b = arm.edit_bones.new(n); b.head = B(h); b.tail = B(h + np.array([0, .06, 0])); b.roll = 0
    if par: b.parent = arm.edit_bones[par]
bpy.ops.object.mode_set(mode='OBJECT')
import tempfile, os
tmp = tempfile.mkdtemp()
def img(name, im, noncol=False, q=88):
    p = f'{tmp}/{name}.jpg'; im.convert('RGB').save(p, quality=q); i = bpy.data.images.load(p); i.name = name
    if noncol: i.colorspace_settings.name = 'Non-Color'
    return i
nimg = img('folds', fn, True, 82)
MAT = dict(skin=((1, 1, 1), .55, 'skin', 0), eyes=((1, 1, 1), .12, 'eyes', 0), shirt=((1, 1, 1), .85, 'shirt', .7), collar=((1, 1, 1), .85, None, 0), bottom=((.035, .055, .16), .85, None, .5), shoes=((.012, .012, .013), .38, None, 0), socks=((.85, .85, .85), .95, None, 0),
           belt=((.015, .014, .014), .45, None, 0), buckle=((.75, .62, .3), .3, None, 0), tie=((.035, .055, .16), .7, None, 0), hair=((1, 1, 1), .5, 'hair', 0), peci=((.012, .012, .014), .95, None, 0), cap=((.035, .055, .16), .85, None, 0), brim=((.035, .055, .16), .8, None, 0), hijab=((.93, .93, .94), .85, None, .3))
RATIO = dict(skin=.36, eyes=1, shirt=1, bottom=.8, shoes=.9, hijab=.62, peci=.8, cap=.8)
tot = 0
for name, d in parts.items():
    me = bpy.data.meshes.new(name); me.from_pydata([B(p) for p in d['P']], [], d['faces']); ob = bpy.data.objects.new(name, me); sceneC.objects.link(ob)
    ul = me.uv_layers.new(name='UVMap'); li = 0
    for poly, u in zip(me.polygons, d['uv']):
        for l, q in zip(poly.loop_indices, u): ul.data[l].uv = q
    ca = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    for i, a in enumerate(d['ao']): ca.data[i].color = (a, a, a, 1)
    for j, b in enumerate(BN):
        g = ob.vertex_groups.new(name=b)
        for i in np.where(d['w'][:, j] > .01)[0]: g.add([int(i)], float(d['w'][i, j]), 'REPLACE')
    for p in me.polygons: p.use_smooth = True
    c, ro, t, ns = MAT[name]; m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; bs = nt.nodes['Principled BSDF']; bs.inputs['Base Color'].default_value = (*c, 1); bs.inputs['Roughness'].default_value = ro
    if name == 'buckle': bs.inputs['Metallic'].default_value = 1
    m.use_backface_culling = name not in ('hijab', 'collar', 'bottom', 'shirt', 'tie', 'socks')
    if t: tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = img(t, tex[t]); nt.links.new(tn.outputs[0], bs.inputs['Base Color'])
    if ns: tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = nimg; nm = nt.nodes.new('ShaderNodeNormalMap'); nm.inputs[0].default_value = ns; nt.links.new(tn.outputs[0], nm.inputs[1]); nt.links.new(nm.outputs[0], bs.inputs['Normal'])
    me.materials.append(m)
    bpy.context.view_layer.objects.active = ob; ob.select_set(True)
    rt = RATIO.get(name, 1)
    if rt < 1:
        if name == 'skin':  # jaga detail wajah
            fg = ob.vertex_groups.new(name='_dec')
            for i, p in enumerate(d['P']):
                face = d['w'][i, idx['head']] > .8 and p[2] > hz + .02; hid = p[1] > eyey + .06; hand = d['w'][i, idx['handL']] + d['w'][i, idx['handR']] > .5
                fg.add([i], .25 if face and not hid else (.75 if hand else 1.0), 'REPLACE')
        mo = ob.modifiers.new('d', 'DECIMATE'); mo.ratio = rt
        if name == 'skin': mo.vertex_group = '_dec'; mo.vertex_group_factor = 1.0
        bpy.ops.object.modifier_apply(modifier='d')
        if name == 'skin': ob.vertex_groups.remove(ob.vertex_groups['_dec'])
    bpy.ops.object.vertex_group_limit_total(limit=4); bpy.ops.object.vertex_group_normalize_all(lock_active=False)
    ob.parent = ao; mo = ob.modifiers.new('a', 'ARMATURE'); mo.object = ao; ob.select_set(False)
    me = ob.data; me.calc_loop_triangles(); tot += len(me.loop_triangles); d['tri'] = len(me.loop_triangles)
print('tris', tot, {k: d['tri'] for k, d in parts.items()})
bpy.ops.wm.save_as_mainfile(filepath=out.replace('.glb', '.blend'))
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_skins=True, export_animations=False, export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_image_format='AUTO', export_yup=True)
print('ukuran', os.path.getsize(out) // 1024, 'KB')
