import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeView, missingRequiredRoles, buildRoster, slotFor, poseFor, yawFor, puzzleReader, moveItem, flagRaise, errorMessage, actionFor, poseWithAction, pullValue, pulledRaise, narrationFor, inviteCode } from './engine.js';

const stages = [
  { idx: 0, key: 'persiapan', label: 'P', duration_ms: 10000 },
  { idx: 1, key: 'menyiapkan_barisan', label: 'B', duration_ms: null },
  { idx: 2, key: 'pengibaran', label: 'K', duration_ms: 30000 },
];
const t0 = Date.parse('2026-01-01T00:00:00Z');
const state = { stage_idx: 0, stage_started_at: '2026-01-01T00:00:00Z', paused_elapsed_ms: null };

test('computeView: progres, sisa waktu, overdue', () => {
  let v = computeView(state, stages, 'running', t0 + 4000);
  assert.equal(v.remainingMs, 6000); assert.equal(v.overdue, false); assert.equal(v.progress, 0.4);
  v = computeView(state, stages, 'running', t0 + 12000);
  assert.equal(v.overdue, true); assert.equal(v.progress, 1);
});
test('computeView: jeda membeku, tahap manual tanpa sisa waktu', () => {
  const v = computeView({ ...state, paused_elapsed_ms: 3000 }, stages, 'paused', t0 + 999999);
  assert.equal(v.elapsed, 3000); assert.equal(v.overdue, false);
  const m = computeView({ ...state, stage_idx: 1 }, stages, 'running', t0 + 999999);
  assert.equal(m.auto, false); assert.equal(m.remainingMs, null); assert.equal(m.overdue, false);
});
test('missingRequiredRoles: pemain offline tidak dihitung', () => {
  const now = t0 + 120000;
  const fresh = new Date(now - 5000).toISOString(), old = new Date(now - 95000).toISOString();
  assert.deepEqual(missingRequiredRoles([{ role_key: 'pemimpin', last_seen: fresh }], ['pemimpin'], now), []);
  assert.deepEqual(missingRequiredRoles([{ role_key: 'pemimpin', last_seen: old }], ['pemimpin'], now), ['pemimpin']);
  assert.deepEqual(missingRequiredRoles([], ['pemimpin', 'pembina'], now), ['pemimpin', 'pembina']);
});
test('main sendirian: peran wajib tidak dituntut, Pemimpin jadi AI', () => {
  const now = t0 + 200000, on = new Date(now - 1000).toISOString(), off = new Date(now - 95000).toISOString();
  const P = (user_id, last_seen, role_key = 'peserta') => ({ user_id, display_name: user_id, role_key, last_seen, joined_at: '2026-01-01T00:00:00Z' });
  assert.deepEqual(missingRequiredRoles([P('a', on)], ['pemimpin'], now), []);
  assert.deepEqual(missingRequiredRoles([P('a', on), P('b', off, 'pemimpin')], ['pemimpin'], now), []);
  assert.deepEqual(missingRequiredRoles([P('a', on), P('b', on)], ['pemimpin'], now), ['pemimpin']);
  assert.equal(buildRoster([P('a', on)]).find((r) => r.role === 'pemimpin').ai, true);
});
test('buildRoster: AI mengisi slot kosong, deterministik, manusia diutamakan', () => {
  const players = [
    { user_id: 'b', display_name: 'Beni', role_key: 'peserta', joined_at: '2026-01-01T00:00:02Z' },
    { user_id: 'a', display_name: 'Ani', role_key: 'pemimpin', joined_at: '2026-01-01T00:00:01Z' },
    { user_id: 'c', display_name: 'Cici', role_key: null, joined_at: '2026-01-01T00:00:03Z' },
  ];
  const r = buildRoster(players);
  assert.equal(r.find((x) => x.role === 'pemimpin').name, 'Ani');
  assert.equal(r.find((x) => x.role === 'pembina').ai, true);
  assert.equal(r.filter((x) => x.role === 'pengibar' && x.ai).length, 3);
  assert.equal(r.filter((x) => x.role === 'peserta' && !x.ai).length, 2); // Beni + Cici (tanpa peran)
  assert.equal(r.filter((x) => x.role === 'peserta').length, 18);
  assert.equal(r.filter((x) => x.role === 'pembaca').length, 1);
  assert.deepEqual(buildRoster([...players].reverse()), r);              // urutan input tidak berpengaruh
});
test('slotFor: peserta tersusun baris, posisi unik', () => {
  const seen = new Set();
  for (let i = 0; i < 40; i++) { const s = slotFor({ role: 'peserta' }, i); seen.add(`${s.x},${s.z}`); }
  assert.equal(seen.size, 40);
});
test('flagRaise & errorMessage', () => {
  assert.equal(flagRaise('x', 0, stages, 0.5), 0);
  assert.equal(flagRaise('pengibaran', 2, stages, 0.5), 0.5);
  assert.match(errorMessage(new Error('MISSING_ROLES:pemimpin')), /Pemimpin Upacara/);
  assert.match(errorMessage({ message: 'NAME_TAKEN' }), /sudah dipakai/);
});

test('puzzleReader: Pembaca online → pemain lain → Pemimpin', () => {
  const now = t0 + 200000, on = new Date(now - 1000).toISOString(), off = new Date(now - 100000).toISOString();
  const P = (user_id, role_key, last_seen, j) => ({ user_id, role_key, last_seen, joined_at: new Date(t0 + j).toISOString() });
  const a = P('a', 'pemimpin', on, 0), b = P('b', 'peserta', on, 1), c = P('c', 'pembaca', on, 2);
  assert.equal(puzzleReader([a, b, c], now).user_id, 'c');
  assert.equal(puzzleReader([a, b, { ...c, last_seen: off }], now).user_id, 'b');
  assert.equal(puzzleReader([a], now).user_id, 'a'); assert.equal(puzzleReader([], now), null);
});
test('moveItem menukar tanpa mengubah aslinya', () => {
  const o = [1, 2, 3, 4]; assert.deepEqual(moveItem(o, 0, 2), [2, 3, 1, 4]); assert.deepEqual(o, [1, 2, 3, 4]); assert.equal(moveItem(o, 0, -1), o);
});
test('pose & arah hadap: hormat saat pengibaran, menunduk, membaca', () => {
  assert.equal(poseFor('pengibaran', 'peserta'), 'salute'); assert.equal(poseFor('pengibaran', 'pengibar', 1), 'hoist');
  assert.equal(poseFor('mengheningkan_cipta', 'peserta'), 'bow'); assert.equal(poseFor('pembacaan_teks', 'pembaca'), 'read');
  assert.equal(yawFor('pengibaran', 'pembina'), Math.PI); assert.equal(yawFor('persiapan', 'pemimpin'), null);
});
test('aksi: tiap tahap bersama punya tugas, manusia bergerak hanya setelah menekan', () => {
  for (const role of ['pembina', 'pengibar', 'pembaca', 'peserta', 'pemimpin']) for (const k of ['penghormatan', 'pengibaran', 'mengheningkan_cipta']) assert.ok(actionFor(k, role), `${role} ${k}`);
  assert.equal(actionFor('pengibaran', 'pengibar').type, 'pull'); assert.equal(actionFor('penutupan', 'peserta'), null);
  const me = { role: 'peserta', ai: false }, ai = { role: 'peserta', ai: true }, haul = { role: 'pengibar', ai: false };
  assert.equal(poseWithAction('penghormatan', me, 0, null, false), 'stand'); assert.equal(poseWithAction('penghormatan', me, 0, { done: true }, false), 'salute');
  assert.equal(poseWithAction('penghormatan', ai, 0, null, false), 'salute'); assert.equal(poseWithAction('mengheningkan_cipta', me, 0, { done: true }, false), 'bow');
  assert.equal(poseWithAction('pengibaran', haul, 1, { pulling: true }, true), 'hoist'); assert.equal(poseWithAction('pengibaran', { role: 'pengibar', ai: true }, 1, null, true), 'salute');
  assert.equal(poseWithAction('pembacaan_teks', { role: 'pembaca', ai: false }, 0, null, false), 'read');
});
test('pengibar manusia pertama memegang tali (posisi tengah)', () => {
  const r = buildRoster([{ user_id: 'x', display_name: 'X', role_key: 'pengibar', joined_at: '2026-01-01T00:00:00Z' }]).filter((e) => e.role === 'pengibar');
  assert.deepEqual(r.map((e) => e.ai), [true, false, true]);
});
test('tarikan: irama dinilai, bendera tidak mendahului waktu, tetap sampai puncak', () => {
  assert.equal(pullValue(0.02), 1); assert.equal(pullValue(0.9), 1); assert.equal(pullValue(0.5), 0.5);
  assert.ok(pulledRaise(1, 0, 1) > 0.9999); assert.ok(pulledRaise(0.5, 0, 1) < 0.2); assert.ok(pulledRaise(0.5, 60, 1) <= 0.6 + 1e-9);
  assert.ok(pulledRaise(0.5, 9, 1) > pulledRaise(0.5, 4, 1)); assert.ok(pulledRaise(0.5, 9, 2) < pulledRaise(0.5, 9, 1));
});
test('narator & link undangan', () => {
  assert.match(narrationFor('persiapan', 4000)[0], /Pemimpin Upacara memasuki lapangan/); assert.equal(narrationFor('pengibaran', 0)[0], 'Pengibaran Bendera Merah Putih');
  assert.match(narrationFor('pembacaan_teks', 0, { pembaca: 'Cici' })[1], /Cici/); assert.equal(narrationFor('tak_dikenal', 0), null);
  assert.equal(inviteCode('?kode=abc234'), 'ABC234'); assert.equal(inviteCode('?kode=<x>'), null); assert.equal(inviteCode(''), null);
});
