import * as THREE from 'three';
import { SceneManager } from './SceneManager.js';
import { SchoolEnvironment } from './SchoolEnvironment.js';
import { CameraController } from './CameraController.js';
import { CeremonyRenderer } from './CeremonyRenderer.js';
import { loadCharacters } from './Characters.js';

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
    this.mode = 'session';
    this.cam.enabled = true;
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

  /** Bila rata-rata di bawah 22 fps selama 6 detik, minta kualitas grafik diturunkan. */
  _watchSpeed() {
    const t = performance.now(), gap = t - (this._last ?? t); this._last = t;
    if (gap > 1500 || document.hidden) { this._t0 = null; return; } // tab baru aktif lagi
    if (this._t0 == null) { this._t0 = t; this._n = 0; return; }
    this._n++;
    if (t - this._t0 < 6000) return;
    const fps = (this._n * 1000) / (t - this._t0); this._t0 = null; this.fps = fps;
    if (fps < 22) this.onSlow?.();
  }

  _loop() {
    requestAnimationFrame(this._loop);
    const dt = Math.min(this.clock.getDelta(), 0.12);
    this.env.update(dt);
    this._watchSpeed();
    if (this.mode === 'session') {
      this.ceremony.update(dt, this.sm.camera);
      const me = this.ceremony.get(this.ceremony.myId);
      if (me) { this.cam.update(dt, me.position, this._snapCam); this._snapCam = false; }
    } else {
      const t = performance.now() / 1000 * 0.05;
      this.sm.camera.position.set(Math.sin(t) * 17, 5.2 + Math.sin(t * 0.7) * 1.4, 9 + Math.cos(t) * 11);
      this.sm.camera.lookAt(0, 3.4, -12);
    }
    this.sm.render(dt);
  }
}
