import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const C = new THREE.Color();

/** Mengumpulkan banyak kotak/bentuk per bahan lalu menggabungkannya jadi satu mesh (hemat draw call). */
export class GeoBuilder {
  constructor() { this.parts = {}; this.m = new THREE.Matrix4(); }

  add(mat, geo, color = 0xffffff, matrix = this.m) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.color) {
      C.set(color); const n = g.attributes.position.count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { a[i * 3] = C.r; a[i * 3 + 1] = C.g; a[i * 3 + 2] = C.b; }
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    }
    g.applyMatrix4(matrix);
    (this.parts[mat] ??= []).push(g);
  }

  /** Kotak dengan UV dalam meter. (x,y,z) = pusat. `ao` menggelapkan bagian bawah secara halus. */
  box(mat, w, h, d, x, y, z, color = 0xffffff, ao = 0) {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv, col = new Float32Array(p.count * 3);
    C.set(color);
    for (let i = 0; i < p.count; i++) {
      const X = p.getX(i) + x, Y = p.getY(i) + y, Z = p.getZ(i) + z;
      const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
      if (ax > 0.5) uv.setXY(i, Z, Y); else if (ay > 0.5) uv.setXY(i, X, Z); else uv.setXY(i, X, Y);
      const k = ao && p.getY(i) < 0 ? 1 - ao : 1;
      col[i * 3] = C.r * k; col[i * 3 + 1] = C.g * k; col[i * 3 + 2] = C.b * k;
      p.setXYZ(i, X, Y, Z);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.add(mat, g);
  }

  build(parent, mats, { cast = true, noCast = [] } = {}) {
    for (const [k, list] of Object.entries(this.parts)) {
      const mesh = new THREE.Mesh(mergeGeometries(list), mats[k]);
      mesh.castShadow = cast && !noCast.includes(k); mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false; parent.add(mesh);
    }
    this.parts = {};
  }
}
