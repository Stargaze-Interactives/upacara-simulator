-- Upacara Simulator — migrasi 0003. Jalankan setelah 0002 (aman diulang).
-- Main sendirian (hanya satu pemain online): peran wajib tidak dituntut, Pemimpin Upacara dijalankan AI.
-- Begitu ada pemain online lain di lobi, peran wajib berlaku lagi seperti biasa.
create or replace function public.start_ceremony(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_s sessions; v_missing text[];
begin
  select * into v_s from sessions where id = p_session for update;
  if not found or not public.is_member(p_session) then raise exception 'NOT_MEMBER'; end if;
  if not public._can_control(p_session) then raise exception 'FORBIDDEN'; end if;
  if v_s.status <> 'lobby' then raise exception 'NOT_IN_LOBBY'; end if;
  if exists (select 1 from session_players where session_id = p_session and user_id <> auth.uid()
               and last_seen > now() - interval '90 seconds') then
    select array_agg(r) into v_missing from unnest(v_s.required_roles) r
      where not exists (select 1 from session_players
                        where session_id = p_session and role_key = r and last_seen > now() - interval '90 seconds');
    if v_missing is not null then raise exception 'MISSING_ROLES:%', array_to_string(v_missing, ','); end if;
  end if;
  update sessions set status = 'running', last_activity = now() where id = p_session;
  update ceremony_state set stage_idx = 0, stage_started_at = now(), paused_elapsed_ms = null,
    version = version + 1, updated_at = now() where session_id = p_session;
end $$;
revoke execute on function public.start_ceremony(uuid) from public, anon;
grant execute on function public.start_ceremony(uuid) to authenticated;
