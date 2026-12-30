import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildMaterials } from './Materials.js';
import { GeoBuilder } from './GeoBuilder.js';
import { QUALITY } from './SceneManager.js';

const rnd = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; };
const WALL = 0xfbecc6, DADO = 0x5f8f86, TRIM = 0xffffff, DOOR = 0xffffff;

/** Halaman sekolah: lapangan paving, gedung, pohon, rumput, tiang & bendera. `colliders` = kotak penghalang kamera. */
export class SchoolEnvironment {
  constructor(scene) {
    this.group = new THREE.Group();
    this.colliders = [];
    this.flagPole = { x: 0, z: -14, height: 10 };
    this.time = { value: 0 };
    this.mats = buildMaterials();
    this._t = 0;
    this._ground();
    this._ceremonyArea();
    this._flag();
    this._building({ x: 0, z: -31, w: 56, d: 9, floors: 2, rotY: 0 });
    this._building({ x: -33, z: 3, w: 48, d: 8, floors: 1, rotY: Math.PI / 2 });
    this._building({ x: 33, z: 3, w: 48, d: 8, floors: 1, rotY: -Math.PI / 2 });
    this._wall();
    this._trees();
    this._plants();
    this._grass();
    this._hills();
    scene.add(this.group);
  }

  setQuality(q) {
    const c = QUALITY[q];
    this.grass.visible = c.grass > 0;
    this.grass.count = Math.floor(this.grassMax * c.grass);
    this.plants.visible = c.detail;
  }

  _addCollider(cx, cz, sx, sz) { this.colliders.push({ minX: cx - sx / 2, maxX: cx + sx / 2, minZ: cz - sz / 2, maxZ: cz + sz / 2 }); }

  _plane(mat, w, d, x, y, z) {
    const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2); g.translate(x, y, z);
    const p = g.attributes.position; for (let i = 0; i < p.count; i++) g.attributes.uv.setXY(i, p.getX(i), p.getZ(i));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.count * 3).fill(1), 3));
    const m = new THREE.Mesh(g, this.mats[mat]); m.receiveShadow = true; this.group.add(m); return m;
  }

  _ground() {
    this._plane('grass', 700, 700, 0, -0.03, 0);
    this._plane('paving', 46, 46, 0, 0.0, 3);
    this._plane('paving', 7, 24, 0, 0.0, 37);
    const b = new GeoBuilder(); // kerb di tepi lapangan
    for (const [w, d, x, z] of [[46.6, 0.3, 0, -20.1], [0.3, 46, -23.1, 3], [0.3, 46, 23.1, 3], [19.7, 0.3, -13.4, 26.1], [19.7, 0.3, 13.4, 26.1]]) b.box('wall', w, 0.2, d, x, 0.05, z, 0xbdb9ae);
    // garis formasi
    for (let i = 0; i < 6; i++) b.box('paint', 11.5, 0.012, 0.07, 0, 0.004, 3.45 + i * 2, 0xe9e7df);
    b.build(this.group, this.mats, { cast: false });
  }

  _ceremonyArea() {
    const b = new GeoBuilder(), z = -9;
    // panggung kehormatan berlapis keramik
    b.box('tile', 8, 0.25, 3, 0, 0.125, z, 0xd9d4c8); b.box('tile', 7.4, 0.25, 2.4, 0, 0.375, z, 0xf2ede2);
    b.box('paint', 7.42, 0.05, 2.42, 0, 0.462, z, 0x9c1f22);
    this._addCollider(0, z, 8, 3);
    // tatakan tiang bertingkat
    const p = this.flagPole;
    b.box('tile', 2.6, 0.18, 2.6, p.x, 0.09, p.z, 0xc9c4b8); b.box('tile', 1.9, 0.18, 1.9, p.x, 0.27, p.z, 0xe6e1d6); b.box('tile', 1.2, 0.2, 1.2, p.x, 0.46, p.z, 0xf4f0e8);
    this._addCollider(p.x, p.z, 1.6, 1.6);
    b.build(this.group, this.mats);
  }

  _flag() {
    const { x, z, height } = this.flagPole;
    const add = (g, m, y) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = true; this.group.add(o); return o; };
    add(new THREE.CylinderGeometry(0.035, 0.065, height, 14), this.mats.metal, height / 2);
    add(new THREE.SphereGeometry(0.1, 16, 12), new THREE.MeshStandardMaterial({ color: 0xd9a93a, metalness: 1, roughness: 0.25 }), height + 0.08);
    const rope = new THREE.MeshStandardMaterial({ color: 0xe8e2d2, roughness: 1 });
    for (const s of [0.09, -0.09]) { const r = add(new THREE.CylinderGeometry(0.008, 0.008, height - 0.9, 5), rope, height / 2 + 0.35); r.position.z += s; }

    const W = 2.7, H = 1.8, sx = 26, sy = 12;
    this.flagSize = { W, H };
    const g = new THREE.PlaneGeometry(W, H, sx, sy); g.translate(W / 2, 0, 0);
    this.flagBase = g.attributes.position.array.slice();
    // tekstur kain dua warna: merah di atas, putih di bawah, dengan anyaman halus dan jahitan
    const c = document.createElement('canvas'); c.width = 384; c.height = 256; const k = c.getContext('2d');
    k.fillStyle = '#c8101d'; k.fillRect(0, 0, 384, 128); k.fillStyle = '#f7f5f0'; k.fillRect(0, 128, 384, 128);
    for (let i = 0; i < 9000; i++) { k.fillStyle = `rgba(0,0,0,${Math.random() * 0.05})`; k.fillRect(Math.random() * 384, Math.random() * 256, 1, 3); }
    k.strokeStyle = 'rgba(0,0,0,.13)'; k.strokeRect(5, 5, 374, 246); k.fillStyle = 'rgba(255,255,255,.9)'; k.fillRect(0, 0, 7, 256);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const m = new THREE.MeshStandardMaterial({ map: t, side: THREE.DoubleSide, roughness: 0.78, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.10 });
    this.flag = new THREE.Mesh(g, m); this.flag.castShadow = true;
    this._flagHighY = height - H / 2 - 0.15; this._flagLowY = 1.75;
    this.flag.position.set(x + 0.07, this._flagHighY, z); this.flag.rotation.y = 0.12;
    this.group.add(this.flag);
  }

  /** 0 = bendera di bawah tiang, 1 = di puncak. */
  setFlagRaise(p) { this.flag.position.y = this._flagLowY + (this._flagHighY - this._flagLowY) * Math.min(1, Math.max(0, p)); }

  _building({ x, z, w, d, floors, rotY }) {
    const b = new GeoBuilder(), FH = 3.5, bay = 4, n = Math.floor(w / bay), H = floors * FH, f = d / 2, cor = 2.3;
    b.box('wall', w + 0.2, 0.35, d + cor + 0.3, 0, 0.175, cor / 2, 0xb9b3a4);
    b.box('tile', w, 0.04, cor, 0, 0.37, f + cor / 2, 0xe6ded0);
    for (const s of [-1, 1]) b.box('wall', 0.2, H, d, s * (w / 2 - 0.1), H / 2 + 0.35, 0, WALL, 0.12);
    b.box('wall', w, H, 0.2, 0, H / 2 + 0.35, -f + 0.1, WALL);
    b.box('paint', w - 0.5, H, 0.1, 0, H / 2 + 0.35, f - 1.6, 0x2c2a26); // interior gelap di balik kaca
    const r = rnd(Math.abs(Math.round(x * 7 + z * 3)) + 11);
    for (let fl = 0; fl < floors; fl++) {
      const y0 = 0.35 + fl * FH;
      for (let i = 0; i < n; i++) {
        const cx = -((n - 1) * bay) / 2 + i * bay, door = i % 4 === 1;
        const W = door ? 1.7 : 2.9, sill = door ? 0 : 1.0, head = door ? 2.5 : 2.5, pier = (bay - W) / 2;
        for (const s of [-1, 1]) { const px = cx + s * (W / 2 + pier / 2); b.box('wall', pier, FH - 0.0, 0.22, px, y0 + FH / 2, f, WALL, 0.10); b.box('tile', pier, 0.98, 0.05, px, y0 + 0.49, f + 0.13, DADO); }
        b.box('wall', W, FH - head, 0.22, cx, y0 + head + (FH - head) / 2, f, WALL);
        const ft = 0.07, fr = (ww, hh, xx, yy, dd = 0.1) => b.box('paint', ww, hh, dd, xx, yy, f - 0.02, TRIM);
        if (!door) {
          b.box('wall', W, sill, 0.22, cx, y0 + sill / 2, f, WALL, 0.10); b.box('tile', W, 0.96, 0.05, cx, y0 + 0.48, f + 0.13, DADO);
          b.box('wall', W + 0.16, 0.07, 0.36, cx, y0 + sill + 0.02, f + 0.05, 0xece6d8);
          const h = head - sill, cy = y0 + sill + h / 2;
          b.add('glass', new THREE.PlaneGeometry(W, h), 0xffffff, new THREE.Matrix4().makeTranslation(cx, cy, f - 0.06));
          if (r() > 0.45) b.box('paint', W * (0.2 + r() * 0.25), h, 0.02, cx - W * 0.3, cy, f - 0.045, r() > 0.5 ? 0xc9c0a4 : 0x9fb3b0); // tirai
          for (let k = 0; k <= 4; k++) fr(ft, h, cx - W / 2 + (W * k) / 4, cy); fr(W, ft, cx, y0 + head - 0.03); fr(W, ft, cx, y0 + sill + 0.07); fr(W, 0.05, cx, y0 + sill + h * 0.7);
        } else {
          for (const s of [-1, 1]) { b.box('wood', W / 2 - 0.05, 2.05, 0.06, cx + (s * W) / 4, y0 + 1.03, f - 0.03, DOOR); for (const q of [0.55, 1.45]) b.box('wood', W / 2 - 0.35, 0.62, 0.03, cx + (s * W) / 4, y0 + q, f + 0.012, 0xc9b49c); b.box('metal', 0.03, 0.16, 0.05, cx + s * 0.09, y0 + 1.0, f + 0.03); }
          b.add('glass', new THREE.PlaneGeometry(W, 0.4), 0xffffff, new THREE.Matrix4().makeTranslation(cx, y0 + 2.3, f - 0.05));
          fr(W, ft, cx, y0 + 2.08); fr(W, ft, cx, y0 + head - 0.03); fr(ft, head, cx - W / 2, y0 + head / 2); fr(ft, head, cx + W / 2, y0 + head / 2);
          b.box('paint', 0.9, 0.26, 0.04, cx, y0 + 2.82, f + 0.13, 0x1f4f3f); b.box('paint', 0.8, 0.03, 0.05, cx, y0 + 2.82, f + 0.13, 0xf0ead8); // papan kelas
        }
      }
      // plat, balok, dan kolom teras
      b.box('wall', w, 0.22, cor + 0.1, 0, y0 + FH - 0.11, f + cor / 2, 0xeee6d3); b.box('wall', w, 0.32, 0.22, 0, y0 + FH - 0.3, f + cor - 0.12, 0xf5efdf);
      for (let i = 0; i <= n / 1; i += 1) { const cx = -w / 2 + 0.15 + (i * (w - 0.3)) / n; if (i % 2 && floors === 1 && n > 12) { /* kolom tiap bentang */ } b.box('wall', 0.28, FH - 0.2, 0.28, cx, y0 + (FH - 0.2) / 2, f + cor - 0.14, 0xf7f1e2, 0.15); b.box('tile', 0.34, 0.9, 0.34, cx, y0 + 0.45, f + cor - 0.14, DADO); }
      if (fl > 0) { b.box('tile', w, 0.03, cor, 0, y0 + 0.01, f + cor / 2, 0xe6ded0); b.box('paint', w, 0.06, 0.07, 0, y0 + 1.02, f + cor - 0.14, 0xe9e5d8); b.box('paint', w, 0.04, 0.04, 0, y0 + 0.15, f + cor - 0.14, 0xe9e5d8); for (let q = -w / 2 + 0.2; q < w / 2; q += 0.18) b.box('paint', 0.025, 0.86, 0.025, q, y0 + 0.58, f + cor - 0.14, 0xe9e5d8); }
    }
    // atap limasan bergenteng
    const e = 0.9, y0 = H + 0.35, zf = f + cor + e, zb = -f - e, rise = 2.7, xr = w / 2 + e, mid = (zf + zb) / 2, half = (zf - zb) / 2, rx = xr - half;
    const A = [-xr, y0, zf], B = [xr, y0, zf], Cc = [xr, y0, zb], D = [-xr, y0, zb], E = [-rx, y0 + rise, mid], F = [rx, y0 + rise, mid];
    const face = (pts, u) => {
      const g = new THREE.BufferGeometry(), p = [], uv = [], sl = Math.hypot(half, rise);
      const tri = pts.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2];
      for (const i of tri) { const q = pts[i]; p.push(...q); uv.push(u === 'x' ? q[0] : q[2], ((q[1] - y0) / rise) * sl); }
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals(); b.add('roof', g);
    };
    face([A, B, F, E], 'x'); face([Cc, D, E, F], 'x'); face([B, Cc, F], 'z'); face([D, A, E], 'z');
    b.box('wall', 2 * xr, 0.1, 2 * half, 0, y0 - 0.06, mid, 0xe9e2d0);
    for (const [ww, dd, xx, zz] of [[2 * xr, 0.06, 0, zf], [2 * xr, 0.06, 0, zb], [0.06, 2 * half, xr, mid], [0.06, 2 * half, -xr, mid]]) b.box('wood', ww, 0.24, dd, xx, y0 - 0.02, zz, 0xb59a80);
    const cap = (p, q) => { const a = new THREE.Vector3(...p), c = new THREE.Vector3(...q), l = a.distanceTo(c), g = new THREE.CylinderGeometry(0.13, 0.13, l, 7); const m = new THREE.Matrix4().compose(a.clone().add(c).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), c.clone().sub(a).normalize()), new THREE.Vector3(1, 1, 1)); b.add('roof', g, 0xc9a898, m); };
    cap(E, F); cap(A, E); cap(D, E); cap(B, F); cap(Cc, F);
    const grp = new THREE.Group(); grp.position.set(x, 0, z); grp.rotation.y = rotY; b.build(grp, this.mats, { noCast: ['glass'] }); this.group.add(grp);
    const sw = Math.abs(Math.sin(rotY)) > 0.5, off = cor / 2, ox = Math.sin(rotY) * off, oz = Math.cos(rotY) * off;
    this._addCollider(x + ox, z + oz, sw ? d + cor : w, sw ? w : d + cor);
  }

  _wall() {
    const b = new GeoBuilder();
    for (const s of [-1, 1]) {
      const L = 40, cx = s * (4 + L / 2);
      b.box('wall', L, 1.1, 0.25, cx, 0.55, 40, WALL, 0.2); b.box('wall', L + 0.1, 0.08, 0.36, cx, 1.13, 40, 0xd8cfb8);
      for (let q = 0; q < L; q += 0.2) b.box('paint', 0.03, 0.9, 0.03, s * (4 + q), 1.6, 40, 0x2f5a4c); b.box('paint', L, 0.05, 0.05, cx, 2.0, 40, 0x2f5a4c);
      for (let q = 0; q <= L; q += 5) b.box('wall', 0.4, 2.2, 0.4, s * (4 + q), 1.1, 40, 0xf5ecd4, 0.2);
      b.box('wall', 0.8, 3.4, 0.8, s * 4, 1.7, 40, 0xf5ecd4, 0.2); b.box('wall', 1, 0.15, 1, s * 4, 3.45, 40, 0xb9503a);
      this._addCollider(cx, 40, L, 0.5);
    }
    b.build(this.group, this.mats);
  }

  _trees() {
    const r = rnd(77), leaf = [], trunk = new GeoBuilder(), v = new THREE.Vector3(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const limb = (a, c, r0, r1) => { const l = a.distanceTo(c), g = new THREE.CylinderGeometry(r1, r0, l, 9, 1); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.2, uv.getY(i) * l); trunk.add('bark', g, 0xffffff, new THREE.Matrix4().compose(a.clone().add(c).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(up, c.clone().sub(a).normalize()), new THREE.Vector3(1, 1, 1))); };
    // dua bentuk pohon, dipakai ulang dengan instancing
    const make = (seedH) => {
      const cards = [], H = seedH, center = new THREE.Vector3(0, H + 1.4, 0);
      limb(new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(0.12, H * 0.55, 0.05), 0.30, 0.21); limb(new THREE.Vector3(0.12, H * 0.55, 0.05), new THREE.Vector3(-0.05, H + 0.4, 0), 0.21, 0.13);
      const blobs = [];
      for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2 + r(), rad = 1.2 + r() * 1.1, y = H + 0.2 + r() * 2.4; const c = new THREE.Vector3(Math.cos(a) * rad, y, Math.sin(a) * rad); blobs.push(c); limb(new THREE.Vector3(0, H * (0.6 + r() * 0.3), 0), c, 0.09, 0.03); }
      blobs.push(new THREE.Vector3(0, H + 3, 0));
      for (const c of blobs) for (let i = 0; i < 26; i++) {
        v.set(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(0.55 + r() * 0.75); v.y *= 0.75; const pos = c.clone().add(v), s = 0.75 + r() * 0.55;
        const g = new THREE.PlaneGeometry(s, s); const uv = g.attributes.uv, ou = r() > 0.5 ? 0.5 : 0, ov = r() > 0.5 ? 0.5 : 0; for (let k = 0; k < 4; k++) uv.setXY(k, uv.getX(k) * 0.5 + ou, uv.getY(k) * 0.5 + ov);
        q.setFromEuler(new THREE.Euler((r() - 0.5) * 2.4, r() * 6.28, (r() - 0.5) * 1.5)); g.applyMatrix4(new THREE.Matrix4().compose(pos, q, new THREE.Vector3(1, 1, 1)));
        const nn = g.attributes.normal, pp = g.attributes.position, col = new Float32Array(12), depth = Math.min(1, pos.distanceTo(center) / 2.6), sh = 0.42 + 0.62 * depth * (0.72 + 0.28 * Math.min(1, Math.max(0, (pos.y - H) / 3)));
        for (let k = 0; k < 4; k++) { v.fromBufferAttribute(pp, k).sub(center).normalize(); v.y += 0.25; v.normalize(); nn.setXYZ(k, v.x, v.y, v.z); col.set([sh, sh, sh * 0.95], k * 3); }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3)); cards.push(g);
      }
      const t = mergeGeometries(trunk.parts.bark); trunk.parts = {}; return { t, l: mergeGeometries(cards) };
    };
    const mat = this.mats.leaf, time = this.time;
    const wind = (s) => { s.uniforms.uT = time; s.vertexShader = 'uniform float uT;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
      float ph = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z; 
      transformed.x += sin(uT * 1.3 + ph + position.y * 1.7) * 0.035 + sin(uT * 3.7 + position.z * 5.0 + ph) * 0.018;
      transformed.z += cos(uT * 1.1 + ph + position.x * 1.9) * 0.03;
      #endif`); };
    mat.onBeforeCompile = (s) => { wind(s); s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vNormal);'); };
    const spots = [[-26, -15, 1.25], [26, -15, 1.2], [-26.3, 14, 1.1], [26.3, 12, 1.2], [-25.5, 29, 1.35], [25.5, 29, 1.3], [-13, 31.5, 1.15], [13, 31.5, 1.2], [-26, 0, 1.0], [26, -1, 1.05], [-48, 34, 1.5], [48, 36, 1.5], [-45, -35, 1.6], [44, -38, 1.7], [-20, 48, 1.6], [18, 50, 1.7], [-35, 52, 1.8], [36, 50, 1.6], [-8, -45, 1.8], [14, -46, 1.9], [-28, -46, 1.8], [30, -47, 1.7]];
    const M = new THREE.Matrix4();
    [3.0, 3.6].forEach((h, k) => {
      const { t, l } = make(h), list = spots.filter((_, i) => i % 2 === k);
      for (const [g, m] of [[t, this.mats.bark], [l, mat]]) { const im = new THREE.InstancedMesh(g, m, list.length); list.forEach(([x, z, s], i) => { M.compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromAxisAngle(up, i * 1.9), new THREE.Vector3(s, s, s)); im.setMatrixAt(i, M); }); im.castShadow = im.receiveShadow = true; if (m === mat) im.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: mat.map, alphaTest: 0.42 }); im.computeBoundingSphere(); this.group.add(im); }
    });
  }

  /** Pot tanaman, semak, dan bangku. */
  _plants() {
    const g = new THREE.Group(), b = new GeoBuilder(), r = rnd(5), cards = [], v = new THREE.Vector3();
    const bush = (x, y, z, R) => { for (let i = 0; i < 16; i++) { v.set(r() - 0.5, r() * 0.8 - 0.15, r() - 0.5).normalize(); const s = R * 1.15, p = new THREE.PlaneGeometry(s, s), uv = p.attributes.uv, ou = r() > 0.5 ? 0.5 : 0, ov = r() > 0.5 ? 0.5 : 0; for (let k = 0; k < 4; k++) uv.setXY(k, uv.getX(k) * 0.5 + ou, uv.getY(k) * 0.5 + ov); p.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x + v.x * R * 0.55, y + v.y * R * 0.6, z + v.z * R * 0.55), new THREE.Quaternion().setFromEuler(new THREE.Euler((r() - 0.5) * 2, r() * 6.28, 0)), new THREE.Vector3(1, 1, 1))); const nn = p.attributes.normal, pp = p.attributes.position, sh = 0.7 + r() * 0.4; for (let k = 0; k < 4; k++) { const q = new THREE.Vector3(pp.getX(k) - x, pp.getY(k) - y + 0.2, pp.getZ(k) - z).normalize(); nn.setXYZ(k, q.x, q.y, q.z); } p.setAttribute('color', new THREE.BufferAttribute(new Float32Array(12).fill(sh), 3)); cards.push(p); } };
    const pot = (x, z) => { b.add('paint', new THREE.CylinderGeometry(0.3, 0.2, 0.45, 14), 0x9a5538, new THREE.Matrix4().makeTranslation(x, 0.22, z)); b.add('paint', new THREE.CylinderGeometry(0.33, 0.33, 0.07, 14), 0xb06a48, new THREE.Matrix4().makeTranslation(x, 0.45, z)); bush(x, 0.75, z, 0.55); };
    for (let x = -21; x <= 21; x += 6) if (Math.abs(x) > 4) pot(x, -19.2);
    for (const s of [-1, 1]) { pot(s * 5.2, -9); for (let z = -14; z <= 22; z += 6) pot(s * 22, z); for (const z of [7, 18]) { b.box('wood', 0.5, 0.07, 2.2, s * 24.4, 0.45, z); b.box('wood', 0.07, 0.42, 2.2, s * 24.66, 0.78, z); for (const q of [-0.9, 0.9]) b.box('paint', 0.45, 0.42, 0.07, s * 24.4, 0.21, z + q, 0x3a3a3a); } for (let q = 5; q < 42; q += 1.1) bush(s * q, 0.35, 38.9, 0.9); }
    b.build(g, this.mats); const m = new THREE.Mesh(mergeGeometries(cards), this.mats.leaf); m.castShadow = m.receiveShadow = true; g.add(m); this.plants = g; this.group.add(g);
  }

  /** Rumpun rumput 3D di sekeliling lapangan, bergoyang tertiup angin. */
  _grass() {
    const pos = [], nor = [], col = [], idx = [], r = rnd(9);
    for (let b = 0; b < 7; b++) { const a = r() * 6.28, d = r() * 0.12, x = Math.cos(a) * d, z = Math.sin(a) * d, h = 0.09 + r() * 0.13, w = 0.011, ya = r() * 3.14, cx = Math.cos(ya) * w, cz = Math.sin(ya) * w, lx = (r() - 0.5) * 0.1, lz = (r() - 0.5) * 0.1, o = pos.length / 3; pos.push(x - cx, 0, z - cz, x + cx, 0, z + cz, x + lx, h, z + lz); for (let k = 0; k < 3; k++) nor.push(0, 1, 0); col.push(0.10, 0.17, 0.045, 0.10, 0.17, 0.045, 0.33, 0.42, 0.13); idx.push(o, o + 1, o + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.9 }), time = this.time;
    m.onBeforeCompile = (s) => { s.uniforms.uT = time; s.vertexShader = 'uniform float uT;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float gp = instanceMatrix[3].x * 0.6 + instanceMatrix[3].z * 0.4; transformed.x += sin(uT * 1.8 + gp) * 0.25 * position.y; transformed.z += cos(uT * 1.4 + gp * 1.3) * 0.18 * position.y;`); s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vNormal);'); };
    const N = this.grassMax = 26000, im = new THREE.InstancedMesh(g, m, N), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0); let i = 0;
    while (i < N) {
      const x = (r() - 0.5) * 58, z = -22 + r() * 62; if (Math.abs(x) < 23.4 && z < 26.4) continue; if (Math.abs(x) < 3.7) continue; if (Math.abs(x) > 26.6 && z < 27.5) continue; if (z < -20.4) continue;
      const s = 0.8 + r() * 0.9; M.compose(new THREE.Vector3(x, -0.03, z), q.setFromAxisAngle(up, r() * 6.28), new THREE.Vector3(s, s * (0.7 + r() * 0.6), s)); im.setMatrixAt(i++, M);
    }
    im.receiveShadow = true; im.frustumCulled = false; this.grass = im; this.group.add(im);
  }

  /** Perbukitan jauh berkabut. */
  _hills() {
    for (const [R, h, c, seed] of [[260, 26, 0x5d7d6a, 3], [330, 48, 0x87a3a8, 8]]) {
      const n = 180, p = [], ix = []; for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2, y = h * (0.45 + 0.3 * Math.sin(a * 5 + seed) + 0.17 * Math.sin(a * 13 + seed * 2) + 0.07 * Math.sin(a * 37)); p.push(Math.cos(a) * R, -4, Math.sin(a) * R, Math.cos(a) * R, Math.max(3, y), Math.sin(a) * R); if (i < n) { const k = i * 2; ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix);
      this.group.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide, fog: false })));
    }
  }

  update(dt) {
    this._t += dt; this.time.value = this._t;
    const g = this.flag.geometry, p = g.attributes.position, b = this.flagBase, { W } = this.flagSize, t = this._t;
    for (let i = 0; i < p.count; i++) {
      const x = b[i * 3], y = b[i * 3 + 1], f = Math.max(0, x / W), gust = 0.8 + 0.2 * Math.sin(t * 0.6);
      p.setXYZ(i, x * (1 - 0.05 * f), y - 0.10 * f * f + Math.sin(f * 5 - t * 3) * 0.035 * f, (Math.sin(f * 7.5 - t * 4.6 + y * 0.8) * 0.17 + Math.sin(f * 13 - t * 6.5 - y * 1.6) * 0.045) * Math.pow(f, 0.7) * gust);
    }
    p.needsUpdate = true; g.computeVertexNormals();
  }
}
