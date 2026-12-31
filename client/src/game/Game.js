import * as THREE from 'three';
import { SceneManager } from './SceneManager.js';
import { SchoolEnvironment } from './SchoolEnvironment.js';
import { CameraController } from './CameraController.js';
import { CeremonyRenderer } from './CeremonyRenderer.js';
import { loadCharacters } from './Characters.js';

/** Sudut pandang yang bisa dipilih pemain. */
export const VIEWS = ['Karakterku', 'Bendera', 'Lapangan'];

/** Memiliki loop render. Mode 'idle' = kamera berputar di layar judul/lobi; 'session' = mengikuti karakter sendiri. */
export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.sm = new SceneManager(canvas);
    this.env = new SchoolEnvironment(this.sm.scene);
    this.cam = new CameraController(this.sm.camera, canvas, this.env.colliders);
    this.ceremony = new CeremonyRenderer(this.sm.scene, this.env);
    this.clock = new THREE.Clock();
    this.mode = 'idle';
    this.view = 0; // indeks VIEWS
    this._snapCam = false;
    this.ready = loadCharacters();
    this.sm.camera.position.set(0, 12, 40);
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  applySettings({ quality, sensitivity }) {
    this.sm.setQuality(quality);
    this.env.setQuality(quality);
    this.cam.sensitivity = sensitivity;
  }

  enterSession() {
    if (this.mode === 'session') return;
    this.mode = 'session'; this.view = 0;
    this.cam.enabled = true;
    this._graceUntil = performance.now() + 10000;
    this._faceYaw = null; this._turnLeft = 0;
    this._snapCam = true;
    const s = this.ceremony.mySlot;
    this.cam.yaw = s ? s.yaw + Math.PI : 0; // kamera di belakang karakter
  }

  leaveSession() {
    this.mode = 'idle';
    this.cam.enabled = false;
    this.ceremony.clear();
    this.env.setFlagRaise(1);
  }

  setView(i) { this._snapCam = i === 0 && this.view !== 0; this.view = i; }
  nextView() { this.setView((this.view + 1) % VIEWS.length); return VIEWS[this.view]; }

  /** Kamera tetap untuk melihat bendera atau seluruh lapangan. */
  _fixedView(dt) {
    const c = this.sm.camera, tall = c.aspect < 1, k = 1 - Math.exp(-dt * 4);
    this._look ??= new THREE.Vector3(0, 2, -9); this._to ??= new THREE.Vector3();
    const [p, l] = this.view === 1
      ? [[3.4, 1.9, tall ? -2.5 : -4.5], [0.4, Math.max(0.6, this.env.flag.position.y - (tall ? 2.6 : 1.7)), -14]] // bendera di paruh atas layar, di atas teks protokol
      : [[tall ? 9 : 11, tall ? 9 : 7, tall ? 17 : 12], [0, tall ? 0.6 : 1, -4.5]];
    c.position.lerp(this._to.fromArray(p), k); this._look.lerp(this._to.fromArray(l), k); c.lookAt(this._look);
  }

  /** Kamera ikut berputar saat karakter sendiri berganti arah hadap (mis. Pemimpin berbalik ke bendera). */
  _followTurn(me, dt) {
    const yaw = me.target?.yaw;
    if (yaw == null) return;
    if (this._faceYaw != null && yaw !== this._faceYaw) { const d = yaw - this._faceYaw; this._turnLeft += Math.atan2(Math.sin(d), Math.cos(d)); }
    this._faceYaw = yaw;
    const step = this._turnLeft * Math.min(1, dt * 2.2);
    this.cam.yaw += step; this._turnLeft -= step;
  }

  /** Bila di bawah 22 fps selama dua kali 6 detik berturut-turut, minta kualitas diturunkan. Masa pemuatan awal tidak dihitung. */
  _watchSpeed() {
    const t = performance.now(), gap = t - (this._last ?? t); this._last = t;
    this._graceUntil ??= t + 12000;
    if (gap > 1500 || document.hidden || t < this._graceUntil) { this._t0 = null; this._slow = 0; return; }
    if (this._t0 == null) { this._t0 = t; this._n = 0; return; }
    this._n++;
    if (t - this._t0 < 6000) return;
    const fps = (this._n * 1000) / (t - this._t0); this._t0 = null; this.fps = fps;
    this._slow = fps < 22 ? (this._slow || 0) + 1 : 0;
    if (this._slow >= 2) { this._slow = 0; this.onSlow?.(); }
  }

  _loop() {
    requestAnimationFrame(this._loop);
    const dt = Math.min(this.clock.getDelta(), 0.12);
    this.env.update(dt);
    this._watchSpeed();
    if (this.mode === 'session') {
      this.ceremony.update(dt, this.sm.camera);
      const me = this.ceremony.get(this.ceremony.myId);
      if (me) this._followTurn(me, dt);
      if (this.view) this._fixedView(dt);
      else if (me) { this.cam.update(dt, me.position, this._snapCam); this._snapCam = false; }
    } else {
      const t = performance.now() / 1000 * 0.05;
      this.sm.camera.position.set(Math.sin(t) * 17, 5.2 + Math.sin(t * 0.7) * 1.4, 9 + Math.cos(t) * 11);
      this.sm.camera.lookAt(0, 3.4, -12);
    }
    this.sm.render(dt);
  }
}
