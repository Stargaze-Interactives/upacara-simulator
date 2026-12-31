import { $, el } from './dom.js';
import { ALINEA } from '../ceremony/preamble.js';
import { moveItem } from '../ceremony/engine.js';

/** Minigame: menyusun empat alinea Pembukaan UUD 1945. Satu pemain menyusun, yang lain melihat langsung. */
export class Puzzle {
  constructor({ onMove, onSubmit }) {
    this.cb = { onMove, onSubmit }; this.hidden = false; this.order = null; this.key = ''; this.pending = 0;
    $('pz-check').addEventListener('click', () => this._submit());
    $('pz-hide').addEventListener('click', () => { this.hidden = true; this._vis(); });
    $('pz-show').addEventListener('click', () => { this.hidden = false; this._vis(); });
  }

  /** state: baris ceremony_state; reader: pemain yang bertugas; mine: apakah saya petugasnya. */
  update({ active, state, reader, mine, paused }) {
    if (!active || !state?.puzzle_order) { if (this.active) { this.active = false; this.key = ''; this.hidden = false; this._msg(''); this._vis(); } return; }
    if (!this.pending) this.order = state.puzzle_order;
    const can = mine && !state.puzzle_solved && !paused;
    const key = JSON.stringify([this.order, state.puzzle_solved, can, reader?.user_id, state.puzzle_attempts]);
    if (this.active && key === this.key) return;
    this.active = true; this.key = key; this.can = can; this.solved = state.puzzle_solved;
    $('pz-info').textContent = this.solved ? 'Susunan sudah benar. Silakan dibacakan, lalu Pemimpin menekan "Lanjut".'
      : mine ? `Tugasmu: urutkan keempat alinea. ${matchMedia('(pointer: coarse)').matches ? 'Pakai tombol panah, ketuk kartu untuk membaca lengkap.' : 'Seret kartu atau pakai tombol panah. Klik kartu untuk membaca lengkap.'}` : reader ? `${reader.display_name} sedang menyusun alinea.` : 'Menunggu pemain untuk menyusun alinea.';
    if (this.solved) this._msg('Benar! Keempat alinea sudah berurutan.', 'ok');
    else if (!mine && state.puzzle_attempts) this._msg(`Percobaan: ${state.puzzle_attempts}`);
    $('pz-check').classList.toggle('hidden', !can);
    this._render(); this._vis();
  }

  _vis() { $('puzzle').classList.toggle('hidden', !this.active || this.hidden); $('pz-show').classList.toggle('hidden', !this.active || !this.hidden); }
  _msg(t, cls = '') { $('pz-msg').textContent = t; $('pz-msg').className = cls; }

  _render() {
    const list = $('pz-list'); list.replaceChildren();
    this.order.forEach((id, i) => {
      const li = el('li', { class: this.can ? 'can' : '' }, el('span', { class: 'no' }, i + 1), el('span', { class: 'tx' + (this.open === id ? ' open' : ''), onclick: () => { this.open = this.open === id ? null : id; this._render(); } }, ALINEA[id]));
      if (this.can) {
        const b = (t, to, label) => el('button', { disabled: to < 0 || to > 3, 'aria-label': label, onclick: () => this._move(i, to) }, t);
        li.append(el('span', { class: 'mv' }, b('▲', i - 1, `Naikkan kartu ${i + 1}`), b('▼', i + 1, `Turunkan kartu ${i + 1}`)));
        li.draggable = true;
        li.addEventListener('dragstart', (e) => { this.from = i; li.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); });
        li.addEventListener('dragend', () => { this.from = null; li.classList.remove('drag'); });
        li.addEventListener('dragover', (e) => { if (this.from != null) { e.preventDefault(); li.classList.add('over'); } });
        li.addEventListener('dragleave', () => li.classList.remove('over'));
        li.addEventListener('drop', (e) => { e.preventDefault(); if (this.from != null) this._move(this.from, i); });
      }
      list.append(li);
    });
  }

  async _run(fn) { this.pending++; try { return await fn(); } finally { this.pending--; this.key = ''; } }
  _move(from, to) {
    const next = moveItem(this.order, from, to); if (next === this.order) return;
    this.order = next; this._msg(''); this._render();
    this._run(() => this.cb.onMove(next));
  }
  async _submit() {
    if (!this.can) return;
    $('pz-check').disabled = true;
    try { const n = await this._run(() => this.cb.onSubmit(this.order)); if (n != null && n < 4) this._msg(n ? `Belum tepat. ${n} dari 4 alinea sudah di posisi yang benar.` : 'Belum tepat. Belum ada alinea di posisi yang benar.', 'no'); } finally { $('pz-check').disabled = false; }
  }
}
