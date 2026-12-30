-- Upacara Simulator — migrasi 0002. Jalankan SEKALI, setelah 0001_init.sql.
-- Isi: peran Pembaca UUD, minigame 4 alinea Pembukaan, pilihan karakter, dan perbaikan peran/sesi yang macet.

begin;

-- ========== Peran baru ==========
insert into public.roles (key, label, max_count) values ('pembaca', 'Pembaca Pembukaan UUD 1945', 1);
drop index public.session_players_exclusive_role_uq;
create unique index session_players_exclusive_role_uq
  on public.session_players (session_id, role_key) where role_key in ('pemimpin','pembina','pembaca');

-- Karakter pilihan pemain (tampilan saja)
alter table public.session_players add column avatar text not null default 'siswa' check (avatar in ('siswa','siswi'));

-- ========== Minigame ==========
update public.stages set label = 'Pembukaan UUD 1945',
  instruction = 'Susun empat alinea Pembukaan UUD 1945 yang teracak ke urutan yang benar.' where key = 'pembacaan_teks';

alter table public.ceremony_state
  add column puzzle_order int[],
  add column puzzle_solved boolean not null default false,
  add column puzzle_attempts int not null default 0;

-- Urutan diacak oleh server saat tahap dimulai (tidak pernah langsung benar), jadi semua pemain melihat acakan yang sama.
create function public._puzzle_stage_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.stage_idx is distinct from old.stage_idx then
    new.puzzle_solved := false; new.puzzle_attempts := 0; new.puzzle_order := null;
    if (select key from stages where idx = new.stage_idx) = 'pembacaan_teks' then
      loop
        select array_agg(n order by random()) into new.puzzle_order from generate_series(1, 4) n;
        exit when new.puzzle_order <> array[1,2,3,4];
      end loop;
    end if;
  end if;
  return new;
end $$;
create trigger ceremony_state_puzzle before update on public.ceremony_state
  for each row execute function public._puzzle_stage_change();

-- Siapa yang mengerjakan: Pembaca UUD yang online; bila tidak ada, pemain online lain (Pemimpin paling akhir).
create function public._puzzle_reader(p_session uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select user_id from session_players
  where session_id = p_session and last_seen > now() - interval '90 seconds'
  order by (role_key is not distinct from 'pembaca') desc, (role_key is not distinct from 'pemimpin'), joined_at, user_id
  limit 1;
$$;

create function public._puzzle_guard(p_session uuid, p_order int[]) returns void
language plpgsql security definer set search_path = public as $$
declare v_s sessions; v_cs ceremony_state;
begin
  select * into v_s from sessions where id = p_session for update;
  if not found or not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  if v_s.status <> 'running' then raise exception 'NOT_RUNNING'; end if;
  select * into v_cs from ceremony_state where session_id = p_session;
  if v_cs.puzzle_order is null or v_cs.puzzle_solved then raise exception 'PUZZLE_NOT_ACTIVE'; end if;
  if public._puzzle_reader(p_session) is distinct from auth.uid() then raise exception 'NOT_READER'; end if;
  if p_order is null or (select array_agg(x order by x) from unnest(p_order) x) is distinct from array[1,2,3,4] then
    raise exception 'BAD_ORDER';
  end if;
end $$;

-- Menyimpan susunan sementara agar pemain lain ikut melihat.
create function public.puzzle_move(p_session uuid, p_order int[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._puzzle_guard(p_session, p_order);
  update ceremony_state set puzzle_order = p_order, updated_at = now() where session_id = p_session;
end $$;

-- Memeriksa jawaban; mengembalikan jumlah alinea yang posisinya sudah benar (4 = selesai).
create function public.puzzle_submit(p_session uuid, p_order int[]) returns int
language plpgsql security definer set search_path = public as $$
declare v_n int := 0;
begin
  perform public._puzzle_guard(p_session, p_order);
  for i in 1..4 loop if p_order[i] = i then v_n := v_n + 1; end if; end loop;
  update ceremony_state set puzzle_order = p_order, puzzle_attempts = puzzle_attempts + 1,
    puzzle_solved = (v_n = 4), updated_at = now() where session_id = p_session;
  return v_n;
end $$;

create function public.set_avatar(p_session uuid, p_avatar text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  if p_avatar is null or p_avatar not in ('siswa','siswi') then raise exception 'BAD_AVATAR'; end if;
  update session_players set avatar = p_avatar where session_id = p_session and user_id = auth.uid();
end $$;

-- ========== Perbaikan: peran terkunci oleh pemain yang sudah pergi ==========
create or replace function public.claim_role(p_session uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_s sessions; v_r roles; v_n int;
begin
  select * into v_s from sessions where id = p_session for update;
  if not found or not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  if v_s.status <> 'lobby' then raise exception 'NOT_IN_LOBBY'; end if;
  select * into v_r from roles where key = p_role;
  if not found then raise exception 'UNKNOWN_ROLE'; end if;
  select count(*) into v_n from session_players
    where session_id = p_session and role_key = p_role and user_id <> v_uid;
  if v_n >= v_r.max_count then
    -- lepas satu pemegang yang sudah offline > 90 detik
    update session_players set role_key = null where session_id = p_session and user_id = (
      select user_id from session_players where session_id = p_session and role_key = p_role and user_id <> v_uid
        and last_seen < now() - interval '90 seconds' order by last_seen limit 1);
    if not found then raise exception 'ROLE_FULL'; end if;
  end if;
  begin
    update session_players set role_key = p_role where session_id = p_session and user_id = v_uid;
  exception when unique_violation then
    raise exception 'ROLE_FULL';
  end;
end $$;

-- ========== Perbaikan: nama tertahan oleh pemain yang sudah pergi ==========
create or replace function public.join_session(p_code text, p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_s sessions; v_name text;
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select * into v_s from sessions where code = upper(btrim(coalesce(p_code, ''))) and status <> 'closed' for update;
  if not found then raise exception 'SESSION_NOT_FOUND'; end if;
  if exists (select 1 from session_players where session_id = v_s.id and user_id = v_uid) then
    update session_players set last_seen = now() where session_id = v_s.id and user_id = v_uid;
    return v_s.id;
  end if;
  v_name := public._clean_name(p_name);
  -- Nama yang sama milik pemain offline > 90 detik dibebaskan. Perannya TIDAK diwariskan.
  delete from session_players where session_id = v_s.id and lower(display_name) = lower(v_name)
    and last_seen < now() - interval '90 seconds';
  if (select count(*) from session_players where session_id = v_s.id) >= 60 then raise exception 'SESSION_FULL'; end if;
  begin
    insert into session_players (session_id, user_id, display_name) values (v_s.id, v_uid, v_name);
  exception when unique_violation then
    raise exception 'NAME_TAKEN';
  end;
  update sessions set last_activity = now() where id = v_s.id;
  return v_s.id;
end $$;

-- ========== Perbaikan: pemindahan owner ==========
create or replace function public.heartbeat(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_s sessions;
begin
  if not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  update session_players set last_seen = now() where session_id = p_session and user_id = auth.uid();
  select * into v_s from sessions where id = p_session;
  if v_s.status <> 'closed' and not exists (
       select 1 from session_players o where o.session_id = p_session and o.user_id = v_s.owner_id
         and o.last_seen >= now() - interval '90 seconds') then
    update sessions set owner_id = (
        select user_id from session_players
        where session_id = p_session and last_seen > now() - interval '40 seconds'
        order by joined_at limit 1)
      where id = p_session;
  end if;
end $$;

create or replace function public.leave_session(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_s sessions; v_next uuid;
begin
  select * into v_s from sessions where id = p_session for update;
  if not found or not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  delete from session_players where session_id = p_session and user_id = auth.uid();
  if v_s.owner_id = auth.uid() then
    -- utamakan pemain yang masih online
    select user_id into v_next from session_players where session_id = p_session
      order by (last_seen > now() - interval '90 seconds') desc, joined_at limit 1;
    if v_next is null then update sessions set status = 'closed' where id = p_session;
    else update sessions set owner_id = v_next where id = p_session; end if;
  end if;
end $$;

-- ========== Perbaikan: batas 3 sesi tersangkut sesi lama ==========
create or replace function public.create_session(p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_name text; v_code text; v_id uuid; v_try int := 0;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED'; end if;
  v_name := public._clean_name(p_name);
  -- tutup otomatis sesi milik sendiri yang sudah kosong (tak ada pemain online 10 menit terakhir)
  update sessions s set status = 'closed' where s.owner_id = v_uid and s.status <> 'closed'
    and not exists (select 1 from session_players p where p.session_id = s.id and p.last_seen > now() - interval '10 minutes');
  if (select count(*) from sessions where owner_id = v_uid and status <> 'closed') >= 3 then
    raise exception 'TOO_MANY_SESSIONS';
  end if;
  loop
    v_code := '';
    for k in 1..6 loop v_code := v_code || substr(v_alphabet, 1 + floor(random() * 32)::int, 1); end loop;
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

-- Batas waktu "online" untuk peran wajib disamakan jadi 90 detik (tab yang di-minimize bisa melambat hingga 60 detik).
create or replace function public.start_ceremony(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_s sessions; v_missing text[];
begin
  select * into v_s from sessions where id = p_session for update;
  if not found or not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  if not public._can_control(p_session) then raise exception 'FORBIDDEN'; end if;
  if v_s.status <> 'lobby' then raise exception 'NOT_IN_LOBBY'; end if;
  select array_agg(r) into v_missing from unnest(v_s.required_roles) r
    where not exists (select 1 from session_players
                      where session_id = p_session and role_key = r and last_seen > now() - interval '90 seconds');
  if v_missing is not null then raise exception 'MISSING_ROLES:%', array_to_string(v_missing, ','); end if;
  update sessions set status = 'running', last_activity = now() where id = p_session;
  update ceremony_state set stage_idx = 0, stage_started_at = now(), paused_elapsed_ms = null,
    version = version + 1, updated_at = now() where session_id = p_session;
end $$;

-- Saran Supabase Advisor: kunci search_path
alter function public._clean_name(text) set search_path = public;
alter function public.server_time() set search_path = public;

-- ========== Hak akses (eksplisit; jangan andalkan bawaan Supabase) ==========
revoke execute on function public._puzzle_stage_change(), public._puzzle_reader(uuid), public._puzzle_guard(uuid, int[]),
  public.puzzle_move(uuid, int[]), public.puzzle_submit(uuid, int[]), public.set_avatar(uuid, text) from public, anon, authenticated;
grant execute on function public.puzzle_move(uuid, int[]), public.puzzle_submit(uuid, int[]), public.set_avatar(uuid, text) to authenticated;

commit;
