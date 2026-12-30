import './styles/main.css';
import { Game } from './game/Game.js';
import { MainMenu } from './ui/MainMenu.js';
import { Lobby } from './ui/Lobby.js';
import { CeremonyHUD } from './ui/CeremonyHUD.js';
import { Puzzle } from './ui/Puzzle.js';
import { Settings } from './ui/Settings.js';
import { $ } from './ui/dom.js';
import { configured, ensureUser, createSession, joinSession } from './net/supabase.js';
import { SessionClient } from './net/SessionClient.js';
import { computeView, buildRoster, puzzleReader, errorMessage } from './ceremony/engine.js';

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

let client = null, uid = null, prevIds = null, rosterKey = '';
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
  onSettings: () => $('settings').classList.remove('hidden'),
});
const puzzle = new Puzzle({ onMove: (o) => run((c) => c.puzzleMove(o)), onSubmit: (o) => run((c) => c.puzzleSubmit(o)) });
const menu = new MainMenu({
  onCreate: (name) => start(name, async () => (await createSession(name)).session_id),
  onJoin: (c, name) => start(name, () => joinSession(c, name)),
  onResume: () => { const r = recall(); return start(r.name, () => joinSession(r.code, r.name)); },
}, configured);
menu.setResume(recall());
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
    menu.hide();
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
    game.enterSession();
  }
}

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
  hud.update({ view, status: session.status, canControl, conn: client.conn, stages, skip: reading && !state.puzzle_solved });
  puzzle.update({ active: reading, state, reader, mine: reader?.user_id === uid, paused: session.status === 'paused' });
  game.ceremony.applyView(view, stages, session.status === 'completed');
  if (view.overdue) client.maybeTick();
}
requestAnimationFrame(frame);
setInterval(() => { if (client?.data.session?.status === 'lobby') lobby.render(client.data, client.conn, uid, client.now()); }, 3000);

$('resume-game').addEventListener('click', () => $('settings').classList.add('hidden'));
$('quit-session').addEventListener('click', () => leave(true));
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && game.mode === 'session') $('settings').classList.toggle('hidden');
});
if (import.meta.env.DEV) window.__upacara = { game, get client() { return client; } }; // bantu uji lokal
