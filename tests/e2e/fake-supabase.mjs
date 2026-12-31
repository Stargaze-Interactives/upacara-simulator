// Tiruan kecil Supabase untuk uji lokal: Auth anonim, REST/RPC, dan Realtime di atas PGlite dengan migrasi ASLI.
// Bukan pengganti uji di Supabase sungguhan.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { WebSocketServer } from 'ws';

export async function startFake(port) {
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;`);
  for (const f of ['0001_init.sql', '0002_minigame_dan_perbaikan.sql', '0003_main_sendiri.sql']) await db.exec(readFileSync(new URL(`../../supabase/migrations/${f}`, import.meta.url), 'utf8'));
  const TABLES = ['sessions', 'session_players', 'ceremony_state'];
  await db.exec(TABLES.map((t) => `create function public.n_${t}() returns trigger language plpgsql security definer as $$ begin
    perform pg_notify('rt', json_build_object('t','${t}','e',tg_op,'new',case when tg_op='DELETE' then null else to_jsonb(new) end)::text); return null; end $$;
    create trigger n_${t} after insert or update or delete on public.${t} for each row execute function public.n_${t}();`).join('\n'));

  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = (id) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, role: 'authenticated', is_anonymous: true, exp: Math.floor(Date.now() / 1000) + 86400 })}.c2ln`;
  let lock = Promise.resolve();
  const as = (uid, sql, params = []) => (lock = lock.catch(() => {}).then(async () => {
    await db.exec(`select set_config('request.jwt.claim.sub','${uid ?? ''}',false); set role ${uid ? 'authenticated' : 'anon'};`);
    try { return await db.query(sql, params); } finally { await db.exec('reset role'); }
  }));

  const stat = { rpc: {}, rest: 0 };
  const srv = http.createServer(async (q, r) => {
    let body = ''; for await (const c of q) body += c;
    const u = new URL(q.url, 'http://x'), H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-type': 'application/json' };
    const send = (c, o) => { r.writeHead(c, H); r.end(o === undefined ? '' : JSON.stringify(o)); };
    if (q.method === 'OPTIONS') return send(200, {});
    let uid = null; try { uid = JSON.parse(Buffer.from(q.headers.authorization.split('.')[1], 'base64url')).sub ?? null; } catch { /* anon */ }
    try {
      if (u.pathname === '/auth/v1/signup') { const id = randomUUID(), user = { id, aud: 'authenticated', role: 'authenticated', is_anonymous: true, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }; return send(200, { access_token: jwt(id), token_type: 'bearer', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: randomUUID(), user }); }
      if (u.pathname.startsWith('/rest/v1/rpc/')) {
        const fn = u.pathname.split('/').pop().replace(/\W/g, ''), a = body ? JSON.parse(body) : {}, k = Object.keys(a); stat.rpc[fn] = (stat.rpc[fn] || 0) + 1;
        const x = await as(uid, `select public.${fn}(${k.map((n, i) => `${n.replace(/\W/g, '')} => $${i + 1}`).join(',')}) as r`, k.map((n) => a[n])); return send(200, x.rows[0].r === '' ? null : x.rows[0].r);
      }
      const t = u.pathname.split('/').pop().replace(/\W/g, ''), w = [], v = []; stat.rest++;
      for (const [k, val] of u.searchParams) if (val.startsWith('eq.')) { v.push(val.slice(3)); w.push(`${k.replace(/\W/g, '')} = $${v.length}`); }
      const x = await as(uid, `select * from public.${t} ${w.length ? 'where ' + w.join(' and ') : ''} ${u.searchParams.get('order') ? 'order by ' + u.searchParams.get('order').split('.')[0].replace(/\W/g, '') : ''}`, v);
      return send(200, (q.headers.accept || '').includes('vnd.pgrst.object') ? x.rows[0] : x.rows);
    } catch (e) { return send(400, { message: e.message, code: e.code, details: null, hint: null }); }
  });

  const wss = new WebSocketServer({ server: srv }), subs = new Set();
  wss.on('connection', (ws) => {
    ws.on('message', (d, bin) => {
      if (bin) { // Broadcast biner dari realtime-js: teruskan ke pemain lain di topik yang sama
        const L = [d[1], d[2], d[3], d[4], d[5]]; let o = 7; const [, , topic, event] = L.map((n) => { const t = d.subarray(o, o + n).toString(); o += n; return t; });
        const payload = JSON.parse(d.subarray(o)); stat.broadcast = (stat.broadcast || 0) + 1;
        for (const s of subs) if (s.ws !== ws && s.topic === topic) s.out(null, 'broadcast', { type: 'broadcast', event, payload });
        return;
      }
      const m = JSON.parse(d), arr = Array.isArray(m), [jr, ref, topic, event, payload] = arr ? m : [m.join_ref, m.ref, m.topic, m.event, m.payload];
      const out = (rf, ev, pl) => ws.readyState === 1 && ws.send(JSON.stringify(arr ? [jr, rf, topic, ev, pl] : { join_ref: jr, ref: rf, topic, event: ev, payload: pl }));
      if (event === 'phx_join') { const pc = (payload.config?.postgres_changes || []).map((c, i) => ({ ...c, id: i + 1 })); const s = { ws, topic, pc, out }; subs.add(s); ws.on('close', () => subs.delete(s)); out(ref, 'phx_reply', { status: 'ok', response: { postgres_changes: pc } }); out(null, 'system', { status: 'ok', extension: 'postgres_changes', message: 'Subscribed to PostgreSQL', channel: topic }); } else if (event === 'phx_leave') { for (const s of subs) if (s.ws === ws && s.topic === topic) subs.delete(s); out(ref, 'phx_reply', { status: 'ok', response: {} }); } else out(ref, 'phx_reply', { status: 'ok', response: {} });
    });
  });
  await db.listen('rt', (p) => {
    const { t, e, new: n } = JSON.parse(p); if (e === 'DELETE') return; // seperti Supabase: DELETE tidak lolos filter bawaan
    for (const s of subs) for (const c of s.pc) { const [col, val] = (c.filter || '').split('=eq.'); if (c.table === t && String(n[col]) === val) s.out(null, 'postgres_changes', { ids: [c.id], data: { schema: 'public', table: t, type: e, commit_timestamp: new Date().toISOString(), columns: Object.keys(n).map((name) => ({ name, type: 'text' })), record: n, old_record: {}, errors: null } }); }
  });
  await new Promise((ok) => srv.listen(port, ok));
  return { db, stat, exec: (sql, p) => (lock = lock.catch(() => {}).then(() => db.query(sql, p))), close: () => { wss.close(); srv.close(); srv.closeAllConnections?.(); } };
}
