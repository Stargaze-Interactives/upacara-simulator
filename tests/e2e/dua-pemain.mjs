// Uji dua/tiga pemain di browser terpisah dari lobi sampai selesai. Jalankan: npm run e2e  (lihat README)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { startFake } from './fake-supabase.mjs';

const API = 5401, WEB = 5402, SHOT = process.env.SHOT_DIR, dir = new URL('../../client/', import.meta.url);
const fake = await startFake(API);
const web = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', WEB, '--strictPort'], { cwd: dir, env: { ...process.env, VITE_SUPABASE_URL: `http://localhost:${API}`, VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_lokal' }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 3500));
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, channel: process.env.CHROME ? undefined : 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [], step = (t) => console.log('✓', t);
async function player(name, clockSkew = 0) {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 560 } });
  await ctx.addInitScript((k) => { window.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 300); // GPU tiruan lambat: batasi frame
    localStorage.setItem('upacara.settings', '{"quality":"low","sensitivity":1}'); if (k) { const n = Date.now; Date.now = () => n() + k; } }, clockSkew);
  const p = await ctx.newPage(); p.setDefaultTimeout(60000);
  p.on('dialog', (d) => d.accept());
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await p.goto(`http://localhost:${WEB}/`); await p.fill('#username', name); return p;
}
const vis = (p, id) => p.waitForSelector(`${id}:not(.hidden)`, { state: 'visible' });
const text = (p, id) => p.textContent(id);
const claim = (p, label) => p.click(`.role-row:has(b:text-matches("^${label}")) button`);
const until = async (f, what, ms = 45000) => { const t = Date.now(); let last; while (Date.now() - t < ms) { try { if (last = await f()) return Date.now() - t; } catch (e) { last = e.message; } await new Promise((r) => setTimeout(r, 60)); } throw new Error(`Batas waktu: ${what} (terakhir: ${last})`); };
const shot = (p, n) => SHOT && p.screenshot({ path: `${SHOT}/${n}.png`, timeout: 120000 });

try {
  const a = await player('Ani'), b = await player('Beni', 125000), c = await player('Cici'); // jam laptop Beni maju 2 menit
  await a.click('#create'); await vis(a, '#lobby'); const code = await text(a, '#lobby-code'); assert.match(code, /^[A-Z0-9]{6}$/);
  await b.fill('#username', 'ani'); await b.fill('#code', code); await b.click('#join'); await until(async () => /sudah dipakai/.test(await text(b, '#menu-error')), 'nama kembar ditolak');
  for (const [p, n] of [[b, 'Beni'], [c, 'Cici']]) { if (p === c) { await p.goto(`http://localhost:${WEB}/?kode=${code.toLowerCase()}`); assert.equal(await p.inputValue('#code'), code); assert.match(await text(p, '#invite'), new RegExp(code)); } await p.fill('#username', n); if (p === b) await p.fill('#code', code); await p.click('#join'); await vis(p, '#lobby'); }
  assert.equal(new URL(c.url()).search, ''); step('link undangan mengisi kode sesi');
  await until(async () => (await text(a, '#lobby-count')) === '3', 'A melihat 3 pemain'); step('buat sesi, gabung, nama kembar ditolak');
  await claim(b, 'Pemimpin'); await until(async () => /Pemimpin/.test(await text(a, '#lobby-players')), 'peran terlihat di A'); await claim(c, 'Pembaca'); await c.click('#avatar-siswi');
  await until(async () => /Siap dimulai/.test(await text(b, '#lobby-hint')), 'Beni (jam maju) bisa mulai'); step('klaim peran; jam laptop salah tidak mengunci tombol Mulai'); await shot(a, 'lobi');
  await b.click('#start'); for (const p of [a, b, c]) await vis(p, '#hud'); step('mulai: semua pemain masuk upacara');
  const title = (p) => text(p, '#stage-title'), all = async (re, ps = [a, b, c]) => (await Promise.all(ps.map(title))).every((t) => re.test(t));
  await until(() => all(/Menyiapkan/), 'tahap otomatis maju di semua'); step('tahap otomatis maju bersamaan');
  assert.equal(await c.isVisible('#btn-next'), false); assert.equal(await text(b, '#btn-next'), 'Siap, gerak!'); assert.equal(await b.isVisible('#btn-act'), false); assert.match(await text(a, '#nar-title'), /menyiapkan barisan/);
  await a.click('#btn-act'); await c.click('#btn-act'); await until(async () => /^2 dari 2/.test(await text(b, '#act-hint')), 'Pemimpin melihat 2 pemain siap'); step('narator tampil; Pemimpin melihat siapa yang sudah siap');
  const pose = (p, who) => p.evaluate((n) => [...window.__upacara.game.ceremony.chars.values()].find((x) => x.entry.name === n).player.pose, who);
  await b.click('#btn-next'); let ms = await until(() => all(/Penghormatan/), 'sinkron Penghormatan'); step(`"Lanjut" terlihat di ketiga pemain dalam ${ms} ms`);
  if (process.env.UKUR) { for (const p of [a, b, c]) await p.evaluate(() => { window.__upacara.game.sm.render = () => {}; }); await until(() => all(/Laporan/), 'Laporan'); await b.click('#btn-next'); console.log('UKUR tanpa render:', await until(() => all(/Pengibaran/), 'x'), 'ms'); process.exit(0); }
  assert.equal(await pose(b, 'Cici'), 'stand'); await c.keyboard.press('Escape'); await c.keyboard.press('Escape'); await c.evaluate(() => document.activeElement.blur()); await c.keyboard.press('Space'); await until(async () => await pose(b, 'Cici') === 'salute' && await pose(b, 'Ani') === 'stand', 'hormat Cici terlihat di Beni'); step('hormat (tombol Spasi) terlihat di layar pemain lain, yang belum menekan tetap berdiri');
  await b.click('#btn-pause'); await until(async () => (await Promise.all([a, b, c].map((p) => text(p, '#hud-status')))).every((t) => t === 'Dijeda'), 'jeda'); await b.click('#btn-resume'); step('jeda & lanjutkan sinkron');
  await until(() => all(/Laporan/), 'Laporan'); await b.click('#btn-next'); await until(() => all(/Pengibaran/), 'Pengibaran'); await shot(a, 'pengibaran');
  await b.click('#btn-pause'); await a.reload(); await vis(a, '#resume'); await a.click('#resume'); await vis(a, '#hud'); await until(async () => await all(/Pengibaran/) && (await text(a, '#hud-status')) === 'Dijeda', 'A kembali'); await b.click('#btn-resume'); step('refresh di tengah upacara: masuk kembali dan sinkron');
  await fake.exec(`update ceremony_state set stage_started_at = stage_started_at - interval '30 seconds' where stage_idx = 4`);
  await until(() => all(/Mengheningkan|Pembukaan/), 'Mengheningkan'); await until(() => all(/Pembukaan UUD/), 'Pembukaan UUD');
  for (const p of [a, b, c]) await vis(p, '#puzzle');
  assert.equal(await c.isVisible('#pz-check'), true); assert.equal(await a.isVisible('#pz-check'), false); assert.match(await text(a, '#pz-info'), /Cici sedang menyusun/); assert.equal(await text(b, '#btn-next'), 'Lewati'); step('minigame: hanya Pembaca UUD yang bisa menyusun');
  const cards = (p) => p.$$eval('#pz-list .tx', (l) => l.map((x) => x.textContent.slice(0, 5))), good = ['Bahwa', 'Dan p', 'Atas ', 'Kemud'];
  assert.notDeepEqual(await cards(c), good); await shot(c, 'minigame');
  await c.click('#pz-check'); await until(async () => /Belum tepat/.test(await text(c, '#pz-msg')), 'umpan balik salah');
  for (let i = 0; i < 4; i++) for (;;) { const k = (await cards(c)).indexOf(good[i]); if (k === i) break; await c.click(`#pz-list li:nth-child(${k + 1}) .mv button:first-child`); }
  await until(async () => JSON.stringify(await cards(a)) === JSON.stringify(good), 'susunan terlihat di A'); step('susunan yang digeser terlihat langsung oleh pemain lain');
  await c.click('#pz-check'); await until(async () => (await Promise.all([a, b, c].map((p) => text(p, '#pz-msg')))).every((t) => /Benar/.test(t)), 'benar di semua'); assert.equal(await text(b, '#btn-next'), 'Lanjut'); step('jawaban benar terlihat di semua'); await shot(a, 'minigame-selesai');
  await b.click('#btn-next'); await until(() => all(/selesai/i), 'selesai'); await b.click('#btn-reset', { noWaitAfter: true }).catch(() => {}); 
  await until(async () => (await Promise.all([a, b, c].map((p) => p.isVisible('#lobby')))).every(Boolean), 'kembali ke lobi'); step('selesai dan kembali ke lobi');
  await b.context().close(); await fake.exec(`update session_players set last_seen = now() - interval '5 minutes' where role_key = 'pemimpin'`);
  await until(async () => !(await a.isDisabled('.role-row:has(b:text-matches("^Pemimpin")) button')), 'peran Pemimpin bebas'); await claim(a, 'Pemimpin'); await until(async () => /Siap dimulai/.test(await text(a, '#lobby-hint')), 'lobi tidak macet'); step('Pemimpin menghilang: perannya bisa diambil, lobi tidak macet');
  const d = await player('Solo'); await d.click('#create'); await vis(d, '#lobby'); await claim(d, 'Peserta'); await until(async () => /sendirian/.test(await text(d, '#lobby-hint')) && !(await d.isDisabled('#start')), 'solo boleh mulai'); await shot(d, 'solo-lobi');
  await d.click('#start'); await vis(d, '#hud'); await until(async () => /Menyiapkan/.test(await title(d)), 'solo tahap 2'); await d.click('#btn-next'); await until(async () => /Penghormatan/.test(await title(d)), 'solo lanjut'); await shot(d, 'solo'); step('main sendirian sebagai peserta: mulai dan lanjut tanpa Pemimpin');
  assert.deepEqual(errors, []); step('tidak ada galat JavaScript'); console.log('Beban:', JSON.stringify(fake.stat));
} catch (e) { console.error('GAGAL', e.message, errors); process.exitCode = 1; } finally { await browser.close(); web.kill(); fake.close(); setTimeout(() => process.exit(), 500); }
