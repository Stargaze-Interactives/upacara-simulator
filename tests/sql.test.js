import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const [A, B, C, D] = [U(1), U(2), U(3), U(4)];

// Jalankan SQL sebagai pengguna tertentu (meniru role "authenticated" milik Supabase)
async function as(uid, sql, params = []) {
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid ?? ''}', false); set role ${uid ? 'authenticated' : 'anon'};`);
  try { return await db.query(sql, params); } finally { await db.exec('reset role;'); }
}
const rpc = (uid, fn, ...args) =>
  as(uid, `select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as r`, args).then((x) => x.rows[0].r);
const fails = (p, code) => assert.rejects(p, (e) => String(e.message).includes(code), `expected ${code}`);
const sup = (sql, params) => db.query(sql, params); // superuser, untuk menggeser waktu / uji constraint

let sid, code;
before(async () => {
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;`);
  for (const f of ['0001_init.sql', '0002_minigame_dan_perbaikan.sql', '0003_main_sendiri.sql'])
    await db.exec(readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8'));
});

test('create_session membuat sesi, owner, dan state', async () => {
  const r = await rpc(A, 'create_session', '  Budi   Santoso ');
  sid = r.session_id; code = r.code;
  assert.match(code, /^[A-Z0-9]{6}$/);
  const p = await sup('select display_name, role_key from session_players where session_id=$1', [sid]);
  assert.equal(p.rows[0].display_name, 'Budi Santoso'); // spasi dirapikan
  assert.equal((await sup('select status, owner_id from sessions where id=$1', [sid])).rows[0].owner_id, A);
});

test('validasi nama: terlalu pendek, simbol, HTML', async () => {
  await fails(rpc(B, 'join_session', code, 'ab'), 'INVALID_NAME');
  await fails(rpc(B, 'join_session', code, '<script>x</script>'), 'INVALID_NAME');
  await fails(rpc(B, 'join_session', code, 'a'.repeat(21)), 'INVALID_NAME');
});

test('join: kode salah, nama kembar (tanpa beda huruf besar), reconnect', async () => {
  await fails(rpc(B, 'join_session', 'ZZZZZZ', 'Siti'), 'SESSION_NOT_FOUND');
  await fails(rpc(B, 'join_session', code, 'budi santoso'), 'NAME_TAKEN');
  assert.equal(await rpc(B, 'join_session', code.toLowerCase(), 'Siti'), sid);
  assert.equal(await rpc(B, 'join_session', code, 'Siti'), sid); // masuk lagi: tidak ganda
  assert.equal((await sup('select count(*)::int n from session_players where session_id=$1', [sid])).rows[0].n, 2);
});

test('peran eksklusif tidak bisa direbut; index database jadi jaring pengaman', async () => {
  await rpc(A, 'claim_role', sid, 'pemimpin');
  await fails(rpc(B, 'claim_role', sid, 'pemimpin'), 'ROLE_FULL');
  await fails(rpc(B, 'claim_role', sid, 'admin'), 'UNKNOWN_ROLE');
  await assert.rejects(sup(`update session_players set role_key='pemimpin' where session_id=$1 and user_id=$2`, [sid, B]), /unique|duplicate/i);
  await rpc(B, 'claim_role', sid, 'peserta');
});

test('pengibar dibatasi maksimal 3', async () => {
  await rpc(A, 'join_session', code, 'x'); // sudah anggota → tidak mengubah apa pun
  const extra = [U(5), U(6), U(7), U(8)];
  for (const [i, u] of extra.entries()) await rpc(u, 'join_session', code, `Petugas${i}`);
  for (const u of extra.slice(0, 3)) await rpc(u, 'claim_role', sid, 'pengibar');
  await fails(rpc(extra[3], 'claim_role', sid, 'pengibar'), 'ROLE_FULL');
  await rpc(extra[3], 'claim_role', sid, 'peserta');
});

test('start: wajib pemimpin manusia, hanya yang berwenang', async () => {
  const s2 = await rpc(C, 'create_session', 'Cici');
  await rpc(D, 'join_session', s2.code, 'Dodi');
  await fails(rpc(C, 'start_ceremony', s2.session_id), 'MISSING_ROLES:pemimpin');
  await rpc(D, 'claim_role', s2.session_id, 'pemimpin');
  await fails(rpc(U(9), 'start_ceremony', s2.session_id), 'NOT_MEMBER');
  await rpc(U(9), 'join_session', s2.code, 'Eko');
  await fails(rpc(U(9), 'start_ceremony', s2.session_id), 'FORBIDDEN');
  // pemimpin offline tidak dihitung
  await sup(`update session_players set last_seen = now() - interval '5 minutes' where session_id=$1 and user_id=$2`, [s2.session_id, D]);
  await fails(rpc(C, 'start_ceremony', s2.session_id), 'MISSING_ROLES');
});

test('alur upacara: start, tick, advance, pause, resume, selesai, reset', async () => {
  await rpc(A, 'start_ceremony', sid);
  await fails(rpc(A, 'start_ceremony', sid), 'NOT_IN_LOBBY');           // start ganda ditolak
  await fails(rpc(B, 'claim_role', sid, 'peserta'), 'NOT_IN_LOBBY');     // peran terkunci saat berjalan
  let st = (await sup('select * from ceremony_state where session_id=$1', [sid])).rows[0];
  assert.equal(st.stage_idx, 0); assert.equal(st.version, 1);

  await fails(rpc(A, 'advance_stage', sid, st.version), 'NOT_MANUAL');   // tahap 0 otomatis
  await rpc(B, 'tick', sid);                                              // belum waktunya: tidak berubah
  assert.equal((await sup('select version from ceremony_state where session_id=$1', [sid])).rows[0].version, 1);

  await sup(`update ceremony_state set stage_started_at = now() - interval '11 seconds' where session_id=$1`, [sid]);
  await rpc(B, 'tick', sid);
  await rpc(B, 'tick', sid);                                              // idempoten
  st = (await sup('select * from ceremony_state where session_id=$1', [sid])).rows[0];
  assert.equal(st.stage_idx, 1); assert.equal(st.version, 2);

  await fails(rpc(B, 'advance_stage', sid, st.version), 'FORBIDDEN');     // peserta tidak boleh
  await fails(rpc(A, 'advance_stage', sid, st.version - 1), 'STALE');     // versi basi ditolak
  await rpc(A, 'advance_stage', sid, st.version);
  await fails(rpc(A, 'advance_stage', sid, st.version), 'STALE');         // perintah ganda ditolak

  await rpc(A, 'pause_ceremony', sid);
  await sup(`update ceremony_state set stage_started_at = now() - interval '1 hour' where session_id=$1`, [sid]);
  await rpc(B, 'tick', sid);                                              // saat jeda tidak maju
  assert.equal((await sup('select stage_idx from ceremony_state where session_id=$1', [sid])).rows[0].stage_idx, 2);
  await fails(rpc(B, 'resume_ceremony', sid), 'FORBIDDEN');
  await rpc(A, 'resume_ceremony', sid);
  assert.equal((await sup('select status from sessions where id=$1', [sid])).rows[0].status, 'running');

  // loncat ke tahap terakhir (otomatis) dan biarkan habis → selesai
  await sup(`update ceremony_state set stage_idx=7, stage_started_at = now() - interval '20 seconds', paused_elapsed_ms=null where session_id=$1`, [sid]);
  await rpc(B, 'tick', sid);
  assert.equal((await sup('select status from sessions where id=$1', [sid])).rows[0].status, 'completed');
  await rpc(A, 'reset_session', sid);
  assert.equal((await sup('select status from sessions where id=$1', [sid])).rows[0].status, 'lobby');
});

test('catch-up melompati beberapa tahap otomatis sekaligus secara deterministik', async () => {
  await rpc(A, 'start_ceremony', sid);
  await sup(`update ceremony_state set stage_idx=4, stage_started_at = now() - interval '50 seconds' where session_id=$1`, [sid]); // pengibaran 30s + hening 15s → penutup? tidak: tahap 6 manual
  await rpc(A, 'tick', sid);
  const st = (await sup('select * from ceremony_state where session_id=$1', [sid])).rows[0];
  assert.equal(st.stage_idx, 6); // berhenti di tahap manual berikutnya
});

test('RLS: orang luar tidak bisa baca; tidak ada tulis langsung', async () => {
  const outsider = 'aaaaaaaa-0000-0000-0000-000000000001';
  for (const t of ['sessions', 'session_players', 'ceremony_state'])
    assert.equal((await as(outsider, `select * from public.${t}`)).rows.length, 0, t);
  assert.ok((await as(B, 'select * from public.session_players')).rows.length >= 2);
  await assert.rejects(as(B, `update public.sessions set owner_id=$1`, [B]), /permission denied/i);
  await assert.rejects(as(B, `update public.session_players set role_key='pemimpin'`), /permission denied/i);
  await assert.rejects(as(B, `insert into public.sessions(code, owner_id) values ('ABCDEF', $1)`, [B]), /permission denied/i);
  await assert.rejects(as(B, `update public.ceremony_state set stage_idx=7`), /permission denied/i);
  await fails(rpc(outsider, 'advance_stage', sid, 1), 'NOT_MEMBER');
  await assert.rejects(as(null, `select public.create_session('Anon')`), /permission denied/i); // anon tanpa login
  await assert.rejects(as(B, `select public.cleanup_stale_sessions()`), /permission denied/i);
});

test('owner hilang: kepemilikan berpindah, sesi tidak hilang', async () => {
  await sup(`update session_players set last_seen = now() - interval '2 minutes' where session_id=$1 and user_id=$2`, [sid, A]);
  await rpc(B, 'heartbeat', sid);
  assert.equal((await sup('select owner_id from sessions where id=$1', [sid])).rows[0].owner_id, B);
  assert.equal((await sup('select status from sessions where id=$1', [sid])).rows[0].status !== 'closed', true);
  await fails(rpc(A, 'close_session', sid), 'FORBIDDEN'); // bukan owner lagi
  await rpc(B, 'close_session', sid);
  await fails(rpc(U(5), 'join_session', code, 'Telat'), 'SESSION_NOT_FOUND');
});

// ===== Migrasi 0002 =====
const X = (n) => `00000000-0000-0000-0001-00000000000${n}`;
const offline = (s, u, t = '5 minutes') => sup(`update session_players set last_seen = now() - $3::interval where session_id=$1 and user_id=$2`, [s, u, t]);
const state = async (s) => (await sup('select * from ceremony_state where session_id=$1', [s])).rows[0];
const roleOf = async (s, u) => (await sup('select role_key from session_players where session_id=$1 and user_id=$2', [s, u])).rows[0]?.role_key;

test('peran milik pemain offline bisa diambil alih; yang online tidak', async () => {
  const s = await rpc(X(1), 'create_session', 'Rara');
  await rpc(X(2), 'join_session', s.code, 'Doni'); await rpc(X(2), 'claim_role', s.session_id, 'pemimpin');
  await fails(rpc(X(1), 'claim_role', s.session_id, 'pemimpin'), 'ROLE_FULL');
  await offline(s.session_id, X(2));
  await rpc(X(1), 'claim_role', s.session_id, 'pemimpin');
  assert.equal(await roleOf(s.session_id, X(2)), null); assert.equal(await roleOf(s.session_id, X(1)), 'pemimpin');
  await rpc(X(1), 'start_ceremony', s.session_id);
  await rpc(X(1), 'close_session', s.session_id);
});

test('nama pemain offline dibebaskan tanpa mewariskan peran; owner yang hilang diganti', async () => {
  const s = await rpc(X(1), 'create_session', 'Rara');
  await rpc(X(1), 'claim_role', s.session_id, 'pemimpin');
  await fails(rpc(X(3), 'join_session', s.code, 'rara'), 'NAME_TAKEN');
  await offline(s.session_id, X(1));
  await rpc(X(3), 'join_session', s.code, 'Rara');
  assert.equal(await roleOf(s.session_id, X(3)), null);
  await rpc(X(3), 'heartbeat', s.session_id);
  assert.equal((await sup('select owner_id from sessions where id=$1', [s.session_id])).rows[0].owner_id, X(3));
  await rpc(X(3), 'close_session', s.session_id);
});

test('leave_session: owner pindah ke pemain online, bukan yang sudah pergi', async () => {
  const s = await rpc(X(1), 'create_session', 'Rara');
  await rpc(X(2), 'join_session', s.code, 'Doni'); await rpc(X(3), 'join_session', s.code, 'Sari'); await offline(s.session_id, X(2));
  await rpc(X(1), 'leave_session', s.session_id);
  assert.equal((await sup('select owner_id from sessions where id=$1', [s.session_id])).rows[0].owner_id, X(3));
});

test('batas 3 sesi: sesi kosong ditutup otomatis, sesi aktif tetap dihitung', async () => {
  const ids = []; for (let i = 0; i < 3; i++) ids.push((await rpc(X(4), 'create_session', 'Tono')).session_id);
  await fails(rpc(X(4), 'create_session', 'Tono'), 'TOO_MANY_SESSIONS');
  await offline(ids[0], X(4), '11 minutes');
  await rpc(X(4), 'create_session', 'Tono');
  assert.equal((await sup('select status from sessions where id=$1', [ids[0]])).rows[0].status, 'closed');
});

async function toPuzzle(s, leader) {
  await rpc(leader, 'start_ceremony', s);
  await sup(`update ceremony_state set stage_idx=5, stage_started_at = now() - interval '16 seconds' where session_id=$1`, [s]);
  await rpc(leader, 'tick', s);
}

test('minigame: diacak server, hanya pembaca yang bisa, benar/salah, lalu lanjut', async () => {
  const { session_id: s, code: k } = await rpc(X(5), 'create_session', 'Lina');
  await rpc(X(6), 'join_session', k, 'Bayu'); await rpc(X(7), 'join_session', k, 'Wati');
  await rpc(X(5), 'claim_role', s, 'pemimpin'); await rpc(X(7), 'claim_role', s, 'pembaca');
  await fails(rpc(X(6), 'claim_role', s, 'pembaca'), 'ROLE_FULL');
  await fails(rpc(X(7), 'puzzle_submit', s, [1, 2, 3, 4]), 'NOT_RUNNING');
  await toPuzzle(s, X(5));
  let st = await state(s);
  assert.equal(st.stage_idx, 6); assert.deepEqual([...st.puzzle_order].sort(), [1, 2, 3, 4]); assert.notDeepEqual(st.puzzle_order, [1, 2, 3, 4]);
  await fails(rpc(X(6), 'puzzle_submit', s, [1, 2, 3, 4]), 'NOT_READER');
  for (const bad of [[1, 2, 3], [1, 1, 2, 3], [1, 2, 3, 5], null]) await fails(rpc(X(7), 'puzzle_submit', s, bad), 'BAD_ORDER');
  const v = st.version;
  await rpc(X(7), 'puzzle_move', s, [2, 1, 3, 4]);
  assert.equal(await rpc(X(7), 'puzzle_submit', s, [2, 1, 3, 4]), 2);
  st = await state(s); assert.equal(st.puzzle_solved, false); assert.equal(st.puzzle_attempts, 1); assert.equal(st.version, v);
  await rpc(X(5), 'pause_ceremony', s); await fails(rpc(X(7), 'puzzle_submit', s, [1, 2, 3, 4]), 'NOT_RUNNING'); await rpc(X(5), 'resume_ceremony', s);
  assert.equal(await rpc(X(7), 'puzzle_submit', s, [1, 2, 3, 4]), 4);
  assert.equal((await state(s)).puzzle_solved, true);
  await fails(rpc(X(7), 'puzzle_move', s, [2, 1, 3, 4]), 'PUZZLE_NOT_ACTIVE');
  await rpc(X(5), 'advance_stage', s, (await state(s)).version);
  st = await state(s); assert.equal(st.stage_idx, 7); assert.equal(st.puzzle_order, null); assert.equal(st.puzzle_solved, false);
});

test('minigame: tanpa Pembaca (atau Pembaca offline) → pemain lain; sendirian → Pemimpin', async () => {
  const { session_id: s, code: k } = await rpc(X(8), 'create_session', 'Gita');
  await rpc(X(8), 'claim_role', s, 'pemimpin'); await rpc(X(9), 'join_session', k, 'Hadi'); await rpc(X(1), 'join_session', k, 'Rara'); await rpc(X(1), 'claim_role', s, 'pembaca');
  await toPuzzle(s, X(8)); await offline(s, X(1));
  await fails(rpc(X(8), 'puzzle_move', s, [4, 3, 2, 1]), 'NOT_READER'); await rpc(X(9), 'puzzle_move', s, [4, 3, 2, 1]);
  await offline(s, X(9)); await rpc(X(8), 'puzzle_move', s, [3, 4, 2, 1]);
});

test('avatar tervalidasi; fungsi internal 0002 tertutup untuk klien', async () => {
  const { session_id: s } = await rpc(X(2), 'create_session', 'Doni');
  await rpc(X(2), 'set_avatar', s, 'siswi'); await fails(rpc(X(2), 'set_avatar', s, 'robot'), 'BAD_AVATAR'); await fails(rpc(X(3), 'set_avatar', s, 'siswa'), 'NOT_MEMBER');
  for (const q of [`select public._puzzle_reader('${s}')`, `select public._puzzle_guard('${s}', array[1,2,3,4])`]) await assert.rejects(as(X(2), q), /permission denied/i);
  await assert.rejects(as(null, `select public.puzzle_submit('${s}', array[1,2,3,4])`), /permission denied/i);
  await assert.rejects(as(X(2), `update public.ceremony_state set puzzle_solved = true`), /permission denied/i);
});

test('0003 main sendirian: mulai tanpa Pemimpin; berdua tetap wajib', async () => {
  const { session_id: s, code: k } = await rpc(X(3), 'create_session', 'Solo');
  await rpc(X(3), 'claim_role', s, 'peserta'); await rpc(X(6), 'join_session', k, 'Bayu');
  await fails(rpc(X(3), 'start_ceremony', s), 'MISSING_ROLES:pemimpin');
  await offline(s, X(6)); await rpc(X(3), 'start_ceremony', s);
  assert.equal((await sup('select status from sessions where id=$1', [s])).rows[0].status, 'running');
  await sup(`update ceremony_state set stage_started_at = now() - interval '11 seconds' where session_id=$1`, [s]); await rpc(X(3), 'tick', s);
  await rpc(X(3), 'advance_stage', s, (await state(s)).version); assert.equal((await state(s)).stage_idx, 2);
  await assert.rejects(as(null, `select public.start_ceremony('${s}')`), /permission denied/i);
});
