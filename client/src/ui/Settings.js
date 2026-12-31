import { TOUCH } from '../game/SceneManager.js';

const KEY = 'upacara.settings';
const DEFAULTS = { quality: TOUCH ? 'low' : 'medium', sensitivity: 1 }; // HP mulai dari Rendah; bisa dinaikkan sendiri

/** Preferensi tampilan lokal saja (tidak ada profil/progres pemain). */
export class Settings {
  constructor(onChange) {
    this.onChange = onChange;
    this.values = { ...DEFAULTS };
    try { Object.assign(this.values, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* abaikan */ }
    if (!['low', 'medium', 'high'].includes(this.values.quality)) this.values.quality = 'medium';
    this.gfx = document.getElementById('gfx');
    this.sens = document.getElementById('sens');
    this.gfx.value = this.values.quality;
    this.sens.value = this.values.sensitivity;
    this.gfx.addEventListener('change', () => this._save());
    this.sens.addEventListener('input', () => this._save());
    this.onChange(this.values);
  }
  /** Turunkan satu tingkat (dipanggil saat game terasa berat). Mengembalikan false bila sudah paling rendah. */
  lower() {
    const i = ['low', 'medium', 'high'].indexOf(this.values.quality);
    if (i <= 0) return false;
    this.gfx.value = ['low', 'medium', 'high'][i - 1]; this._save(); return true;
  }
  _save() {
    this.values = { quality: this.gfx.value, sensitivity: parseFloat(this.sens.value) };
    try { localStorage.setItem(KEY, JSON.stringify(this.values)); } catch { /* abaikan */ }
    this.onChange(this.values);
  }
}
