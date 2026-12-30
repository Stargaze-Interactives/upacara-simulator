-- Upacara Simulator Phase 2 — skema, RLS, dan fungsi (RPC).
-- Semua PERUBAHAN data lewat fungsi security definer di bawah ini.
-- Klien hanya boleh MEMBACA tabel (lewat RLS). Tidak ada policy insert/update/delete.

-- ========== Tabel referensi ==========
create table public.roles (
  key text primary key,
  label text not null,
  max_count int not null check (max_count > 0)
);
insert into public.roles (key, label, max_count) values
  ('pemimpin', 'Pemimpin Upacara', 1),
  ('pembina',  'Pembina Upacara', 1),
  ('pengibar', 'Petugas Pengibar Bendera', 3),
  ('peserta',  'Peserta Upacara', 40);

-- Urutan upacara yang bisa dikonfigurasi. duration_ms NULL = tahap manual (menunggu perintah).
-- Contoh urutan; sesuaikan dengan tata upacara sekolahmu.
create table public.stages (
  idx int primary key,
  key text not null unique,
  label text not null,
  duration_ms int check (duration_ms is null or duration_ms > 0),
  instruction text not null default ''
);
insert into public.stages (idx, key, label, duration_ms, instruction) values
  (0, 'persiapan',          'Persiapan',                 10000, 'Semua petugas menuju posisi masing-masing.'),
  (1, 'menyiapkan_barisan', 'Menyiapkan Barisan',        null,  'Pemimpin Upacara menyiapkan barisan. Tekan "Lanjut" bila barisan siap.'),
  (2, 'penghormatan',       'Penghormatan',              8000,  'Penghormatan kepada Pembina Upacara.'),
  (3, 'laporan',            'Laporan',                   null,  'Laporan kepada Pembina Upacara. Tekan "Lanjut" setelah laporan selesai.'),
  (4, 'pengibaran',         'Pengibaran Bendera',        30000, 'Pengibaran bendera Merah Putih. Peserta memberi hormat.'),
  (5, 'mengheningkan_cipta','Mengheningkan Cipta',       15000, 'Mengheningkan cipta.'),
  (6, 'pembacaan_teks',     'Pembacaan Teks',            null,  'Pembacaan teks. Tekan "Lanjut" setelah selesai.'),
  (7, 'penutupan',          'Penutupan',                 8000,  'Upacara ditutup.');

-- ========== Tabel sesi ==========
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  owner_id uuid not null,
  status text not null default 'lobby'
    check (status in ('lobby','running','paused','completed','closed')),
  required_roles text[] not null default array['pemimpin'],
  created_at timestamptz not null default now(),
  last_activity timestamptz not null default now()
);

create table public.session_players (
  session_id uuid not null references public.sessions(id) on delete cascade,
  user_id uuid not null,
  display_name text not null
    check (char_length(display_name) between 3 and 20 and display_name ~ '^[A-Za-z0-9_ ]+$'),
  role_key text references public.roles(key),
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (session_id, user_id)
);
create unique index session_players_name_uq on public.session_players (session_id, lower(display_name));
-- Jaring pengaman: peran eksklusif tidak boleh dipegang dua orang. (Tambahkan peran baru ke daftar ini bila eksklusif.)
create unique index session_players_exclusive_role_uq
  on public.session_players (session_id, role_key) where role_key in ('pemimpin','pembina');

create table public.ceremony_state (
  session_id uuid primary key references public.sessions(id) on delete cascade,
  stage_idx int not null default 0,
  stage_started_at timestamptz,
  paused_elapsed_ms int,
  version int not null default 0,
  updated_at timestamptz not null default now()
);

-- ========== Fungsi bantu (internal) ==========
create function public.is_member(p_session uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from session_players where session_id = p_session and user_id = auth.uid());
$$;

create function public._can_control(p_session uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from sessions where id = p_session and owner_id = auth.uid())
      or exists(select 1 from session_players
                where session_id = p_session and user_id = auth.uid() and role_key = 'pemimpin');
$$;

create function public._clean_name(p_name text) returns text
language plpgsql immutable as $$
declare v text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
begin
  if char_length(v) < 3 or char_length(v) > 20 or v !~ '^[A-Za-z0-9_ ]+$' then
    raise exception 'INVALID_NAME';
  end if;
  return v;
end $$;

-- Maju otomatis melewati tahap berdurasi yang sudah habis. Dipanggil dengan baris sesi sudah dikunci.
create function public._catch_up(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_cs ceremony_state; v_st stages; v_last int; v_changed boolean := false; v_end timestamptz;
begin
  if (select status from sessions where id = p_session) <> 'running' then return; end if;
  select * into v_cs from ceremony_state where session_id = p_session for update;
  select max(idx) into v_last from stages;
  loop
    select * into v_st from stages where idx = v_cs.stage_idx;
    exit when v_st.duration_ms is null;
    v_end := v_cs.stage_started_at + make_interval(secs => v_st.duration_ms / 1000.0);
    exit when now() < v_end;
    if v_cs.stage_idx >= v_last then
      update sessions set status = 'completed', last_activity = now() where id = p_session;
      update ceremony_state set stage_started_at = v_end, version = version + 1, updated_at = now()
        where session_id = p_session;
      return;
    end if;
    v_cs.stage_started_at := v_end;  -- lanjutan deterministik, tidak bergantung kapan tick dipanggil
    v_cs.stage_idx := v_cs.stage_idx + 1;
    v_changed := true;
  end loop;
  if v_changed then
    update ceremony_state
      set stage_idx = v_cs.stage_idx, stage_started_at = v_cs.stage_started_at,
          version = version + 1, updated_at = now()
      where session_id = p_session;
  end if;
end $$;

-- ========== RPC untuk klien ==========
create function public.server_time() returns timestamptz
language sql stable as $$ select now(); $$;

create function public.create_session(p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_name text; v_code text; v_id uuid; v_try int := 0;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED'; end if;
  v_name := public._clean_name(p_name);
  if (select count(*) from sessions where owner_id = v_uid and status <> 'closed') >= 3 then
    raise exception 'TOO_MANY_SESSIONS';
  end if;
  loop
    v_code := '';
    for k in 1..6 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * 32)::int, 1);
    end loop;
    begin
      insert into sessions (code, owner_id) values (v_code, v_uid) returning id into v_id;
      exit;
    exception when unique_violation then
      v_try := v_try + 1;
      if v_try > 10 then raise exception 'CODE_GENERATION_FAILED'; end if;
    end;
  end loop;
  insert into session_players (session_id, user_id, display_name) values (v_id, v_uid, v_name);
  insert into ceremony_state (session_id) values (v_id);
  return jsonb_build_object('session_id', v_id, 'code', v_code);
end $$;

create function public.join_session(p_code text, p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_s sessions; v_name text;
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select * into v_s from sessions where code = upper(btrim(coalesce(p_code, ''))) and status <> 'closed';
  if not found then raise exception 'SESSION_NOT_FOUND'; end if;
  -- Masuk kembali (reconnect): tidak membuat pemain ganda.
  if exists (select 1 from session_players where session_id = v_s.id and user_id = v_uid) then
    update session_players set last_seen = now() where session_id = v_s.id and user_id = v_uid;
    return v_s.id;
  end if;
  v_name := public._clean_name(p_name);
  if (select count(*) from session_players where session_id = v_s.id) >= 60 then
    raise exception 'SESSION_FULL';
  end if;
  begin
    insert into session_players (session_id, user_id, display_name) values (v_s.id, v_uid, v_name);
  exception when unique_violation then
    raise exception 'NAME_TAKEN';
  end;
  update sessions set last_activity = now() where id = v_s.id;
  return v_s.id;
end $$;

create function public.claim_role(p_session uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_s sessions; v_r roles; v_n int;
begin
  select * into v_s from sessions where id = p_session for update;  -- serialkan klaim per sesi
  if not found or not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  if v_s.status <> 'lobby' then raise exception 'NOT_IN_LOBBY'; end if;
  select * into v_r from roles where key = p_role;
  if not found then raise exception 'UNKNOWN_ROLE'; end if;
  select count(*) into v_n from session_players
    where session_id = p_session and role_key = p_role and user_id <> v_uid;
  if v_n >= v_r.max_count then raise exception 'ROLE_FULL'; end if;
  begin
    update session_players set role_key = p_role where session_id = p_session and user_id = v_uid;
  exception when unique_violation then
    raise exception 'ROLE_FULL';
  end;
end $$;

create function public.release_role(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_s sessions;
begin
  select * into v_s from sessions where id = p_session for update;
  if not found or not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  if v_s.status <> 'lobby' then raise exception 'NOT_IN_LOBBY'; end if;
  update session_players set role_key = null where session_id = p_session and user_id = auth.uid();
end $$;

-- Dipanggil klien tiap ~15 detik. Juga memindahkan kepemilikan bila owner hilang > 60 detik.
create function public.heartbeat(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_s sessions;
begin
  if not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  update session_players set last_seen = now() where session_id = p_session and user_id = auth.uid();
  select * into v_s from sessions where id = p_session;
  if v_s.status <> 'closed' and exists (
       select 1 from session_players o
       where o.session_id = p_session and o.user_id = v_s.owner_id and o.last_seen < now() - interval '60 seconds') then
    update sessions set owner_id = (
        select user_id from session_players
        where session_id = p_session and last_seen > now() - interval '30 seconds'
        order by joined_at limit 1)
      where id = p_session;
  end if;
end $$;

create function public.leave_session(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_s sessions; v_next uuid;
begin
  select * into v_s from sessions where id = p_session for update;
  if not found or not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  delete from session_players where session_id = p_session and user_id = auth.uid();
  if v_s.owner_id = auth.uid() then
    select user_id into v_next from session_players where session_id = p_session order by joined_at limit 1;
    if v_next is null then
      update sessions set status = 'closed' where id = p_session;
    else
      update sessions set owner_id = v_next where id = p_session;
    end if;
  end if;
end $$;

create function public.start_ceremony(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_s sessions; v_missing text[];
begin
  select * into v_s from sessions where id = p_session for update;
  if not found or not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  if not public._can_control(p_session) then raise exception 'FORBIDDEN'; end if;
  if v_s.status <> 'lobby' then raise exception 'NOT_IN_LOBBY'; end if;
  select array_agg(r) into v_missing from unnest(v_s.required_roles) r
    where not exists (select 1 from session_players
                      where session_id = p_session and role_key = r
                        and last_seen > now() - interval '60 seconds');
  if v_missing is not null then
    raise exception 'MISSING_ROLES:%', array_to_string(v_missing, ',');
  end if;
  update sessions set status = 'running', last_activity = now() where id = p_session;
  update ceremony_state set stage_idx = 0, stage_started_at = now(), paused_elapsed_ms = null,
    version = version + 1, updated_at = now() where session_id = p_session;
end $$;

create function public.pause_ceremony(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_s sessions; v_cs ceremony_state;
begin
  select * into v_s from sessions where id = p_session for update;
  if not found or not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  if not public._can_control(p_session) then raise exception 'FORBIDDEN'; end if;
  perform public._catch_up(p_session);
  select * into v_s from sessions where id = p_session;
  if v_s.status <> 'running' then raise exception 'NOT_RUNNING'; end if;
  select * into v_cs from ceremony_state where session_id = p_session;
  update sessions set status = 'paused', last_activity = now() where id = p_session;
  update ceremony_state
    set paused_elapsed_ms = least(extract(epoch from (now() - v_cs.stage_started_at)) * 1000, 2000000000)::int,
        version = version + 1, updated_at = now()
    where session_id = p_session;
end $$;

create function public.resume_ceremony(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_s sessions; v_cs ceremony_state;
begin
  select * into v_s from sessions where id = p_session for update;
  if not found or not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  if not public._can_control(p_session) then raise exception 'FORBIDDEN'; end if;
  if v_s.status <> 'paused' then raise exception 'NOT_PAUSED'; end if;
  select * into v_cs from ceremony_state where session_id = p_session;
  update sessions set status = 'running', last_activity = now() where id = p_session;
  update ceremony_state
    set stage_started_at = now() - make_interval(secs => v_cs.paused_elapsed_ms / 1000.0),
        paused_elapsed_ms = null, version = version + 1, updated_at = now()
    where session_id = p_session;
end $$;

-- Lanjut ke tahap berikutnya (hanya tahap manual). p_expected_version mencegah perintah ganda/bentrok.
create function public.advance_stage(p_session uuid, p_expected_version int) returns void
language plpgsql security definer set search_path = public as $$
declare v_s sessions; v_cs ceremony_state; v_st stages; v_last int;
begin
  select * into v_s from sessions where id = p_session for update;
  if not found or not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  if not public._can_control(p_session) then raise exception 'FORBIDDEN'; end if;
  if v_s.status <> 'running' then raise exception 'NOT_RUNNING'; end if;
  perform public._catch_up(p_session);
  select * into v_s from sessions where id = p_session;
  if v_s.status <> 'running' then raise exception 'NOT_RUNNING'; end if;
  select * into v_cs from ceremony_state where session_id = p_session;
  if v_cs.version <> p_expected_version then raise exception 'STALE'; end if;
  select * into v_st from stages where idx = v_cs.stage_idx;
  if v_st.duration_ms is not null then raise exception 'NOT_MANUAL'; end if;
  select max(idx) into v_last from stages;
  if v_cs.stage_idx >= v_last then
    update sessions set status = 'completed', last_activity = now() where id = p_session;
    update ceremony_state set version = version + 1, updated_at = now() where session_id = p_session;
  else
    update ceremony_state set stage_idx = stage_idx + 1, stage_started_at = now(),
      version = version + 1, updated_at = now() where session_id = p_session;
  end if;
end $$;

-- Boleh dipanggil semua anggota; aman dan idempoten (hasilnya hanya bergantung pada jam server).
create function public.tick(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  perform 1 from sessions where id = p_session for update;
  perform public._catch_up(p_session);
end $$;

create function public.reset_session(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_s sessions;
begin
  select * into v_s from sessions where id = p_session for update;
  if not found or not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  if not public._can_control(p_session) then raise exception 'FORBIDDEN'; end if;
  if v_s.status = 'lobby' or v_s.status = 'closed' then raise exception 'NOT_RUNNING'; end if;
  update sessions set status = 'lobby', last_activity = now() where id = p_session;
  update ceremony_state set stage_idx = 0, stage_started_at = null, paused_elapsed_ms = null,
    version = version + 1, updated_at = now() where session_id = p_session;
end $$;

create function public.close_session(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from sessions where id = p_session for update;
  if not exists (select 1 from sessions where id = p_session and owner_id = auth.uid()) then
    raise exception 'FORBIDDEN';
  end if;
  update sessions set status = 'closed', last_activity = now() where id = p_session;
end $$;

-- Pembersihan sesi lama. Jalankan manual / lewat pg_cron; TIDAK boleh dipanggil klien.
create function public.cleanup_stale_sessions() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from sessions where last_activity < now() - interval '24 hours';
  get diagnostics n = row_count;
  return n;
end $$;

-- ========== Hak akses & RLS ==========
revoke all on all tables in schema public from anon, authenticated;
grant select on public.roles, public.stages, public.sessions, public.session_players, public.ceremony_state to authenticated;

alter table public.roles enable row level security;
alter table public.stages enable row level security;
alter table public.sessions enable row level security;
alter table public.session_players enable row level security;
alter table public.ceremony_state enable row level security;

create policy roles_read on public.roles for select to authenticated using (true);
create policy stages_read on public.stages for select to authenticated using (true);
create policy sessions_read on public.sessions for select to authenticated using (public.is_member(id));
create policy players_read on public.session_players for select to authenticated using (public.is_member(session_id));
create policy state_read on public.ceremony_state for select to authenticated using (public.is_member(session_id));

-- Fungsi: cabut akses umum, beri hanya ke pengguna login (anonymous sign-in termasuk "authenticated").
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.is_member(uuid), public.server_time(), public.create_session(text), public.join_session(text, text),
  public.claim_role(uuid, text), public.release_role(uuid), public.heartbeat(uuid), public.leave_session(uuid),
  public.start_ceremony(uuid), public.pause_ceremony(uuid), public.resume_ceremony(uuid),
  public.advance_stage(uuid, int), public.tick(uuid), public.reset_session(uuid), public.close_session(uuid)
  to authenticated;

-- Realtime (hanya bila publikasi ada, mis. di Supabase)
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.sessions, public.session_players, public.ceremony_state;
  end if;
end $$;
