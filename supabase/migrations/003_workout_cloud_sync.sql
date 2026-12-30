-- FITTRACK Stage 8.2 draft. Review before separately authorized application.
-- Replaces the unapplied Stage 8A draft. Do not run on an already migrated project.
begin;
set local search_path = pg_catalog;

-- Fail before DDL if the trusted operator is not the owner of the existing
-- security-sensitive functions. Renaming a function preserves its owner.
do $preflight$
declare
  f record;
  t record;
  privilege_name text;
  role_info record;
  migration_role oid;
begin
  select oid into migration_role from pg_roles where rolname = current_user;
  if current_user in ('anon', 'authenticated') then
    raise exception 'Use a trusted migration role.';
  end if;
  if has_schema_privilege('anon', 'public', 'CREATE')
     or has_schema_privilege('authenticated', 'public', 'CREATE') then
    raise exception 'API roles must not have CREATE on the public schema.';
  end if;
  if to_regprocedure('public.fittrack_import_workout_backup_legacy(uuid,jsonb,boolean)') is not null
     or exists (select 1 from pg_attribute
       where attrelid = 'public.workspaces'::regclass and attname = 'workout_version' and not attisdropped) then
    raise exception 'Stage 8.2 objects already exist; inspect the migration state.';
  end if;
  for f in
    select expected.signature, expected.result_type, p.oid, p.proowner,
           p.prosecdef, p.proconfig, p.prorettype
    from (values
      ('public.import_workout_backup(uuid,jsonb,boolean)', 'jsonb'::regtype),
      ('public.is_workspace_member(uuid)', 'boolean'::regtype),
      ('public.is_workspace_owner(uuid)', 'boolean'::regtype)
    ) expected(signature, result_type)
    left join pg_proc p on p.oid = to_regprocedure(expected.signature)
  loop
    if f.oid is null or f.proowner <> migration_role
       or not f.prosecdef or f.prorettype <> f.result_type
       or not coalesce(f.proconfig @> array['search_path=pg_catalog'], false) then
      raise exception 'Unexpected owner or security settings for %', f.signature;
    end if;
  end loop;

  select rolsuper, rolbypassrls into role_info from pg_roles where rolname = current_user;
  if not has_schema_privilege(current_user, 'public', 'USAGE')
     or not has_schema_privilege(current_user, 'public', 'CREATE')
     or not has_schema_privilege(current_user, 'auth', 'USAGE')
     or not coalesce(has_function_privilege(current_user, to_regprocedure('auth.uid()'), 'EXECUTE'), false) then
    raise exception 'Migration role needs public schema creation, public/auth access and auth.uid() execution.';
  end if;
  for t in
    select c.oid, x.name as relname, c.relowner, c.relrowsecurity, c.relforcerowsecurity, x.privileges
    from (values
      ('workspaces', array['SELECT','UPDATE']),
      ('workspace_members', array['SELECT']),
      ('workout_plans', array['SELECT','INSERT','UPDATE']),
      ('workout_sessions', array['SELECT','INSERT','UPDATE','DELETE']),
      ('exercise_completions', array['SELECT','INSERT','DELETE']),
      ('workout_schedule_events', array['SELECT','INSERT','UPDATE']),
      ('workout_reschedules', array['SELECT','INSERT','UPDATE','DELETE']),
      ('local_data_imports', array['SELECT','INSERT'])
    ) x(name, privileges)
    join pg_namespace n on n.nspname = 'public'
    left join pg_class c on c.relnamespace = n.oid and c.relname = x.name and c.relkind = 'r'
  loop
    if t.oid is null then
      raise exception 'Required table % is missing', t.relname;
    end if;
    if not t.relrowsecurity then
      raise exception 'RLS must be enabled on %', t.relname;
    end if;
    if t.relrowsecurity and not (role_info.rolsuper or role_info.rolbypassrls
      or (not t.relforcerowsecurity and pg_has_role(migration_role, t.relowner, 'USAGE'))) then
      raise exception 'Migration role cannot bypass RLS on %', t.relname;
    end if;
    foreach privilege_name in array t.privileges loop
      if not has_table_privilege(current_user, t.oid, privilege_name) then
        raise exception 'Migration role lacks % on %', privilege_name, t.relname;
      end if;
    end loop;
  end loop;
  if not has_any_column_privilege(current_user, 'public.workspace_members', 'UPDATE') then
    raise exception 'Migration role needs UPDATE on a workspace_members column for FOR SHARE.';
  end if;
  if not exists (
    select 1 from pg_attribute where attrelid = 'public.exercise_completions'::regclass
      and attname = 'completed_at' and atttypid = 'timestamptz'::regtype
      and not attnotnull and not attisdropped
  ) then
    raise exception 'Stage 7B nullable completion timestamps are required.';
  end if;
  for t in select * from (values
    ('public.workspaces', 'workspaces_protect_identity', 'public.prevent_workspace_identity_change()'),
    ('public.workout_plans', 'workout_plans_keep_workspace', 'public.prevent_workspace_reassignment()'),
    ('public.workout_sessions', 'workout_sessions_keep_workspace', 'public.prevent_workspace_reassignment()'),
    ('public.exercise_completions', 'exercise_completions_keep_workspace', 'public.prevent_workspace_reassignment()'),
    ('public.workout_schedule_events', 'workout_schedule_events_keep_workspace', 'public.prevent_workspace_reassignment()'),
    ('public.workout_reschedules', 'workout_reschedules_keep_workspace', 'public.prevent_workspace_reassignment()')
  ) expected(table_name, trigger_name, function_name)
  loop
    if not exists (select 1 from pg_trigger
      where tgrelid = to_regclass(t.table_name) and tgname = t.trigger_name
        and tgfoid = to_regprocedure(t.function_name) and tgenabled in ('O','A') and not tgisinternal) then
      raise exception 'Required identity or workspace protection trigger missing: %', t.trigger_name;
    end if;
  end loop;
end;
$preflight$;

-- The zero token means no writes since installation or workspace creation.
-- Every subsequent change replaces it with a random UUID.
alter table public.workspaces
  add column workout_version uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
  add column workout_schedule_timezone text;

-- Preserve the original workspace API while protecting the new columns.
revoke insert, update on public.workspaces from public, anon, authenticated;
grant insert (id, name, owner_id, tracking_started_on, created_at, updated_at),
      update (id, name, owner_id, tracking_started_on, created_at, updated_at)
  on public.workspaces to authenticated;

create function public.fittrack_touch_workout_version()
returns trigger language plpgsql security definer set search_path = pg_catalog
as $function$
begin
  -- Existing workspace reassignment triggers prohibit moving rows.
  if tg_op = 'DELETE' then
    update public.workspaces set workout_version = gen_random_uuid() where id = old.workspace_id;
  else
    update public.workspaces set workout_version = gen_random_uuid() where id = new.workspace_id;
  end if;
  -- The workspace may already be gone during a cascade.
  return null;
end;
$function$;
revoke all on function public.fittrack_touch_workout_version() from public, anon, authenticated;

create trigger fittrack_version_plans after insert or update or delete on public.workout_plans
  for each row execute function public.fittrack_touch_workout_version();
create trigger fittrack_version_sessions after insert or update or delete on public.workout_sessions
  for each row execute function public.fittrack_touch_workout_version();
create trigger fittrack_version_completions after insert or update or delete on public.exercise_completions
  for each row execute function public.fittrack_touch_workout_version();
create trigger fittrack_version_schedule after insert or update or delete on public.workout_schedule_events
  for each row execute function public.fittrack_touch_workout_version();
create trigger fittrack_version_reschedules after insert or update or delete on public.workout_reschedules
  for each row execute function public.fittrack_touch_workout_version();

create function public.fittrack_touch_calendar_version()
returns trigger language plpgsql set search_path = pg_catalog
as $function$
begin
  if (new.workout_schedule_timezone, new.tracking_started_on)
     is distinct from (old.workout_schedule_timezone, old.tracking_started_on) then
    new.workout_version := gen_random_uuid();
  end if;
  return new;
end;
$function$;
revoke all on function public.fittrack_touch_calendar_version() from public, anon, authenticated;
create trigger fittrack_version_calendar before update of workout_schedule_timezone, tracking_started_on on public.workspaces
  for each row execute function public.fittrack_touch_calendar_version();

-- Read the dated schedule, never the legacy scheduled cache.
create function public.fittrack_scheduled_on(p_workspace_id uuid, p_day smallint, p_date date)
returns boolean language sql stable set search_path = pg_catalog
as $function$
  select coalesce(
    (select e.scheduled from public.workout_schedule_events e
     where e.workspace_id = p_workspace_id and e.day_of_week = p_day and e.effective_on <= p_date
     order by e.effective_on desc limit 1),
    (select p.schedule_baseline from public.workout_plans p
     where p.workspace_id = p_workspace_id and p.day_of_week = p_day)
  );
$function$;
revoke all on function public.fittrack_scheduled_on(uuid, smallint, date) from public, anon, authenticated;

-- Validate new plan prescriptions and new completion rows. Numeric JSON is
-- checked before conversion, including integral values represented as 3.0.
create function public.fittrack_validate_exercises(p_exercises jsonb)
returns void language plpgsql set search_path = pg_catalog
as $function$
declare
  e jsonb;
  n numeric;
begin
  if jsonb_typeof(p_exercises) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Exercises must be an array.';
  end if;
  for e in select value from jsonb_array_elements(p_exercises) loop
    if jsonb_typeof(e) is distinct from 'object' then
      raise exception using errcode = '22023', message = 'Invalid exercise.';
    end if;
    if jsonb_typeof(e->'id') is distinct from 'string'
       or length(btrim(e->>'id')) = 0 or length(e->>'id') > 512
       or jsonb_typeof(e->'name') is distinct from 'string' or length(btrim(e->>'name')) = 0
       or jsonb_typeof(e->'sets') is distinct from 'number'
       or jsonb_typeof(e->'quantity') is distinct from 'number'
       or jsonb_typeof(e->'unit') is distinct from 'string'
       or jsonb_typeof(e->'note') is distinct from 'string'
       or (e ? 'performance' and jsonb_typeof(e->'performance') is distinct from 'object') then
      raise exception using errcode = '22023', message = 'Invalid exercise fields.';
    end if;
    n := (e->>'sets')::numeric;
    if n < 1 or n > 2147483647 or n <> trunc(n) then
      raise exception using errcode = '22023', message = 'Invalid exercise sets.';
    end if;
    n := (e->>'quantity')::numeric;
    if n < 0 or n > 99999999.99 or n <> round(n, 2) then
      raise exception using errcode = '22023', message = 'Invalid exercise quantity.';
    end if;
  end loop;
  if exists (select 1 from jsonb_array_elements(p_exercises) x
             group by x->>'id' having count(*) > 1) then
    raise exception using errcode = '22023', message = 'Duplicate exercise IDs.';
  end if;
end;
$function$;
revoke all on function public.fittrack_validate_exercises(jsonb) from public, anon, authenticated;

-- Keep the owner-only Stage 7B implementation behind an admission check.
-- Its advisory lock must always precede the workspace lock.
alter function public.import_workout_backup(uuid, jsonb, boolean)
  rename to fittrack_import_workout_backup_legacy;
revoke all on function public.fittrack_import_workout_backup_legacy(uuid, jsonb, boolean)
  from public, anon, authenticated;

create function public.import_workout_backup(
  p_workspace_id uuid, p_payload jsonb, p_apply boolean default false
)
returns jsonb language plpgsql security definer set search_path = pg_catalog
as $function$
declare
  v_version uuid;
  v_owner uuid;
  v_fingerprint text;
begin
  if auth.uid() is null or not public.is_workspace_owner(p_workspace_id) then
    raise exception using errcode = '42501', message = 'Only the workspace owner can import workouts.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text, 0));
  select workout_version, owner_id into v_version, v_owner
  from public.workspaces where id = p_workspace_id for update;
  if not found or v_owner is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'Workspace access is unavailable.';
  end if;
  v_fingerprint := encode(sha256(convert_to(p_payload::text, 'UTF8')), 'hex');
  if exists (select 1 from public.local_data_imports
             where workspace_id = p_workspace_id and source_storage_key = 'fittrack.workouts.v1'
               and source_fingerprint = v_fingerprint) then
    return public.fittrack_import_workout_backup_legacy(p_workspace_id, p_payload, p_apply);
  end if;
  if v_version <> '00000000-0000-0000-0000-000000000000'::uuid or exists (
    select 1 from public.workout_plans where workspace_id = p_workspace_id
  ) or exists (
    select 1 from public.local_data_imports
    where workspace_id = p_workspace_id and source_storage_key = 'fittrack.workouts.v1'
  ) then
    raise exception using errcode = '22023', message = 'Initial import requires an unused workout workspace.';
  end if;
  return public.fittrack_import_workout_backup_legacy(p_workspace_id, p_payload, p_apply);
end;
$function$;
revoke all on function public.import_workout_backup(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.import_workout_backup(uuid, jsonb, boolean) to authenticated;

-- Reads remain member-scoped. All normal writes go through the RPC below.
revoke all on table public.workout_plans, public.workout_sessions,
  public.exercise_completions, public.workout_schedule_events, public.workout_reschedules,
  public.local_data_imports from public, anon, authenticated;
grant select on table public.workout_plans, public.workout_sessions,
  public.exercise_completions, public.workout_schedule_events, public.workout_reschedules,
  public.local_data_imports to authenticated;

drop policy if exists workout_plans_workspace_access on public.workout_plans;
create policy workout_plans_workspace_access on public.workout_plans for select to authenticated
  using (public.is_workspace_member(workspace_id));
drop policy if exists workout_sessions_workspace_access on public.workout_sessions;
create policy workout_sessions_workspace_access on public.workout_sessions for select to authenticated
  using (public.is_workspace_member(workspace_id));
drop policy if exists exercise_completions_workspace_access on public.exercise_completions;
create policy exercise_completions_workspace_access on public.exercise_completions for select to authenticated
  using (public.is_workspace_member(workspace_id));
drop policy if exists workout_schedule_events_workspace_access on public.workout_schedule_events;
create policy workout_schedule_events_workspace_access on public.workout_schedule_events for select to authenticated
  using (public.is_workspace_member(workspace_id));
drop policy if exists workout_reschedules_workspace_access on public.workout_reschedules;
create policy workout_reschedules_workspace_access on public.workout_reschedules for select to authenticated
  using (public.is_workspace_member(workspace_id));
drop policy if exists local_data_imports_insert_member on public.local_data_imports;
drop policy if exists local_data_imports_update_member on public.local_data_imports;
drop policy if exists local_data_imports_delete_member on public.local_data_imports;
drop policy if exists local_data_imports_select_member on public.local_data_imports;
create policy local_data_imports_select_member on public.local_data_imports for select to authenticated
  using (public.is_workspace_member(workspace_id));

-- A single entry point. Each call is one PostgreSQL transaction. The expected
-- version is mandatory even for creates, so a deleted row cannot be revived
-- by an old request. Conflicts never perform any workout writes.
create function public.fittrack_workout_write(
  p_workspace_id uuid, p_expected_version uuid, p_operation text, p_payload jsonb
)
returns jsonb language plpgsql security definer set search_path = pg_catalog
as $function$
declare
  u uuid := auth.uid();
  w public.workspaces%rowtype;
  p public.workout_plans%rowtype;
  s public.workout_sessions%rowtype;
  r public.workout_reschedules%rowtype;
  d date;
  target date;
  today date;
  day_num smallint;
  target_day smallint;
  scheduled_now boolean;
  completed boolean;
  e jsonb;
  ids jsonb;
  k text;
  sid uuid;
  minutes_num numeric;
  next_event date;
  result_version uuid;
  allowed_keys text[];
begin
  if u is null or not public.is_workspace_member(p_workspace_id) then
    raise exception using errcode = '42501', message = 'Workspace membership is required.';
  end if;
  select * into w from public.workspaces where id = p_workspace_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'Workspace access is unavailable.';
  end if;
  -- Recheck after the workspace lock. Removal waits for an authorized save.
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
  if jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'An operation payload is required.';
  end if;
  allowed_keys := case p_operation
    when 'plan' then array['day_of_week','title','rest_note','exercises']
    when 'session' then array['date','is_completed','exercise_ids']
    when 'reset' then array['date']
    when 'schedule' then array['date','day_of_week','scheduled']
    when 'reschedule' then array['date','target_date','session_minutes']
    else null end;
  if allowed_keys is null or exists (
    select 1 from jsonb_object_keys(p_payload) as keys(key) where not (key = any(allowed_keys))
  ) then
    raise exception using errcode = '22023', message = 'Unknown operation or payload field.';
  end if;

  if p_operation = 'plan' then
    if jsonb_typeof(p_payload->'day_of_week') is distinct from 'number'
       or (p_payload->>'day_of_week') !~ '^[1-7]$'
       or jsonb_typeof(p_payload->'title') is distinct from 'string'
       or length(btrim(p_payload->>'title')) = 0
       or jsonb_typeof(p_payload->'rest_note') is distinct from 'string' then
      raise exception using errcode = '22023', message = 'Invalid plan fields.';
    end if;
    day_num := (p_payload->>'day_of_week')::smallint;
    perform public.fittrack_validate_exercises(p_payload->'exercises');
    update public.workout_plans set title = p_payload->>'title', rest_note = p_payload->>'rest_note',
      exercises = p_payload->'exercises', updated_at = clock_timestamp()
    where workspace_id = p_workspace_id and day_of_week = day_num;
    if not found then
      raise exception using errcode = '22023', message = 'The weekday plan does not exist.';
    end if;
  elsif p_operation in ('session','reset','schedule','reschedule') then
    if w.workout_schedule_timezone is null or not exists (
      select 1 from pg_timezone_names where name = w.workout_schedule_timezone
    ) then
      raise exception using errcode = '22023', message = 'A trusted workspace timezone is required.';
    end if;
    today := (clock_timestamp() at time zone w.workout_schedule_timezone)::date;
    if jsonb_typeof(p_payload->'date') is distinct from 'string'
       or (p_payload->>'date') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception using errcode = '22023', message = 'A local date is required.';
    end if;
    d := (p_payload->>'date')::date;
    if not isfinite(d) then
      raise exception using errcode = '22023', message = 'Invalid date.';
    end if;
    day_num := extract(isodow from d)::smallint;

    if p_operation = 'reset' then
      delete from public.workout_sessions where workspace_id = p_workspace_id and session_date = d;
      if not found then
        return jsonb_build_object('status','not_found','workout_version',w.workout_version);
      end if;

    elsif p_operation = 'session' then
      if jsonb_typeof(p_payload->'is_completed') is distinct from 'boolean'
         or jsonb_typeof(p_payload->'exercise_ids') is distinct from 'array' then
        raise exception using errcode = '22023', message = 'Invalid session fields.';
      end if;
      completed := (p_payload->>'is_completed')::boolean;
      ids := p_payload->'exercise_ids';
      if exists (select 1 from jsonb_array_elements(ids) x
                 where jsonb_typeof(x) <> 'string' or length(btrim(x #>> '{}')) = 0
                    or length(x #>> '{}') > 512)
         or exists (select 1 from jsonb_array_elements(ids) x group by x having count(*) > 1) then
        raise exception using errcode = '22023', message = 'Invalid or duplicate exercise IDs.';
      end if;
      select * into s from public.workout_sessions where workspace_id = p_workspace_id and session_date = d;
      if found then
        sid := s.id;
        scheduled_now := s.scheduled_snapshot;
      else
        select plan_day_of_week into target_day from public.workout_reschedules
        where workspace_id = p_workspace_id and target_date = d;
        if found then
          day_num := target_day;
          scheduled_now := true;
        elsif exists (select 1 from public.workout_reschedules where workspace_id = p_workspace_id and source_date = d) then
          scheduled_now := false;
        else
          scheduled_now := public.fittrack_scheduled_on(p_workspace_id, day_num, d);
        end if;
        if scheduled_now is distinct from true then
          raise exception using errcode = '22023', message = 'A new session requires a scheduled workout.';
        end if;
        select * into p from public.workout_plans where workspace_id = p_workspace_id and day_of_week = day_num;
        if not found then
          raise exception using errcode = '22023', message = 'The weekday plan does not exist.';
        end if;
        insert into public.workout_sessions(workspace_id, workout_plan_id, session_date, plan_day_of_week,
          title_snapshot, scheduled_snapshot, plan_snapshot, is_completed, completed_at)
        values (p_workspace_id, p.id, d, day_num, p.title, true,
          jsonb_build_object('title',p.title,'scheduled',true,'restNote',p.rest_note,'exercises',p.exercises),
          false, null) returning id into sid;
        select * into s from public.workout_sessions where workspace_id = p_workspace_id and id = sid;
      end if;
      if completed and not s.is_completed and (not scheduled_now or d > today) then
        raise exception using errcode = '22023', message = 'Rest or future workouts cannot be completed.';
      end if;
      -- Retained rows, including their historical timestamps, are untouched.
      for k in select value #>> '{}' from jsonb_array_elements(ids) loop
        if not exists (select 1 from public.exercise_completions
                       where workspace_id = p_workspace_id and workout_session_id = sid and client_exercise_key = k) then
          if not scheduled_now or d > today then
            raise exception using errcode = '22023', message = 'Cannot check exercises on a rest or future date.';
          end if;
          select value into e from jsonb_array_elements(s.plan_snapshot->'exercises') where value->>'id' = k;
          if not found then
            raise exception using errcode = '22023', message = 'Exercise is not in the session snapshot.';
          end if;
          perform public.fittrack_validate_exercises(jsonb_build_array(e));
          insert into public.exercise_completions(workspace_id, workout_session_id, client_exercise_key,
            exercise_name, sets, quantity, unit, note, performance, completed_at)
          values (p_workspace_id, sid, k, e->>'name', (e->>'sets')::numeric::integer,
            (e->>'quantity')::numeric, e->>'unit', e->>'note', coalesce(e->'performance','{}'::jsonb), null);
        end if;
      end loop;
      delete from public.exercise_completions c
      where c.workspace_id = p_workspace_id and c.workout_session_id = sid
        and not (ids ? c.client_exercise_key);
      update public.workout_sessions set is_completed = completed,
        completed_at = case when not completed then null when s.is_completed then s.completed_at else clock_timestamp() end,
        updated_at = clock_timestamp()
      where workspace_id = p_workspace_id and id = sid;

    elsif p_operation = 'schedule' then
      if d < today or jsonb_typeof(p_payload->'scheduled') is distinct from 'boolean'
         or jsonb_typeof(p_payload->'day_of_week') is distinct from 'number'
         or (p_payload->>'day_of_week') !~ '^[1-7]$' then
        raise exception using errcode = '22023', message = 'Invalid schedule change.';
      end if;
      day_num := (p_payload->>'day_of_week')::smallint;
      scheduled_now := (p_payload->>'scheduled')::boolean;
      if not exists (select 1 from public.workout_plans where workspace_id = p_workspace_id and day_of_week = day_num) then
        raise exception using errcode = '22023', message = 'The weekday plan does not exist.';
      end if;
      if d <= today and exists (select 1 from public.workout_schedule_events
          where workspace_id = p_workspace_id and day_of_week = day_num and effective_on = d) then
        raise exception using errcode = '22023', message = 'Historical schedule events are immutable.';
      end if;
      select min(effective_on) into next_event from public.workout_schedule_events
      where workspace_id = p_workspace_id and day_of_week = day_num and effective_on > d;
      if public.fittrack_scheduled_on(p_workspace_id, day_num, d) is distinct from scheduled_now and exists (
        select 1 from (
          select session_date as x from public.workout_sessions where workspace_id = p_workspace_id
          union all select source_date from public.workout_reschedules where workspace_id = p_workspace_id
          union all select target_date from public.workout_reschedules where workspace_id = p_workspace_id
        ) dates where x >= d and (next_event is null or x < next_event)
          and extract(isodow from x) = day_num
      ) then
        raise exception using errcode = '22023', message = 'Schedule change affects recorded or rescheduled dates.';
      end if;
      insert into public.workout_schedule_events(workspace_id, day_of_week, effective_on, scheduled, created_by)
      values (p_workspace_id, day_num, d, scheduled_now, u)
      on conflict (workspace_id, day_of_week, effective_on) do update set scheduled = excluded.scheduled;
      if d = today then
        update public.workout_plans set scheduled = scheduled_now, updated_at = clock_timestamp()
        where workspace_id = p_workspace_id and day_of_week = day_num;
      end if;

    else
      if d < today then
        raise exception using errcode = '22023', message = 'Past reschedules are immutable.';
      end if;
      select * into r from public.workout_reschedules where workspace_id = p_workspace_id and source_date = d;
      if r.target_date < today then
        raise exception using errcode = '22023', message = 'Past reschedules are immutable.';
      end if;
      if p_payload ? 'target_date' and jsonb_typeof(p_payload->'target_date') = 'null' then
        target := null;
      elsif jsonb_typeof(p_payload->'target_date') = 'string'
            and (p_payload->>'target_date') ~ '^\d{4}-\d{2}-\d{2}$' then
        target := (p_payload->>'target_date')::date;
      else
        raise exception using errcode = '22023', message = 'A target date or null is required.';
      end if;
      if exists (select 1 from public.workout_sessions where workspace_id = p_workspace_id
                 and session_date in (d, target, r.target_date)) then
        raise exception using errcode = '22023', message = 'A reschedule affects a recorded session.';
      end if;
      if target is null then
        delete from public.workout_reschedules where workspace_id = p_workspace_id and source_date = d;
        if not found then
          return jsonb_build_object('status','not_found','workout_version',w.workout_version);
        end if;
      else
        target_day := extract(isodow from target)::smallint;
        if target <= d or public.fittrack_scheduled_on(p_workspace_id, day_num, d) is distinct from true
           or public.fittrack_scheduled_on(p_workspace_id, target_day, target) is distinct from false
           or exists (select 1 from public.workout_reschedules where workspace_id = p_workspace_id
                      and source_date <> d and (source_date in (d,target) or target_date in (d,target))) then
          raise exception using errcode = '22023', message = 'Invalid or overlapping reschedule.';
        end if;
        if p_payload->'session_minutes' is null or jsonb_typeof(p_payload->'session_minutes') = 'null' then
          minutes_num := null;
        elsif jsonb_typeof(p_payload->'session_minutes') = 'number' then
          minutes_num := (p_payload->>'session_minutes')::numeric;
          if minutes_num < 1 or minutes_num > 32767 or minutes_num <> trunc(minutes_num) then
            raise exception using errcode = '22023', message = 'Invalid duration.';
          end if;
        else
          raise exception using errcode = '22023', message = 'Invalid duration.';
        end if;
        insert into public.workout_reschedules(workspace_id, source_date, target_date, plan_day_of_week, session_minutes, created_by)
        values (p_workspace_id, d, target, day_num, minutes_num::smallint, u)
        on conflict (workspace_id, source_date) do update
          set target_date = excluded.target_date, plan_day_of_week = excluded.plan_day_of_week,
              session_minutes = excluded.session_minutes;
      end if;
    end if;
  else
    raise exception using errcode = '22023', message = 'Unknown workout operation.';
  end if;

  select workout_version into result_version from public.workspaces where id = p_workspace_id;
  return jsonb_build_object('status','saved','workout_version',result_version);
end;
$function$;
revoke all on function public.fittrack_workout_write(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.fittrack_workout_write(uuid, uuid, text, jsonb) to authenticated;

-- Revocation must also cover inherited and column-level privileges. Unknown
-- policies or grants require review rather than silently weakening isolation.
do $postflight$
declare
  t record;
  f record;
begin
  for t in
    select c.oid, c.relname, c.relrowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in
      ('workout_plans','workout_sessions','exercise_completions',
       'workout_schedule_events','workout_reschedules','local_data_imports')
  loop
    if not t.relrowsecurity
       or has_any_column_privilege('authenticated', t.oid, 'INSERT,UPDATE,REFERENCES')
       or has_table_privilege('authenticated', t.oid, 'DELETE,TRUNCATE,TRIGGER')
       or has_any_column_privilege('anon', t.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
       or has_table_privilege('anon', t.oid, 'DELETE,TRUNCATE,TRIGGER')
       or not has_table_privilege('authenticated', t.oid, 'SELECT') then
      raise exception 'Unexpected effective API privileges on %', t.relname;
    end if;
    if (select count(*) from pg_policy where polrelid = t.oid) <> 1
       or not exists (select 1 from pg_policy
         where polrelid = t.oid and polcmd = 'r'
           and polroles = array[(select oid from pg_roles where rolname = 'authenticated')]::oid[]) then
      raise exception 'Unexpected RLS policies on %', t.relname;
    end if;
  end loop;
  if has_column_privilege('authenticated', 'public.workspaces', 'workout_version', 'INSERT,UPDATE')
     or has_column_privilege('authenticated', 'public.workspaces', 'workout_schedule_timezone', 'INSERT,UPDATE')
     or has_column_privilege('anon', 'public.workspaces', 'workout_version', 'INSERT,UPDATE')
     or has_column_privilege('anon', 'public.workspaces', 'workout_schedule_timezone', 'INSERT,UPDATE') then
    raise exception 'Protected workspace columns are API-writable.';
  end if;
  for f in select * from (values
    ('public.fittrack_import_workout_backup_legacy(uuid,jsonb,boolean)', false),
    ('public.fittrack_touch_workout_version()', false),
    ('public.fittrack_touch_calendar_version()', false),
    ('public.fittrack_scheduled_on(uuid,smallint,date)', false),
    ('public.fittrack_validate_exercises(jsonb)', false),
    ('public.import_workout_backup(uuid,jsonb,boolean)', true),
    ('public.fittrack_workout_write(uuid,uuid,text,jsonb)', true)
  ) expected(signature, authenticated_execute)
  loop
    if to_regprocedure(f.signature) is null
       or has_function_privilege('anon', to_regprocedure(f.signature), 'EXECUTE')
       or has_function_privilege('authenticated', to_regprocedure(f.signature), 'EXECUTE') <> f.authenticated_execute then
      raise exception 'Unexpected API execution privileges on %', f.signature;
    end if;
  end loop;
end;
$postflight$;

commit;

