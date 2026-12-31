import { supabase, rpc } from './supabase.js';
import { HEARTBEAT_MS } from '../config.js';

/** Menyimpan state sesi (dibaca dari tabel, diperbarui lewat Realtime) dan mengirim perintah lewat RPC. */
export class SessionClient {
  constructor(userId) {
    this.userId = userId;
    this.data = { session: null, players: [], state: null, stages: [], roles: [] };
    this.conn = 'connecting'; // connecting | online | reconnecting
    this.offset = 0;
    this.listeners = new Set();
    this._lastTick = 0;
    this._timers = [];
    this.acts = new Map(); // user_id → aksi terakhir (sementara, hanya untuk tampilan)
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { for (const fn of this.listeners) fn(this.data, this.conn); }
  now() { return Date.now() + this.offset; }

  async enter(sessionId) {
    this.sessionId = sessionId;
    const [stages, roles] = await Promise.all([
      supabase.from('stages').select('*').order('idx'),
      supabase.from('roles').select('*'),
    ]);
    if (stages.error) throw stages.error;
    this.data.stages = stages.data; this.data.roles = roles.data;
    await this.syncClock();
    await this._load(true);
    this._subscribe();
    this._timers.push(setInterval(() => this.heartbeat(), HEARTBEAT_MS));
    this._timers.push(setInterval(() => this.syncClock().catch(() => {}), 60000));
    this._timers.push(setInterval(() => this.refetch(), 10000)); // jaring pengaman bila event Realtime terlewat
    this._vis = () => { if (!document.hidden) { this.heartbeat(); this.refetch(); } };
    document.addEventListener('visibilitychange', this._vis);
    this.heartbeat();
  }

  /** Ambil selisih jam laptop vs server dari beberapa sampel; pakai yang jaringannya paling cepat. */
  async syncClock(samples = 3) {
    let best = null;
    for (let i = 0; i < samples; i++) {
      const t0 = Date.now(), iso = await rpc('server_time'), t1 = Date.now();
      if (!best || t1 - t0 < best.rtt) best = { rtt: t1 - t0, offset: Date.parse(iso) - (t0 + t1) / 2 };
    }
    this.offset = best.offset;
  }

  /** Muat ulang state. Bila pemuatan lain sedang berjalan, antrekan satu lagi supaya perubahan terbaru tidak terlewat. */
  refetch() {
    if (!this._fetching) return this._load();
    return (this._queued ??= this._fetching.then(() => { this._queued = null; return this._load(); }));
  }

  _load(strict = false) {
    const p = (async () => {
      const id = this.sessionId;
      const [s, pl, c] = await Promise.all([
        supabase.from('sessions').select('*').eq('id', id).maybeSingle(),
        supabase.from('session_players').select('*').eq('session_id', id),
        supabase.from('ceremony_state').select('*').eq('session_id', id).maybeSingle(),
      ]);
      const err = s.error || pl.error || c.error;
      if (this._disposed) return;
      if (err) throw err;
      Object.assign(this.data, { session: s.data, players: pl.data, state: c.data });
      if (this.conn === 'reconnecting' && this._channelOk) this.conn = 'online';
      this._emit();
    })();
    const safe = p.catch(() => { if (!this._disposed && this.conn !== 'connecting') { this.conn = 'reconnecting'; this._emit(); } })
      .finally(() => { if (this._fetching === safe) this._fetching = null; });
    this._fetching = safe;
    return strict ? p : safe;
  }

  /** Heartbeat pemain lain hanya mengubah last_seen: cukup perbarui di tempat, tanpa memuat ulang semuanya. */
  _onPlayer(ev) {
    const n = ev.new, old = this.data.players.find((p) => p.user_id === n?.user_id);
    if (ev.eventType === 'UPDATE' && old && ['display_name', 'role_key', 'avatar'].every((k) => (old[k] ?? null) === (n[k] ?? null))) { old.last_seen = n.last_seen; return; }
    this._schedule();
  }

  _schedule() {
    clearTimeout(this._deb);
    this._deb = setTimeout(() => this.refetch(), 80);
  }

  _subscribe() {
    const id = this.sessionId;
    let ch = supabase.channel(`session:${id}`);
    for (const [table, col] of [['sessions', 'id'], ['session_players', 'session_id'], ['ceremony_state', 'session_id']]) {
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: `${col}=eq.${id}` }, (ev) => (table === 'session_players' ? this._onPlayer(ev) : this._schedule()));
    }
    ch = ch.on('broadcast', { event: 'act' }, ({ payload }) => this._onAct(payload));
    ch.subscribe((status) => {
      this._channelOk = status === 'SUBSCRIBED';
      if (status === 'SUBSCRIBED') { this.conn = 'online'; this.syncClock().catch(() => {}); this.refetch(); }
      else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) { this.conn = 'reconnecting'; this._emit(); }
    });
    this.channel = ch;
  }

  /** Aksi pemain lain. Data dari jaringan: periksa bentuknya sebelum dipakai. */
  _onAct(a) {
    if (!a || !Number.isInteger(a.idx) || !this.data.players.some((p) => p.user_id === a.uid) || a.uid === this.userId) return;
    const old = this.acts.get(a.uid), pulls = Math.min(60, Math.max(0, Number(a.pulls) || 0));
    const more = old?.idx === a.idx && pulls > old.pulls;
    this.acts.set(a.uid, { idx: a.idx, done: a.done === true, pulls, at: more || old?.idx !== a.idx ? Date.now() : old.at });
  }
  sendAct(a) { if (this._channelOk) this.channel.send({ type: 'broadcast', event: 'act', payload: { uid: this.userId, idx: a.idx, done: a.done, pulls: a.pulls } })?.catch?.(() => {}); }

  heartbeat() { rpc('heartbeat', { p_session: this.sessionId }).catch(() => {}); }

  /** Panggil tick bila tahap otomatis sudah habis. Aman dipanggil banyak klien sekaligus. */
  maybeTick() {
    const t = Date.now();
    if (t - this._lastTick < 1500 + Math.random() * 500) return;
    this._lastTick = t;
    rpc('tick', { p_session: this.sessionId }).then(() => this.refetch()).catch(() => {});
  }

  command(fn, extra = {}) {
    return rpc(fn, { p_session: this.sessionId, ...extra }).then(() => this.refetch());
  }
  claim(role) { return this.command('claim_role', { p_role: role }); }
  release() { return this.command('release_role'); }
  start() { return this.command('start_ceremony'); }
  pause() { return this.command('pause_ceremony'); }
  resume() { return this.command('resume_ceremony'); }
  advance() { return this.command('advance_stage', { p_expected_version: this.data.state.version }); }
  setAvatar(a) { return this.command('set_avatar', { p_avatar: a }); }
  puzzleMove(order) { return this.command('puzzle_move', { p_order: order }); }
  async puzzleSubmit(order) { const n = await rpc('puzzle_submit', { p_session: this.sessionId, p_order: order }); await this.refetch(); return n; }
  reset() { return this.command('reset_session'); }
  close() { return this.command('close_session'); }
  async leaveForever() { await rpc('leave_session', { p_session: this.sessionId }); this.dispose(); }

  dispose() {
    this._disposed = true; this.listeners.clear();
    for (const t of this._timers) clearInterval(t);
    this._timers = [];
    clearTimeout(this._deb);
    document.removeEventListener('visibilitychange', this._vis);
    if (this.channel) supabase.removeChannel(this.channel);
  }
}
