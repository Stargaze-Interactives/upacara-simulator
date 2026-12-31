import * as THREE from 'three';

/** Kamera orbit orang ketiga: seret mouse/jari untuk memutar, roda atau cubit dua jari untuk zoom. Tanpa pointer lock (HUD butuh klik). */
export class CameraController {
  constructor(camera, canvas, colliders) {
    this.camera = camera;
    this.colliders = colliders;
    this.yaw = 0;
    this.pitch = 0.2;
    this.distance = 4.6;
    this.sensitivity = 1;
    this.enabled = false;
    this._target = new THREE.Vector3();
    this._pos = new THREE.Vector3();
    const pts = new Map(); // jari/mouse yang sedang menekan → posisi terakhir
    const gap = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    canvas.addEventListener('pointerdown', (e) => { pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); });
    for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, (e) => pts.delete(e.pointerId));
    window.addEventListener('blur', () => pts.clear());
    window.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y, before = pts.size === 2 ? gap() : 0;
      p.x = e.clientX; p.y = e.clientY;
      if (!this.enabled) return;
      if (before) { this.distance = Math.min(16, Math.max(1.6, this.distance - (gap() - before) * 0.02)); return; }
      const k = (e.pointerType === 'touch' ? 0.007 : 0.005) * this.sensitivity;
      this.yaw -= dx * k;
      this.pitch = Math.min(1.2, Math.max(-0.1, this.pitch + dy * k));
    });
    canvas.addEventListener('wheel', (e) => {
      if (!this.enabled) return;
      this.distance = Math.min(16, Math.max(1.6, this.distance + Math.sign(e.deltaY) * 0.6));
    }, { passive: true });
  }

  _inside(x, y, z) {
    if (y > 8) return false;
    for (const c of this.colliders) if (x > c.minX && x < c.maxX && z > c.minZ && z < c.maxZ) return true;
    return false;
  }

  update(dt, pos, snap = false) {
    this._target.set(pos.x, pos.y + 1.45, pos.z);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const dir = new THREE.Vector3(Math.sin(this.yaw) * cp, sp, Math.cos(this.yaw) * cp);
    let dist = this.distance;
    for (let s = 1; s <= 12; s++) {
      const t = (s / 12) * this.distance;
      if (this._inside(this._target.x + dir.x * t, this._target.y + dir.y * t, this._target.z + dir.z * t)) { dist = Math.max(1.2, t - 0.6); break; }
    }
    this._pos.copy(this._target).addScaledVector(dir, dist);
    this._pos.y = Math.max(0.4, this._pos.y);
    if (snap) this.camera.position.copy(this._pos);
    else this.camera.position.lerp(this._pos, 1 - Math.exp(-dt * 10));
    this.camera.lookAt(this._target);
  }
}
