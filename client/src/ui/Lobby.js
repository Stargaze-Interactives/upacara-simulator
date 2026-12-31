import { $, el } from './dom.js';
import { ROLE_LABELS, ROLE_ORDER, STALE_MS, isSolo, missingRequiredRoles } from '../ceremony/engine.js';

const CONN = { connecting: 'Menyambung…', online: 'Terhubung', reconnecting: 'Menyambung ulang…' };

/** Layar lobi: kode sesi, pemain, pilih peran, mulai upacara. */
export class Lobby {
  constructor({ onClaim, onRelease, onStart, onLeave, onClose, onAvatar }) {
    this.el = $('lobby');
    this.cb = { onClaim, onRelease };
    $('start').addEventListener('click', onStart);
    $('leave').addEventListener('click', onLeave);
    $('close').addEventListener('click', onClose);
    for (const a of ['siswa', 'siswi']) $(`avatar-${a}`).addEventListener('click', () => onAvatar(a));
    $('copy-code').addEventListener('click', () => navigator.clipboard?.writeText($('lobby-code').textContent).then(() => { $('copy-code').textContent = 'Tersalin'; setTimeout(() => { $('copy-code').textContent = 'Salin kode'; }, 1500); }));
    $('invite-btn').addEventListener('click', () => this._invite());
  }
  /** Bagikan link yang langsung mengisi kode sesi. HP: menu bagikan bawaan; laptop: salin link. */
  async _invite() {
    const b = $('invite-btn'), code = $('lobby-code').textContent, url = `${location.origin}${location.pathname}?kode=${code}`;
    const say = (t) => { b.textContent = t; setTimeout(() => { b.textContent = 'Undang teman'; }, 1800); };
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: 'Upacara Simulator', text: `Ayo ikut upacara di sesiku! Kode: ${code}`, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); say('Link tersalin'); } catch { prompt('Salin link undangan ini:', url); }
  }
  show() { this.el.classList.remove('hidden'); }
  hide() { this.el.classList.add('hidden'); }
  error(m) { $('lobby-error').textContent = m || ''; }

  render(data, conn, uid, now) {
    const { session, players, roles } = data;
    if (!session) return;
    const me = players.find((p) => p.user_id === uid);
    const isOwner = session.owner_id === uid;
    const canControl = isOwner || me?.role_key === 'pemimpin';
    $('lobby-code').textContent = session.code;
    $('lobby-conn').textContent = `Koneksi: ${CONN[conn]}`;
    $('lobby-count').textContent = players.length;
    for (const a of ['siswa', 'siswi']) $(`avatar-${a}`).classList.toggle('chosen', (me?.avatar || 'siswa') === a);

    // Bangun ulang daftar hanya bila isinya berubah, supaya tombol tidak diganti saat sedang diklik.
    const on = (p, ms) => now - Date.parse(p.last_seen) < ms;
    const key = JSON.stringify([uid, session.owner_id, session.required_roles, roles.length, players.map((p) => [p.user_id, p.display_name, p.role_key, on(p, 45000), on(p, STALE_MS)])]);
    if (key !== this.key) { this.key = key; this._lists(data, me, uid, on, isSolo(players, now)); }

    const missing = missingRequiredRoles(players, session.required_roles, now);
    $('start').classList.toggle('hidden', !canControl);
    $('start').disabled = missing.length > 0;
    $('close').classList.toggle('hidden', !isOwner);
    $('lobby-hint').textContent = missing.length
      ? `Belum bisa mulai. Peran wajib kosong/offline: ${missing.map((m) => ROLE_LABELS[m]).join(', ')}.`
      : isSolo(players, now) ? 'Kamu main sendirian: bebas pilih peran apa saja, sisanya diisi AI. Kamu yang menekan "Lanjut".'
      : canControl ? 'Semua peran wajib terisi. Siap dimulai.' : 'Menunggu owner atau Pemimpin Upacara memulai.';
  }

  _lists({ session, players, roles }, me, uid, on, solo) {
    const roleBox = $('lobby-roles'); roleBox.replaceChildren();
    for (const r of roles.slice().sort((a, b) => ROLE_ORDER.indexOf(a.key) - ROLE_ORDER.indexOf(b.key))) {
      const holders = players.filter((p) => p.role_key === r.key);
      const mine = me?.role_key === r.key;
      const active = holders.filter((h) => on(h, STALE_MS));
      const full = active.length >= r.max_count && !mine;
      const required = !solo && session.required_roles.includes(r.key);
      roleBox.append(el('div', { class: 'role-row' },
        el('div', { class: 'role-info' },
          el('b', {}, r.label, required ? ' *' : ''),
          el('small', {}, ` ${holders.length}/${r.max_count}`),
          el('div', { class: 'holders' }, holders.map((h) => h.display_name).join(', ') || (required ? 'Wajib diisi pemain' : r.key === 'pembaca' ? (solo ? 'Kosong → alinea tetap kamu yang susun' : 'Kosong → alinea disusun pemain lain') : 'Kosong → diisi AI'))),
        mine
          ? el('button', { class: 'mini secondary', onclick: () => this.cb.onRelease() }, 'Lepas')
          : el('button', { class: 'mini', disabled: full, onclick: () => this.cb.onClaim(r.key) }, full ? 'Penuh' : 'Ambil')));
    }

    const list = $('lobby-players'); list.replaceChildren();
    for (const p of players.slice().sort((a, b) => Date.parse(a.joined_at) - Date.parse(b.joined_at))) {
      const online = on(p, 45000);
      list.append(el('li', {},
        el('span', { class: 'dot ' + (online ? 'on' : 'off') }),
        p.display_name, p.user_id === uid ? ' (kamu)' : '',
        p.user_id === session.owner_id ? ' · owner' : '',
        el('small', {}, ' — ', p.role_key ? ROLE_LABELS[p.role_key] : 'belum memilih peran (jadi peserta)')));
    }
  }
}
