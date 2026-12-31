import { USERNAME_RE } from '../config.js';
import { $ } from './dom.js';

/** Layar judul: buat sesi / gabung dengan kode / masuk kembali. */
export class MainMenu {
  constructor({ onCreate, onJoin, onResume }, configured) {
    this.el = $('menu'); this.name = $('username'); this.code = $('code'); this.err = $('menu-error');
    this.buttons = [$('create'), $('join'), $('resume')];
    const getName = () => {
      const n = this.name.value.trim().replace(/\s+/g, ' ');
      if (!USERNAME_RE.test(n)) { this.error('Nama harus 3–20 karakter: huruf, angka, garis bawah, spasi.'); return null; }
      return n;
    };
    $('create').addEventListener('click', () => { const n = getName(); if (n) this._run(onCreate(n)); });
    $('join').addEventListener('click', () => {
      const n = getName(); if (!n) return;
      const c = this.code.value.trim().toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(c)) return this.error('Kode sesi terdiri dari 6 huruf/angka.');
      this._run(onJoin(c, n));
    });
    $('resume').addEventListener('click', () => this._run(onResume()));
    $('conn-status').textContent = configured
      ? 'Server: siap (Supabase terkonfigurasi)'
      : 'Server: BELUM dikonfigurasi. Isi VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY (lihat README).';
    if (!configured) this.buttons.forEach((b) => (b.disabled = true));
  }
  async _run(promise) {
    this.error(''); this.buttons.forEach((b) => (b.disabled = true));
    try { await promise; } catch (e) { this.error(e.userMessage || String(e.message || e)); }
    finally { this.buttons.forEach((b) => (b.disabled = false)); }
  }
  setResume(info) {
    const b = $('resume');
    b.classList.toggle('hidden', !info);
    if (info) b.textContent = `Masuk kembali ke sesi ${info.code} sebagai ${info.name}`;
  }
  /** Datang dari link undangan: kode sudah terisi, tinggal isi nama. */
  setInvite(code, name) {
    $('invite').classList.toggle('hidden', !code);
    this.el.classList.toggle('invited', !!code);
    if (!code) return;
    $('invite').textContent = `Kamu diundang ke sesi ${code}. Isi nama, lalu tekan "Gabung sesi".`;
    this.code.value = code; if (name && !this.name.value) this.name.value = name;
  }
  error(m) { this.err.textContent = m; }
  show() { this.el.classList.remove('hidden'); }
  hide() { this.el.classList.add('hidden'); }
}
