import { $, el } from './dom.js';
import { ROLE_LABELS, commandLabel } from '../ceremony/engine.js';

const STATUS = { lobby: 'Lobi', running: 'Berlangsung', paused: 'Dijeda', completed: 'Selesai', closed: 'Ditutup' };

/** HUD saat upacara. DOM dibuat sekali; per frame hanya teks/lebar yang diperbarui. */
export class CeremonyHUD {
  constructor({ onNext, onPause, onResume, onReset, onSettings, onView }) {
    this.root = $('hud');
    $('btn-next').addEventListener('click', onNext);
    $('btn-pause').addEventListener('click', onPause);
    $('btn-resume').addEventListener('click', onResume);
    $('btn-reset').addEventListener('click', () => { if (confirm('Hentikan upacara dan kembali ke lobi untuk semua pemain?')) onReset(); });
    $('btn-view').addEventListener('click', onView);
    $('open-settings').addEventListener('click', onSettings);
    this._bar = null;
  }
  show() { this.root.classList.remove('hidden'); }
  hide() { this.root.classList.add('hidden'); }

  toast(msg, bad = false) {
    const t = el('div', { class: bad ? 'toast bad' : 'toast', role: 'status' }, msg);
    $('toasts').append(t);
    setTimeout(() => t.remove(), 4000);
  }

  setPeople(players, uid) {
    const me = players.find((p) => p.user_id === uid);
    $('hud-me').textContent = me?.display_name ?? '';
    $('hud-role').textContent = me?.role_key ? ROLE_LABELS[me.role_key] : 'Peserta Upacara';
    $('hud-players').textContent = `Pemain: ${players.length}`;
  }

  update({ view, status, canControl, commander, conn, stages, solved }) {
    $('hud-status').textContent = STATUS[status] ?? status;
    $('hud-conn').className = 'dot ' + (conn === 'online' ? 'on' : 'off');
    $('hud-conn').title = conn === 'online' ? 'Terhubung' : 'Menyambung ulang…';
    if (status === 'completed') {
      $('stage-title').textContent = 'Upacara selesai';
      $('stage-time').textContent = '';
    } else {
      $('stage-title').textContent = `${view.number}/${view.total} · ${view.stage.label}`;
      const s = view.remainingMs != null ? Math.ceil(view.remainingMs / 1000) : null;
      $('stage-time').textContent = status === 'paused' ? 'Dijeda' : s != null ? `${s} dtk` : 'Menunggu';
    }
    if (!this._bar || this._bar.length !== stages.length) {
      const bar = $('stage-bar'); bar.replaceChildren();
      this._bar = stages.map(() => bar.appendChild(el('span', {})));
    }
    this._bar.forEach((s, i) => {
      const done = status === 'completed' || i < view.stage.idx;
      s.className = done ? 'done' : i === view.stage.idx ? 'cur' : '';
    });
    const manual = !view.auto && status === 'running';
    $('btn-next').textContent = commander ? commandLabel(view.stage.key, solved) : 'Lanjut';
    $('btn-next').classList.toggle('secondary', !commander || (view.stage.key === 'pembacaan_teks' && !solved));
    $('btn-next').classList.toggle('hidden', !(canControl && manual));
    $('btn-pause').classList.toggle('hidden', !(canControl && status === 'running'));
    $('btn-resume').classList.toggle('hidden', !(canControl && status === 'paused'));
    $('btn-reset').classList.toggle('hidden', !canControl);
    $('btn-reset').textContent = status === 'completed' ? 'Kembali ke lobi' : 'Hentikan';
  }
}
