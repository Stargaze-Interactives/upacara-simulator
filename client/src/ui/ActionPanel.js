import { $ } from './dom.js';
import { actionFor, narrationFor, pullValue, PULL_BEAT_MS } from '../ceremony/engine.js';

/** Bagian bawah tengah: teks protokol dan tombol aksi sesuai peran (sentuh, klik, atau Spasi). */
export class ActionPanel {
  constructor({ onAct }) {
    this.onAct = onAct; this.idx = -1; this.reset(-1);
    this.btn = $('btn-act');
    // pointerdown: respons langsung di HP. click dengan detail 0 = keyboard / pembaca layar.
    this.btn.addEventListener('pointerdown', (e) => { if (e.button === 0) this.press(); });
    this.btn.addEventListener('click', (e) => { if (e.detail === 0) this.press(); });
    this.btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  reset(idx) { this.idx = idx; this.act = { idx, done: false, pulls: 0, at: 0 }; this._note = null; }

  press() {
    const a = this.action; if (!a || !this.enabled) return;
    const t = Date.now();
    if (a.type === 'pose') { if (this.act.done) return; this.act = { ...this.act, done: true, at: t }; }
    else {
      if (t - this.act.at < 450) return; // menekan membabi buta tidak menambah tarikan
      const v = pullValue(this.phase);
      this.act = { ...this.act, pulls: this.act.pulls + v, at: t };
      this._note = { text: v === 1 ? 'Pas!' : 'Kurang pas, ikuti lingkarannya', until: t + 700, good: v === 1 };
      this.btn.classList.remove('hit'); void this.btn.offsetWidth; this.btn.classList.add('hit');
    }
    navigator.vibrate?.(15);
    this.onAct(this.act);
  }

  /** Dipanggil tiap frame. count = {done, total} pemain manusia yang sudah melakukan aksi pose. */
  update({ view, status, role, commander, solo, names, solved, count }) {
    const key = status === 'completed' ? 'selesai' : view.stage.key, running = status === 'running';
    if (view.stage.idx !== this.idx) this.reset(view.stage.idx);
    const say = narrationFor(key, view.elapsed, names, solved);
    this._say(status === 'paused' ? ['Upacara dijeda', say?.[0] ?? ''] : say ?? [view.stage.label, view.stage.instruction]);

    let a = key === 'selesai' ? null : actionFor(key, role);
    if (key === 'menyiapkan_barisan' && (commander || solo)) a = null; // pemberi aba-aba memakai tombol "Siap, gerak!"
    this.action = a; this.enabled = running;
    this.phase = (view.elapsed % PULL_BEAT_MS) / PULL_BEAT_MS;
    const pull = a?.type === 'pull', done = a?.type === 'pose' && this.act.done, note = this._note && this._note.until > Date.now() ? this._note : null;
    this.btn.classList.toggle('hidden', !a);
    this.btn.classList.toggle('pull', pull); this.btn.classList.toggle('done', done);
    this.btn.disabled = !running;
    this._text(this.btn.lastElementChild, a ? (done ? a.done : a.label) : '');
    if (pull) this.btn.firstElementChild.style.transform = `scale(${1 + (1 - this.phase) * 0.8})`;

    const others = count && count.total > 1 && a?.type === 'pose' ? `${count.done} dari ${count.total} pemain sudah` : '';
    const idle = key === 'laporan' && !commander ? 'Tetap sikap sempurna dan simak laporannya.' : key === 'menyiapkan_barisan' && commander ? (!solo && count?.total ? `${count.done} dari ${count.total} pemain sudah siap.` : 'Tekan bila barisan sudah siap.') : '';
    const hint = note?.text ?? (done ? others : a ? [a.hint, others].filter(Boolean).join(' ') : idle);
    this._text($('act-hint'), hint);
    $('act-hint').classList.toggle('hidden', !hint);
    $('act-hint').classList.toggle('good', !!note?.good);
  }

  _text(n, t) { if (n.textContent !== t) n.textContent = t; }
  _say([title, sub]) {
    if (this._line === title && this._sub === sub) return;
    const fresh = this._line !== title; this._line = title; this._sub = sub;
    $('nar-title').textContent = title; $('nar-sub').textContent = sub || '';
    if (fresh) { const n = $('narrator'); n.classList.remove('in'); void n.offsetWidth; n.classList.add('in'); }
  }
}
