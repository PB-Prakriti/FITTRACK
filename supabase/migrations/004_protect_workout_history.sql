-- Review only. Apply separately after verifying Stage 8.2 (003) is installed.
-- No workout rows are changed. The existing RPC is kept private behind a guard.
begin;
set local search_path = pg_catalog;

do $preflight$
DECLARE
  f record;
begin
  select p.* into f from pg_proc p
  where p.oid = to_regprocedure('public.fittrack_workout_write(uuid,uuid,text,jsonb)');
  if not found or f.proowner <> (select oid from pg_roles where rolname = current_user)
     or current_user in ('anon', 'authenticated')
     or not f.prosecdef or f.prorettype <> 'jsonb'::regtype
     or not coalesce(f.proconfig @> array['search_path=pg_catalog'], false) then
    raise exception 'Run as the trusted owner of the Stage 8.2 workout RPC.';
  end if;
  if to_regprocedure('public.fittrack_workout_write_v1(uuid,uuid,text,jsonb)') is not null then
    raise exception 'Workout history protection may already be installed.';
  end if;
end;
$preflight$;

alter function public.fittrack_workout_write(uuid,uuid,text,jsonb)
  rename to fittrack_workout_write_v1;
revoke all on function public.fittrack_workout_write_v1(uuid,uuid,text,jsonb)
  from public, anon, authenticated, service_role;

create function public.fittrack_workout_write(
  p_workspace_id uuid, p_expected_version uuid, p_operation text, p_payload jsonb
) returns jsonb language plpgsql security definer set search_path = pg_catalog
as $guard$
declare
  u uuid := auth.uid();
  w public.workspaces%rowtype;
  d date;
  today date;
begin
  -- Match the original RPC's authorization and lock order before inspecting data.
  if u is null or not public.is_workspace_member(p_workspace_id) then
    raise exception using errcode = '42501', message = 'Workspace membership is required.';
  end if;
  select * into w from public.workspaces where id = p_workspace_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'Workspace access is unavailable.';
  end if;
  if w.owner_id <> u then
    perform 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = u for share;
    if not found then
      raise exception using errcode = '42501', message = 'Workspace membership is required.';
    end if;
  end if;
  if p_expected_version is distinct from w.workout_version then
    return jsonb_build_object('status','conflict','workout_version',w.workout_version);
  end if;

  if p_operation in ('session', 'reset') then
    if w.workout_schedule_timezone is null or not exists (
      select 1 from pg_timezone_names where name = w.workout_schedule_timezone
    ) then
      raise exception using errcode = '22023', message = 'A trusted workspace timezone is required.';
    end if;
    if jsonb_typeof(p_payload->'date') is distinct from 'string'
       or (p_payload->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception using errcode = '22023', message = 'A local date is required.';
    end if;
    d := (p_payload->>'date')::date;
    today := (clock_timestamp() at time zone w.workout_schedule_timezone)::date;
    -- Past sessions, including unfinished ones, are immutable through normal writes.
    -- Future sessions cannot be reset or edited either. Import remains a separate path.
    if d <> today then
      raise exception using errcode = '22023', message = 'Only today’s workout can be changed or reset.';
    end if;
    -- Completion closes the session, even on the same local day.
    if exists (select 1 from public.workout_sessions
               where workspace_id = p_workspace_id and session_date = d and is_completed) then
      raise exception using errcode = '22023', message = 'Completed workouts cannot be changed or reset.';
    end if;
  end if;

  -- The original RPC still validates all payload fields and performs the atomic write.
  return public.fittrack_workout_write_v1(p_workspace_id, p_expected_version, p_operation, p_payload);
end;
$guard$;
revoke all on function public.fittrack_workout_write(uuid,uuid,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.fittrack_workout_write(uuid,uuid,text,jsonb) to authenticated;

do $postflight$
begin
  if has_function_privilege('anon', 'public.fittrack_workout_write_v1(uuid,uuid,text,jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.fittrack_workout_write_v1(uuid,uuid,text,jsonb)', 'EXECUTE')
     or has_function_privilege('service_role', 'public.fittrack_workout_write_v1(uuid,uuid,text,jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.fittrack_workout_write(uuid,uuid,text,jsonb)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.fittrack_workout_write(uuid,uuid,text,jsonb)', 'EXECUTE') then
    raise exception 'Unexpected workout RPC execution privileges.';
  end if;
end;
$postflight$;
commit;
