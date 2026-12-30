import * as THREE from 'three';
import { createBody } from './Characters.js';

const I = new THREE.Quaternion(), Q = new THREE.Quaternion(), E = new THREE.Euler();
const SPEED = 1.75;

/** Satu karakter upacara. Depan karakter = +z pada yaw 0. */
export class Player {
  constructor(text, scene, { outfit = 'siswa', seed = 0, labelVisible = true, labelRange = 30 } = {}) {
    this.scene = scene; this.outfit = outfit;
    this.root = new THREE.Group();
    this.body = createBody(outfit, seed);
    this.root.add(this.body.root);
    const s = 1 + ((seed * 37) % 11 - 5) * 0.006; this.root.scale.setScalar(s);
    this.phase = seed * 1.7; this.walk = 0; this.pose = 'stand'; this.target = null; this.labelVisible = labelVisible; this.labelRange = labelRange;
    scene.add(this.root);
    this.label = document.createElement('div');
    this.label.className = 'label';
    this.label.textContent = text; // textContent: aman dari injeksi HTML
    document.body.appendChild(this.label);
    this._v = new THREE.Vector3();
  }

  get position() { return this.root.position; }
  setLabel(t) { this.label.textContent = t; }
  walkTo(x, z, yaw, y = 0) { this.target = { x, z, yaw, y }; }
  snapTo(x, z, yaw, y = 0) { this.root.position.set(x, y, z); this.root.rotation.y = yaw; this.target = null; this._snap = true; }

  /** Map naskah yang dibawa Pembaca UUD. */
  setFolder(on) {
    if (on && !this.folder) {
      const g = new THREE.Group(), cover = new THREE.MeshStandardMaterial({ color: 0x8c1c20, roughness: 0.55 }), paper = new THREE.MeshStandardMaterial({ color: 0xf6f3ea, roughness: 0.95 });
      for (const k of [-1, 1]) { const c = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.006, 0.25), cover); c.position.x = k * 0.085; const p = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.003, 0.235), paper); p.position.set(k * 0.084, 0.005, 0); const h = new THREE.Group(); h.add(c, p); h.rotation.z = k * 0.10; g.add(h); }
      g.position.set(0, this.body.bones.chest.getWorldPosition(this._v).y - this.root.position.y - 0.005, 0.385); g.rotation.x = 0.30; g.traverse((o) => { o.castShadow = true; });
      this.body.root.add(g); this.folder = g;
    }
    if (this.folder) this.folder.visible = on;
  }

  update(dt) {
    const t = this.target; let moving = false;
    if (t) {
      const p = this.root.position, dx = t.x - p.x, dz = t.z - p.z, dist = Math.hypot(dx, dz);
      const onStage = Math.abs(p.x) < 3.85 && Math.abs(p.z + 9) < 1.4; // naik ke panggung hanya saat benar-benar di atasnya
      p.y += ((onStage ? t.y : 0) - p.y) * Math.min(1, dt * 9);
      if (dist > 0.04) { moving = dist > 0.12; const step = Math.min(dist, SPEED * Math.min(1, 0.25 + dist) * dt); p.x += (dx / dist) * step; p.z += (dz / dist) * step; if (moving) this._turn(Math.atan2(dx, dz), dt, 7); else this._turn(t.yaw, dt, 5); } else { p.x = t.x; p.z = t.z; this._turn(t.yaw, dt, 4.5); }
    }
    this.walk += ((moving ? 1 : 0) - this.walk) * Math.min(1, dt * 7);
    this._animate(dt);
  }

  _turn(target, dt, rate) { let d = target - this.root.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); this.root.rotation.y += d * Math.min(1, dt * rate); }

  _animate(dt) {
    const { bones, poses } = this.body, w = this.walk, k = this._snap ? 1 : Math.min(1, dt * 6); this._snap = false;
    this.phase += dt * (1.3 + w * 5.6);
    const s = Math.sin(this.phase), c = Math.cos(this.phase), breath = Math.sin(this.phase * 0.9) * 0.012 * (1 - w);
    const name = w > 0.4 ? 'stand' : this.pose, hoist = name === 'hoist', a = hoist ? 0.5 + 0.5 * Math.sin(this.phase * 1.9) : 0, P = hoist ? poses.hoistA : poses[name] || poses.stand;
    for (const n of ['uarmL', 'farmL', 'handL', 'uarmR', 'farmR', 'handR', 'neck', 'head']) { Q.copy(P[n] || I); if (hoist && poses.hoistB[n]) Q.slerp(poses.hoistB[n], a); if (n.startsWith('uarm') && w > 0.01) { E.set((n === 'uarmL' ? 1 : -1) * s * 0.42 * w, 0, 0); Q.premultiply(new THREE.Quaternion().setFromEuler(E)); } (this._base ??= {})[n] ??= Q.clone(); this._base[n].slerp(Q, w > 0.05 ? Math.min(1, k * 2.5) : k); bones[n].quaternion.copy(this._base[n]); }
    const leg = (n, sn, cs) => { bones[`thigh${n}`].rotation.x = -sn * 0.46 * w; bones[`shin${n}`].rotation.x = Math.max(0, cs * 0.75 + 0.12) * w; bones[`thigh${n}`].rotation.z = (n === 'L' ? -1 : 1) * 0.07; bones[`foot${n}`].rotation.z = (n === 'L' ? 1 : -1) * 0.07; bones[`foot${n}`].rotation.x = (-0.12 * Math.max(0, cs) + 0.1 * sn) * w; };
    leg('L', s, c); leg('R', -s, -c);
    bones.chest.rotation.set(breath, s * 0.05 * w, 0); bones.spine.rotation.x = 0.02 * w;
    bones.hips.position.y = this.body.hips.y - Math.abs(s) * 0.022 * w; bones.hips.rotation.y = -s * 0.06 * w;
  }

  updateLabel(camera) {
    this._v.copy(this.root.position); this._v.y += this.body.height + 0.14;
    const far = this._v.distanceTo(camera.position) > this.labelRange; this._v.project(camera);
    if (!this.labelVisible || far || this._v.z > 1) { this.label.style.display = 'none'; return; }
    this.label.style.display = 'block';
    this.label.style.transform = `translate(${(this._v.x * 0.5 + 0.5) * window.innerWidth}px,${(-this._v.y * 0.5 + 0.5) * window.innerHeight}px) translate(-50%,-100%)`;
  }

  dispose() { this.scene.remove(this.root); this.body.skeleton.dispose(); this.label.remove(); }
}
