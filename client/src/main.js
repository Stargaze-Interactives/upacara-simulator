import './styles/main.css';
import { Game } from './game/Game.js';
import { TOUCH } from './game/SceneManager.js';
import { MainMenu } from './ui/MainMenu.js';
import { Lobby } from './ui/Lobby.js';
import { CeremonyHUD } from './ui/CeremonyHUD.js';
import { ActionPanel } from './ui/ActionPanel.js';
import { Puzzle } from './ui/Puzzle.js';
import { Settings } from './ui/Settings.js';
import { $ } from './ui/dom.js';
import { configured, ensureUser, createSession, joinSession } from './net/supabase.js';
import { SessionClient } from './net/SessionClient.js';
import { STALE_MS, actionFor, computeView, buildRoster, inviteCode, puzzleReader, errorMessage } from './ceremony/engine.js';

const LAST = 'upacara.last'; // hanya kode sesi + nama tampilan agar bisa masuk kembali; bukan profil

let game;
try { game = new Game($('game-canvas')); } catch (e) {
  console.error(e);
  $('menu-error').textContent = 'Browser ini tidak bisa menampilkan grafik 3D (WebGL). Aktifkan akselerasi hardware di pengaturan browser, atau pakai Chrome/Edge terbaru.';
  for (const id of ['create', 'join']) $(id).disabled = true;
  throw e;
}
const settings = new Settings((v) => game.applySettings(v));
game.onSlow = () => { if (settings.lower()) hud.toast('Grafik diturunkan otomatis agar lebih lancar. Bisa diubah di Pengaturan.'); };

let hauling = false, client = null, uid = null, prevIds = null, rosterKey = '';
const remember = (o) => { try { o ? localStorage.setItem(LAST, JSON.stringify(o)) : localStorage.removeItem(LAST); } catch { /* abaikan */ } };
const recall = () => { try { return JSON.parse(localStorage.getItem(LAST) || 'null'); } catch { return null; } };

/** Jalankan perintah; galat ditampilkan di lobi atau sebagai notifikasi saat upacara. */
const run = async (fn) => {
  if (!client) return undefined;
  lobby.error('');
  try { return await fn(client); } catch (e) {
    const m = errorMessage(e);
    if (game.mode === 'session') hud.toast(m, true); else lobby.error(m);
    return undefined;
  }
};

const lobby = new Lobby({
  onClaim: (r) => run((c) => c.claim(r)), onRelease: () => run((c) => c.release()), onAvatar: (a) => run((c) => c.setAvatar(a)),
  onStart: () => run((c) => c.start()), onLeave: () => leave(true), onClose: () => run((c) => c.close()),
});
const hud = new CeremonyHUD({
  onNext: () => run((c) => c.advance()), onPause: () => run((c) => c.pause()),
  onResume: () => run((c) => c.resume()), onReset: () => run((c) => c.reset()),
  onSettings: () => $('settings').classList.remove('hidden'), onView: () => changeView(),
});
const changeView = () => hud.toast(`Kamera: ${game.nextView()}`);
const panel = new ActionPanel({ onAct: (a) => client?.sendAct(a) });
const puzzle = new Puzzle({ onMove: (o) => run((c) => c.puzzleMove(o)), onSubmit: (o) => run((c) => c.puzzleSubmit(o)) });
const menu = new MainMenu({
  onCreate: (name) => start(name, async () => (await createSession(name)).session_id),
  onJoin: (c, name) => start(name, () => joinSession(c, name)),
  onResume: () => { const r = recall(); return start(r.name, () => joinSession(r.code, r.name)); },
}, configured);
menu.setResume(recall());
menu.setInvite(inviteCode(location.search), recall()?.name);
menu.show();

async function start(name, getId) {
  try {
    await game.ready;
    uid = (await ensureUser()).id;
    const id = await getId();
    client = new SessionClient(uid);
    client.on(onData);
    await client.enter(id);
    if (!client?.data.session) throw new Error('SESSION_NOT_FOUND');
    remember({ code: client.data.session.code, name });
    menu.hide(); menu.setInvite(null);
    if (location.search) history.replaceState(null, '', location.pathname); // kode undangan sudah terpakai
  } catch (e) {
    client?.dispose(); client = null;
    const err = new Error(errorMessage(e)); err.userMessage = err.message; throw err;
  }
}

async function leave(forever, notice = '') {
  const c = client; client = null;
  if (forever || notice) remember(null);
  if (forever) await c?.leaveForever().catch(() => c?.dispose()); else c?.dispose();
  game.leaveSession(); lobby.hide(); hud.hide(); puzzle.update({ active: false }); $('settings').classList.add('hidden');
  prevIds = null; rosterKey = '';
  menu.setResume(recall()); menu.error(notice); menu.show();
}

function onData(data, conn) {
  if (!client) return;
  const { session, players, state } = data;
  if (!session || session.status === 'closed') { leave(false, 'Sesi telah ditutup.'); return; }
  if (!players.some((p) => p.user_id === uid)) { leave(false, 'Kamu tidak lagi berada di sesi itu. Gabung lagi dengan kode sesi.'); return; }

  const ids = new Map(players.map((p) => [p.user_id, p.display_name]));
  if (prevIds) {
    for (const [id, n] of ids) if (!prevIds.has(id)) hud.toast(`${n} bergabung`);
    for (const [id, n] of prevIds) if (!ids.has(id)) hud.toast(`${n} keluar`);
  }
  prevIds = ids;

  if (session.status === 'lobby') {
    if (game.mode === 'session') { game.leaveSession(); rosterKey = ''; }
    hud.hide(); puzzle.update({ active: false }); lobby.show(); lobby.render(data, conn, uid, client.now());
  } else {
    lobby.hide(); hud.show(); hud.setPeople(players, uid);
    const roster = buildRoster(players);
    const key = JSON.stringify(roster.map((r) => [r.id, r.role, r.name, r.avatar]));
    if (key !== rosterKey) {
      game.ceremony.setRoster(roster, uid, game.mode !== 'session' && state.stage_idx > 0);
      rosterKey = key;
    }
    if (game.mode !== 'session') { panel.reset(-1); hauling = false; keepAwake(); if (TOUCH) hud.toast('Geser layar untuk memutar kamera, cubit untuk zoom.'); }
    game.enterSession();
  }
}

/** HP: cegah layar mati sendiri selama upacara (bila didukung). */
async function keepAwake() { try { if (TOUCH) await navigator.wakeLock?.request('screen'); } catch { /* tidak wajib */ } }

// Loop UI: hitung tampilan tahap dari state server + jam server, perbarui HUD, picu tick bila perlu
function frame() {
  requestAnimationFrame(frame);
  if (!client?.data.session || client.data.session.status === 'lobby') return;
  const { session, players, state, stages } = client.data;
  if (!state || !stages.length) return;
  const now = client.now(), view = computeView(state, stages, session.status, now);
  const me = players.find((p) => p.user_id === uid);
  const canControl = session.owner_id === uid || me?.role_key === 'pemimpin';
  const reading = view.stage.key === 'pembacaan_teks' && ['running', 'paused'].includes(session.status);
  const reader = reading ? puzzleReader(players, now) : null;
  // Aksi pemain di tahap ini
  const key = view.stage.key, idx = view.stage.idx, role = me?.role_key || 'peserta';
  const online = players.filter((p) => p.user_id === uid || now - Date.parse(p.last_seen) < STALE_MS);
  const leader = online.find((p) => p.role_key === 'pemimpin');
  const commander = canControl && (!leader || leader.user_id === uid);
  const acts = new Map();
  for (const p of online) {
    const a = p.user_id === uid ? panel.act : client.acts.get(p.user_id);
    if (a?.idx === idx) acts.set(p.user_id, { ...a, pulling: a.pulls > 0 && Date.now() - a.at < 1700 });
  }
  const doers = online.filter((p) => actionFor(key, p.role_key || 'peserta')?.type === 'pose');
  const count = { total: doers.length, done: doers.filter((p) => acts.get(p.user_id)?.done).length };
  const haulers = online.filter((p) => p.role_key === 'pengibar').slice(0, 3);
  const names = {}; for (const p of online) if (p.role_key && p.role_key !== 'peserta') names[p.role_key] = names[p.role_key] ? `${names[p.role_key]}, ${p.display_name}` : p.display_name;
  // Pengibar otomatis melihat bendera saat menarik tali, lalu kembali ke karakternya
  const haulNow = key === 'pengibaran' && role === 'pengibar' && session.status !== 'completed';
  if (haulNow !== hauling) { hauling = haulNow; game.setView(haulNow ? 1 : 0); }
  hud.update({ view, status: session.status, canControl, commander, conn: client.conn, stages, solved: state.puzzle_solved });
  panel.update({ view, status: session.status, role, commander, solo: online.length === 1, names, solved: state.puzzle_solved, count });
  puzzle.update({ active: reading, state, reader, mine: reader?.user_id === uid, paused: session.status === 'paused' });
  game.ceremony.applyView(view, stages, session.status === 'completed', { acts, pullers: haulers.length, pulls: haulers.reduce((s, p) => s + (acts.get(p.user_id)?.pulls || 0), 0) });
  if (view.overdue) client.maybeTick();
}
requestAnimationFrame(frame);
setInterval(() => { if (client?.data.session?.status === 'lobby') lobby.render(client.data, client.conn, uid, client.now()); }, 3000);
// Kirim ulang aksi sendiri secara berkala supaya pemain yang baru masuk ikut melihat
setInterval(() => { if (client && game.mode === 'session' && (panel.act.done || panel.act.pulls)) client.sendAct(panel.act); }, 4000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && game.mode === 'session') keepAwake(); });

$('resume-game').addEventListener('click', () => $('settings').classList.add('hidden'));
$('quit-session').addEventListener('click', () => leave(true));
window.addEventListener('keydown', (e) => {
  if (game.mode !== 'session') return;
  if (e.code === 'Escape') $('settings').classList.toggle('hidden');
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || /^(BUTTON|INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  if (e.code === 'Space') { e.preventDefault(); panel.press(); }
  if (e.code === 'KeyC') changeView();
});
if (import.meta.env.DEV) window.__upacara = { game, get client() { return client; } }; // bantu uji lokal
