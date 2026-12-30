"""Membuat semua tekstur lingkungan secara prosedural (karya asli proyek ini). Pakai: python make_textures.py <folder keluaran>"""
import sys, math, numpy as np
from PIL import Image, ImageFilter, ImageDraw
out = sys.argv[1]; S = 1024; R = np.random.default_rng(11)
def noise(cx, cy=None, s=S):  # noise berubin mulus
    cy = cy or cx; g = R.random((cy, cx)).astype('float32'); g = np.pad(g, 4, mode='wrap')
    im = Image.fromarray(g, 'F').resize((int(s * (cx + 8) / cx), int(s * (cy + 8) / cy)), Image.BICUBIC); a = np.asarray(im); ox, oy = round(4 * s / cx), round(4 * s / cy); return a[oy:oy + s, ox:ox + s]
def fbm(c, o=5, s=S):
    a = np.zeros((s, s)); t = 0
    for i in range(o):
        if c * 2 ** i > s: break
        a += noise(c * 2 ** i, None, s) / 2 ** i; t += 1 / 2 ** i
    return a / t
def save(n, a, q=86): Image.fromarray((np.clip(a, 0, 1) * 255).astype('uint8')).save(f'{out}/{n}.webp', quality=q, method=6)
def normal(n, h, k, s=None):
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * k; gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * k; v = np.stack([-gx, gy, np.ones_like(h)], -1); v /= np.linalg.norm(v, axis=-1, keepdims=True); im = Image.fromarray(((v * .5 + .5) * 255).astype('uint8'))
    if s: im = im.resize((s, s), Image.LANCZOS)
    im.save(f'{out}/{n}_n.webp', quality=88, method=6)
def col(c): return np.array(c, float) / 255
def mix(a, b, m): return a * (1 - m[..., None]) + b * m[..., None]
Y, X = np.mgrid[0:S, 0:S]
def blur(a, r): 
    p = int(r * 3) + 1; b = Image.fromarray(np.pad(a, p, mode='wrap').astype('float32'), 'F'); return np.asarray(b.filter(ImageFilter.GaussianBlur(r)))[p:-p, p:-p] if False else gauss(a, r)
def gauss(a, r):
    f = np.fft.fft2(a); fx = np.fft.fftfreq(a.shape[1]); fy = np.fft.fftfreq(a.shape[0]); return np.real(np.fft.ifft2(f * np.exp(-2 * (math.pi * r) ** 2 * (fx[None] ** 2 + fy[:, None] ** 2))))
# --- paving block (2 m x 2 m, pola bata) ---
bw, bh = 128, 64; row = Y // bh; xo = (X + (row % 2) * bw // 2) % S; cxi = xo // bw; fx = xo % bw; fy = Y % bh
d = np.minimum(np.minimum(fx, bw - 1 - fx), np.minimum(fy, bh - 1 - fy)).astype(float)
idv = R.random((S // bh, S // bw))[row, cxi]; idh = R.random((S // bh, S // bw))[row, cxi]
edge = np.clip(d / 5, 0, 1); gr = fbm(64, 4); big = fbm(3, 4); fine = R.random((S, S))
c = mix(np.tile(col((150, 146, 138)), (S, S, 1)), np.tile(col((172, 164, 152)), (S, S, 1)), idv); c = c * (.86 + .2 * gr + .10 * (fine - .5))[..., None]
c = mix(c, np.tile(col((92, 90, 82)), (S, S, 1)), np.clip((big - .5) * .7, 0, .12)); c = mix(np.tile(col((74, 72, 62)), (S, S, 1)) * (.8 + .4 * gr)[..., None], c, np.clip((d - 1) / 2.5, 0, 1))
moss = np.clip((fbm(6, 4) - .54) * 6, 0, 1) * (1 - np.clip(d / 6, 0, 1)); c = mix(c, np.tile(col((78, 92, 48)), (S, S, 1)), moss * .7); save('paving', c)
normal('paving', edge * 1.0 + idh * .12 + gr * .35 + gauss(fine, 1) * .4, 2.2)
# --- rumput tanah ---
g1 = fbm(8, 6); g2 = R.random((S, S)); st = gauss(g2, 1.2); st = (st - st.min()) / (st.max() - st.min())
im = Image.new('RGB', (S, S), (62, 84, 34)); dr = ImageDraw.Draw(im); r = np.random.default_rng(2)
for i in range(42000):
    x, y = r.integers(0, S, 2); a = r.normal(-math.pi / 2, .9); l = r.uniform(6, 20); t = r.random(); cc = tuple(int(v) for v in (col((58, 84, 30)) * (1 - t) + col((142, 158, 78)) * t) * 255 * r.uniform(.62, 1.08)); x2, y2 = x + math.cos(a) * l, y + math.sin(a) * l
    for ox in (0, -S, S): 
        for oy in (0, S): dr.line([x + ox, y + oy, x2 + ox, y2 + oy], fill=cc, width=1 + int(r.random() < .3))
g = np.asarray(im) / 255.; g = g * (.72 + .55 * g1)[..., None]; dry = np.clip((fbm(4, 4) - .55) * 4, 0, .5); g = mix(g, np.tile(col((150, 134, 84)), (S, S, 1)) * (.6 + .6 * st)[..., None], dry); save('grass', g); normal('grass', g.mean(-1) * 2, 1.6, 512)
# --- tembok plester (netral, diwarnai di game) ---
p = fbm(4, 7); f = gauss(R.random((S, S)), 1.4); f = (f - .5) * 6; streak = noise(60, 2) * noise(9, 2); c = np.tile(col((244, 240, 232)), (S, S, 1)) * (.93 + .09 * p + .02 * f)[..., None]; c = mix(c, np.tile(col((176, 166, 148)), (S, S, 1)), np.clip((streak - .42) * .9, 0, .22)); save('plaster', c); normal('plaster', p * .9 + f * .12, 1.3, 512)
# --- genteng ---
tw, th = 128, 128; tx = X % tw; ty = Y % th; ri = R.random((S // th, S // tw))[Y // th, X // tw]; prof = np.sin(tx / tw * math.pi) ** .8; lap = ty / th; h = prof * .9 + lap * .55; sh = np.clip(lap * 6, .35, 1) * (.62 + .38 * prof)
c = mix(np.tile(col((158, 78, 48)), (S, S, 1)), np.tile(col((192, 104, 66)), (S, S, 1)), ri); w = fbm(6, 5); c = c * (sh * (.72 + .55 * w))[..., None]; c = mix(c, np.tile(col((62, 56, 48)), (S, S, 1)), np.clip((fbm(5, 5) - .52) * 3, 0, .5)); save('roof', c); normal('roof', h * 10, 1.0)
# --- ubin keramik ---
s2 = 256; dx = np.minimum(X % s2, s2 - 1 - X % s2); dy = np.minimum(Y % s2, s2 - 1 - Y % s2); d = np.minimum(dx, dy); iv = R.random((4, 4))[Y // s2, X // s2]; c = np.tile(col((214, 208, 196)), (S, S, 1)) * (.93 + .06 * iv + .06 * fbm(12, 5))[..., None]; c = mix(np.tile(col((128, 122, 112)), (S, S, 1)), c, np.clip((d - 1.5) / 2, 0, 1)); save('tile', c); normal('tile', np.clip(d / 4, 0, 1), 1.6, 512)
# --- kayu ---
wn = noise(24, 1) * .6 + noise(90, 2) * .3 + noise(256, 6) * .25; rg = np.sin((X / S * 16 * math.pi) + fbm(3, 4) * 14) * .5 + .5; c = mix(np.tile(col((92, 56, 32)), (S, S, 1)), np.tile(col((138, 90, 54)), (S, S, 1)), np.clip(wn * .7 + rg * .25, 0, 1)); im = Image.fromarray((np.clip(c, 0, 1) * 255).astype('uint8')).resize((512, 512), Image.LANCZOS); im.save(f'{out}/wood.webp', quality=86); normal('wood', wn, 2, 512)
# --- kulit pohon ---
b = noise(28, 5) * .6 + noise(70, 14) * .4 + fbm(16, 4) * .3; b = (b - b.min()) / (b.max() - b.min()); c = mix(np.tile(col((58, 46, 36)), (S, S, 1)), np.tile(col((142, 124, 102)), (S, S, 1)), b); Image.fromarray((np.clip(c, 0, 1) * 255).astype('uint8')).resize((512, 512), Image.LANCZOS).save(f'{out}/bark.webp', quality=84); normal('bark', b, 7, 512)
# --- gugus daun (alfa) ---
L = 1024; im = Image.new('RGBA', (L, L), (70, 96, 38, 0)); r = np.random.default_rng(7)
def leaf(im, x, y, a, l, cc):
    d = ImageDraw.Draw(im); n = 9; w = l * .24; ax = np.array([math.cos(a), math.sin(a)]); pr = np.array([-ax[1], ax[0]]); up = []; dn = []
    for i in range(n + 1):
        t = i / n; ww = w * math.sin(math.pi * t ** .8) ; q = np.array([x, y]) + ax * l * t; up.append(tuple(q + pr * ww)); dn.append(tuple(q - pr * ww))
    mid = [tuple(np.array([x, y]) + ax * l * i / n) for i in range(n + 1)]; k = lambda f: tuple(int(min(255, v * f)) for v in cc) + (255,)
    d.polygon(up + mid[::-1], fill=k(1.08)); d.polygon(dn + mid[::-1], fill=k(.84)); d.line(mid, fill=k(1.35), width=3)
for sx in range(2):
    for sy in range(2):
        ox, oy = sx * 512, sy * 512; tile = Image.new('RGBA', (512, 512), (70, 96, 38, 0))
        for br in range(7):
            a0 = r.uniform(0, 2 * math.pi); x, y = 256, 256
            for k in range(9):
                x += math.cos(a0) * 21; y += math.sin(a0) * 21; a0 += r.normal(0, .15)
                for s in (-1, 1): t = r.random(); leaf(tile, x, y, a0 + s * r.uniform(.6, 1.1), r.uniform(48, 82) * (1 - k * .03), tuple((np.array((52, 82, 26)) * (1 - t) + np.array((118, 142, 56)) * t) * r.uniform(.75, 1.1)))
        im.alpha_composite(tile, (ox, oy))
a = np.asarray(im).copy(); al = a[..., 3] > 0; rgb = a[..., :3].astype(float); f = al.astype(float)
bl = np.stack([gauss(rgb[..., i] * f, 10) for i in range(3)], -1) / np.maximum(gauss(f, 10), .02)[..., None]; rgb[~al] = np.clip(bl, 0, 255)[~al]; a[..., :3] = rgb; Image.fromarray(a).resize((1024, 1024)).save(f'{out}/leaves.webp', quality=86, exact=True, method=6)
