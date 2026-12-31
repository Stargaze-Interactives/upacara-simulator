import { Player } from './Player.js';
import { slotFor, poseWithAction, yawFor, flagRaise, pulledRaise } from '../ceremony/engine.js';

const hash = (s) => { let h = 7; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 9973; return h; };
function outfitFor(e) {
  const f = e.avatar === 'siswi';
  if (e.role === 'pembina') return 'pembina';
  if (e.role === 'pengibar') return f ? 'pengibarPutri' : 'pengibar';
  if (e.role === 'pemimpin' || e.role === 'pembaca') return f ? 'petugasPutri' : 'petugas';
  return f ? 'siswi' : 'siswa';
}
/** Titik awal berjalan: petugas datang dari samping, peserta dari belakang barisan. */
function spawnFor(role, s, i) {
  if (role === 'pemimpin') return [9, -3];
  if (role === 'pembina') return [-11, -9];
  if (role === 'pembaca') return [14, -5.5];
  if (role === 'pengibar') return [9 + i * 1.2, s.z];
  return [s.x, s.z + 9];
}

/** Menggambar roster upacara di dunia 3D. Logika upacara ada di ceremony/engine.js (terpisah dari render). */
export class CeremonyRenderer {
  constructor(scene, env) {
    this.scene = scene; this.env = env;
    this.chars = new Map(); // id → { player, entry }
    this.myId = null;
  }

  /** Sinkronkan karakter dengan roster (tambah/hapus/ubah). snap=true → langsung ke posisi (masuk di tengah upacara). */
  setRoster(roster, myId, snap) {
    this.myId = myId;
    const ids = new Set(roster.map((r) => r.id));
    for (const [id, c] of this.chars) if (!ids.has(id)) { c.player.dispose(); this.chars.delete(id); }
    const counters = {};
    for (const entry of roster) {
      const i = counters[entry.role] = (counters[entry.role] ?? -1) + 1;
      const slot = slotFor(entry, i);
      let c = this.chars.get(entry.id);
      if (c && c.player.outfit !== outfitFor(entry)) { c.player.dispose(); this.chars.delete(entry.id); c = null; }
      if (!c) {
        const show = !(entry.ai && entry.role === 'peserta');
        const player = new Player(this._label(entry), this.scene, { labelVisible: show, labelRange: entry.ai ? 11 : 30, outfit: outfitFor(entry), seed: hash(entry.id) });
        const [sx, sz] = spawnFor(entry.role, slot, i);
        player.snapTo(snap ? slot.x : sx, snap ? slot.z : sz, slot.yaw, snap ? slot.y ?? 0 : 0);
        if (entry.role === 'pembaca') player.setFolder(true);
        c = { player, entry, slot, i };
        this.chars.set(entry.id, c);
      } else {
        c.player.setLabel(this._label(entry));
        c.entry = entry; c.slot = slot; c.i = i;
      }
      c.player.walkTo(slot.x, slot.z, slot.yaw, slot.y ?? 0);
    }
  }

  _label(e) {
    const who = e.id === this.myId ? `${e.name} (kamu)` : e.name;
    const r = e.role === 'peserta' ? 'Peserta' : e.role === 'pemimpin' ? 'Pemimpin' : e.role === 'pembina' ? 'Pembina' : e.role === 'pembaca' ? 'Pembaca UUD' : 'Pengibar';
    return e.ai ? `${r} (AI)` : `${who} · ${r}`;
  }

  /** Dipanggil tiap frame dengan tampilan tahap dari engine. */
  applyView(view, stages, done = false, { acts = null, pullers = 0, pulls = 0 } = {}) {
    const key = view.stage.key;
    for (const c of this.chars.values()) {
      c.player.pose = done ? 'stand' : poseWithAction(key, c.entry, c.i, acts?.get(c.entry.id), pullers > 0);
      if (c.player.target) c.player.target.yaw = (done ? null : yawFor(key, c.entry.role)) ?? c.slot.yaw;
      if (c.player.folder) c.player.folder.visible = !done && key === 'pembacaan_teks' && c.player.walk < 0.1;
    }
    let up = flagRaise(key, view.stage.idx, stages, view.progress);
    if (key === 'pengibaran' && pullers > 0 && !done) { // ditarik pemain: halus dan tidak pernah turun lagi
      const goal = Math.max(this._up ?? 0, pulledRaise(view.progress, pulls, pullers));
      up = this._up = (this._up ?? 0) + (goal - (this._up ?? 0)) * 0.07;
    } else this._up = key === 'pengibaran' ? up : 0;
    this.env.setFlagRaise(up);
  }

  get(id) { return this.chars.get(id)?.player ?? null; }
  get mySlot() { return this.chars.get(this.myId)?.slot ?? null; }

  update(dt, camera) {
    for (const c of this.chars.values()) { c.player.update(dt); c.player.updateLabel(camera); }
  }

  clear() {
    for (const c of this.chars.values()) c.player.dispose();
    this.chars.clear();
  }
}
