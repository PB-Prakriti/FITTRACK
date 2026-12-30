-- FITTRACK Stage 7B: owner-authorized, atomic import of a local workout snapshot.
-- Review before applying. This migration is additive and is not applied by the frontend.

begin;

-- LocalStorage stores checked exercise IDs and snapshots, but no per-exercise
-- completion time. Keep the column default for future writes while allowing
-- imported historical exercise completions to remain honestly undated.
alter table public.exercise_completions
  alter column completed_at drop not null;

create or replace function public.import_workout_backup(
  p_workspace_id uuid,
  p_payload jsonb,
  p_apply boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_user_id uuid := auth.uid();
  v_fingerprint text;
  v_existing_import uuid;
  v_plan public.workout_plans%rowtype;
  v_key_plan public.workout_plans%rowtype;
  v_event public.workout_schedule_events%rowtype;
  v_reschedule public.workout_reschedules%rowtype;
  v_session public.workout_sessions%rowtype;
  v_completion public.exercise_completions%rowtype;
  v_workspace public.workspaces%rowtype;
  v_session_id uuid;
  v_item jsonb;
  v_exercise jsonb;
  v_snapshot_exercise jsonb;
  v_numeric numeric;
  v_date date;
  v_timestamp timestamptz;
  v_found_by_day boolean;
  v_found_by_key boolean;
  v_match_count integer;
  v_conflicts jsonb := '[]'::jsonb;
  v_missing jsonb := jsonb_build_object(
    'workspace_tracking_started_on', '[]'::jsonb,
    'plans', '[]'::jsonb,
    'schedule_events', '[]'::jsonb,
    'reschedules', '[]'::jsonb,
    'sessions', '[]'::jsonb,
    'exercise_completions', '[]'::jsonb
  );
  v_skipped jsonb := jsonb_build_object(
    'workspace_tracking_started_on', '[]'::jsonb,
    'plans', '[]'::jsonb,
    'schedule_events', '[]'::jsonb,
    'reschedules', '[]'::jsonb,
    'sessions', '[]'::jsonb,
    'exercise_completions', '[]'::jsonb
  );
  v_counts jsonb;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'Authentication is required for workout import.';
  end if;
  if not public.is_workspace_owner(p_workspace_id) then
    raise exception using errcode = '42501', message = 'Only the workspace owner can import the initial workout data.';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) is distinct from 'object'
     or jsonb_typeof(p_payload->'format') is distinct from 'string'
     or p_payload->>'format' is distinct from 'fittrack-workout-import'
     or jsonb_typeof(p_payload->'payload_version') is distinct from 'number'
     or p_payload->>'payload_version' is distinct from '1'
     or jsonb_typeof(p_payload->'source_storage_key') is distinct from 'string'
     or p_payload->>'source_storage_key' is distinct from 'fittrack.workouts.v1' then
    raise exception using errcode = '22023', message = 'The workout import payload format is invalid.';
  end if;
  if jsonb_typeof(p_payload->'plans') is distinct from 'array'
     or jsonb_typeof(p_payload->'schedule_events') is distinct from 'array'
     or jsonb_typeof(p_payload->'reschedules') is distinct from 'array'
     or jsonb_typeof(p_payload->'sessions') is distinct from 'array' then
    raise exception using errcode = '22023', message = 'The workout import payload is missing a required list.';
  end if;
  if jsonb_array_length(p_payload->'plans') <> 7 then
    raise exception using errcode = '22023', message = 'Exactly seven weekday plans are required.';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_payload) as keys(key)
    where key not in ('format', 'payload_version', 'source_storage_key', 'source_version', 'tracking_started_on', 'plans', 'schedule_events', 'reschedules', 'sessions')
  ) or not (p_payload ? 'source_version') or not (p_payload ? 'tracking_started_on') then
    raise exception using errcode = '22023', message = 'The workout import payload contains unsupported or missing fields.';
  end if;
  if jsonb_typeof(p_payload->'source_version') is distinct from 'null'
     and jsonb_typeof(p_payload->'source_version') is distinct from 'number' then
    raise exception using errcode = '22023', message = 'The local workout data version must be a valid integer or null.';
  end if;
  if jsonb_typeof(p_payload->'source_version') = 'number' then
    v_numeric := (p_payload->>'source_version')::numeric;
    if v_numeric <> trunc(v_numeric) or v_numeric < -2147483648 or v_numeric > 2147483647 then
      raise exception using errcode = '22023', message = 'The local workout data version must be a valid integer or null.';
    end if;
  end if;
  if jsonb_typeof(p_payload->'tracking_started_on') is distinct from 'null' then
    if jsonb_typeof(p_payload->'tracking_started_on') is distinct from 'string'
       or (p_payload->>'tracking_started_on') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception using errcode = '22023', message = 'The tracking start date must be a local YYYY-MM-DD date or null.';
    end if;
    begin
      v_date := (p_payload->>'tracking_started_on')::date;
    exception when others then
      raise exception using errcode = '22023', message = 'The tracking start date is not a valid calendar date.';
    end;
  end if;

  -- Validate every field that will be cast, compared, or inserted before the
  -- fingerprint check, preview branch, conflict scan, or any write.
  for v_item in select value from jsonb_array_elements(p_payload->'plans') loop
    if jsonb_typeof(v_item) is distinct from 'object' then
      raise exception using errcode = '22023', message = 'A workout plan must be a JSON object.';
    end if;
    if exists (select 1 from jsonb_object_keys(v_item) as keys(key) where key not in ('client_plan_key', 'day_of_week', 'title', 'scheduled', 'schedule_baseline', 'rest_note', 'exercises'))
       or jsonb_typeof(v_item->'client_plan_key') is distinct from 'string'
       or length(btrim(v_item->>'client_plan_key')) = 0
       or length(v_item->>'client_plan_key') > 512
       or jsonb_typeof(v_item->'day_of_week') is distinct from 'number'
       or jsonb_typeof(v_item->'title') is distinct from 'string'
       or jsonb_typeof(v_item->'scheduled') is distinct from 'boolean'
       or jsonb_typeof(v_item->'schedule_baseline') is distinct from 'boolean'
       or jsonb_typeof(v_item->'rest_note') is distinct from 'string'
       or jsonb_typeof(v_item->'exercises') is distinct from 'array' then
      raise exception using errcode = '22023', message = 'A workout plan has missing or invalid fields.';
    end if;
    v_numeric := (v_item->>'day_of_week')::numeric;
    if v_numeric <> trunc(v_numeric) or v_numeric < 1 or v_numeric > 7 then
      raise exception using errcode = '22023', message = 'A workout plan weekday must be an integer from 1 through 7.';
    end if;
    for v_exercise in select value from jsonb_array_elements(v_item->'exercises') loop
      if jsonb_typeof(v_exercise) is distinct from 'object' then
        raise exception using errcode = '22023', message = 'A plan exercise must be a JSON object.';
      end if;
      if exists (select 1 from jsonb_object_keys(v_exercise) as keys(key) where key not in ('id', 'name', 'sets', 'quantity', 'unit', 'note'))
         or jsonb_typeof(v_exercise->'id') is distinct from 'string'
         or length(btrim(v_exercise->>'id')) = 0
         or length(v_exercise->>'id') > 512
         or jsonb_typeof(v_exercise->'name') is distinct from 'string'
         or length(btrim(v_exercise->>'name')) = 0
         or jsonb_typeof(v_exercise->'sets') is distinct from 'number'
         or jsonb_typeof(v_exercise->'quantity') is distinct from 'number'
         or jsonb_typeof(v_exercise->'unit') is distinct from 'string'
         or jsonb_typeof(v_exercise->'note') is distinct from 'string' then
        raise exception using errcode = '22023', message = 'A plan exercise has missing or invalid fields.';
      end if;
      if (v_exercise->>'sets')::numeric <> trunc((v_exercise->>'sets')::numeric)
         or (v_exercise->>'sets')::numeric < 1
         or (v_exercise->>'sets')::numeric > 2147483647
         or (v_exercise->>'quantity')::numeric < 0
         or (v_exercise->>'quantity')::numeric > 99999999.99
         or (v_exercise->>'quantity')::numeric <> round((v_exercise->>'quantity')::numeric, 2) then
        raise exception using errcode = '22023', message = 'A plan exercise has invalid sets or amount values.';
      end if;
    end loop;
    if exists (
      select 1 from jsonb_array_elements(v_item->'exercises') as exercise(value)
      group by value->>'id' having count(*) > 1
    ) then
      raise exception using errcode = '22023', message = 'A workout plan contains duplicate local exercise IDs.';
    end if;
  end loop;

  for v_item in select value from jsonb_array_elements(p_payload->'schedule_events') loop
    if jsonb_typeof(v_item) is distinct from 'object' then
      raise exception using errcode = '22023', message = 'A schedule event must be a JSON object.';
    end if;
    if exists (select 1 from jsonb_object_keys(v_item) as keys(key) where key not in ('day_of_week', 'effective_on', 'scheduled'))
       or jsonb_typeof(v_item->'day_of_week') is distinct from 'number'
       or jsonb_typeof(v_item->'effective_on') is distinct from 'string'
       or (v_item->>'effective_on') !~ '^\d{4}-\d{2}-\d{2}$'
       or jsonb_typeof(v_item->'scheduled') is distinct from 'boolean' then
      raise exception using errcode = '22023', message = 'A schedule event has missing or invalid fields.';
    end if;
    v_numeric := (v_item->>'day_of_week')::numeric;
    if v_numeric <> trunc(v_numeric) or v_numeric < 1 or v_numeric > 7 then
      raise exception using errcode = '22023', message = 'A schedule event weekday must be an integer from 1 through 7.';
    end if;
    begin
      v_date := (v_item->>'effective_on')::date;
    exception when others then
      raise exception using errcode = '22023', message = 'A schedule event date is not a valid calendar date.';
    end;
  end loop;

  for v_item in select value from jsonb_array_elements(p_payload->'reschedules') loop
    if jsonb_typeof(v_item) is distinct from 'object' then
      raise exception using errcode = '22023', message = 'A workout reschedule must be a JSON object.';
    end if;
    if exists (select 1 from jsonb_object_keys(v_item) as keys(key) where key not in ('source_date', 'target_date', 'plan_day_of_week', 'session_minutes', 'created_at'))
       or jsonb_typeof(v_item->'source_date') is distinct from 'string'
       or jsonb_typeof(v_item->'target_date') is distinct from 'string'
       or (v_item->>'source_date') !~ '^\d{4}-\d{2}-\d{2}$'
       or (v_item->>'target_date') !~ '^\d{4}-\d{2}-\d{2}$'
       or v_item->>'source_date' = v_item->>'target_date'
       or jsonb_typeof(v_item->'plan_day_of_week') is distinct from 'number'
       or not (v_item ? 'session_minutes')
       or (jsonb_typeof(v_item->'session_minutes') is distinct from 'null' and jsonb_typeof(v_item->'session_minutes') is distinct from 'number')
       or not (v_item ? 'created_at')
       or (jsonb_typeof(v_item->'created_at') is distinct from 'null' and jsonb_typeof(v_item->'created_at') is distinct from 'string') then
      raise exception using errcode = '22023', message = 'A workout reschedule has missing or invalid fields.';
    end if;
    v_numeric := (v_item->>'plan_day_of_week')::numeric;
    if v_numeric <> trunc(v_numeric) or v_numeric < 1 or v_numeric > 7 then
      raise exception using errcode = '22023', message = 'A reschedule weekday must be an integer from 1 through 7.';
    end if;
    if jsonb_typeof(v_item->'session_minutes') = 'number' then
      v_numeric := (v_item->>'session_minutes')::numeric;
      if v_numeric <> trunc(v_numeric) or v_numeric < 1 or v_numeric > 32767 then
        raise exception using errcode = '22023', message = 'A rescheduled workout duration must be a positive small integer.';
      end if;
    end if;
    begin
      v_date := (v_item->>'source_date')::date;
      v_date := (v_item->>'target_date')::date;
    exception when others then
      raise exception using errcode = '22023', message = 'A reschedule contains an invalid calendar date.';
    end;
    if jsonb_typeof(v_item->'created_at') = 'string' then
      if (v_item->>'created_at') !~ 'T.*(Z|[+-][0-9]{2}:[0-9]{2})$' then
        raise exception using errcode = '22023', message = 'A reschedule creation timestamp must include an explicit timezone.';
      end if;
      begin
        v_timestamp := (v_item->>'created_at')::timestamptz;
      exception when others then
        raise exception using errcode = '22023', message = 'A reschedule creation timestamp is invalid.';
      end;
    end if;
  end loop;

  for v_item in select value from jsonb_array_elements(p_payload->'sessions') loop
    if jsonb_typeof(v_item) is distinct from 'object' then
      raise exception using errcode = '22023', message = 'A workout session must be a JSON object.';
    end if;
    if exists (select 1 from jsonb_object_keys(v_item) as keys(key) where key not in ('session_date', 'plan_day_of_week', 'title_snapshot', 'scheduled_snapshot', 'is_completed', 'completed_at', 'plan_snapshot', 'completed_exercises'))
       or jsonb_typeof(v_item->'session_date') is distinct from 'string'
       or (v_item->>'session_date') !~ '^\d{4}-\d{2}-\d{2}$'
       or jsonb_typeof(v_item->'plan_day_of_week') is distinct from 'number'
       or jsonb_typeof(v_item->'title_snapshot') is distinct from 'string'
       or jsonb_typeof(v_item->'scheduled_snapshot') is distinct from 'boolean'
       or jsonb_typeof(v_item->'is_completed') is distinct from 'boolean'
       or not (v_item ? 'completed_at')
       or (jsonb_typeof(v_item->'completed_at') is distinct from 'null' and jsonb_typeof(v_item->'completed_at') is distinct from 'string')
       or jsonb_typeof(v_item->'plan_snapshot') is distinct from 'object'
       or jsonb_typeof(v_item->'completed_exercises') is distinct from 'array' then
      raise exception using errcode = '22023', message = 'A workout session has missing or invalid fields.';
    end if;
    v_numeric := (v_item->>'plan_day_of_week')::numeric;
    if v_numeric <> trunc(v_numeric) or v_numeric < 1 or v_numeric > 7 then
      raise exception using errcode = '22023', message = 'A workout session weekday must be an integer from 1 through 7.';
    end if;
    begin
      v_date := (v_item->>'session_date')::date;
    exception when others then
      raise exception using errcode = '22023', message = 'A workout session date is not a valid calendar date.';
    end;
    if jsonb_typeof(v_item->'completed_at') = 'string' then
      if (v_item->>'completed_at') !~ 'T.*(Z|[+-][0-9]{2}:[0-9]{2})$' then
        raise exception using errcode = '22023', message = 'A workout completion timestamp must include an explicit timezone.';
      end if;
      begin
        v_timestamp := (v_item->>'completed_at')::timestamptz;
      exception when others then
        raise exception using errcode = '22023', message = 'A workout session completion timestamp is invalid.';
      end;
    end if;
    if (v_item->>'is_completed') = 'true' and jsonb_typeof(v_item->'completed_at') is distinct from 'string' then
      raise exception using errcode = '22023', message = 'A completed workout session must include its completion timestamp.';
    end if;
    if (v_item->>'is_completed') = 'false' and jsonb_typeof(v_item->'completed_at') is distinct from 'null' then
      raise exception using errcode = '22023', message = 'An incomplete workout session must not include a completion timestamp.';
    end if;
    if jsonb_typeof(v_item->'plan_snapshot'->'title') is distinct from 'string'
       or v_item->>'title_snapshot' is distinct from v_item->'plan_snapshot'->>'title'
       or jsonb_typeof(v_item->'plan_snapshot'->'scheduled') is distinct from 'boolean'
       or jsonb_typeof(v_item->'plan_snapshot'->'restNote') is distinct from 'string'
       or jsonb_typeof(v_item->'plan_snapshot'->'exercises') is distinct from 'array' then
      raise exception using errcode = '22023', message = 'A workout session historical plan snapshot is invalid.';
    end if;
    if (v_item->>'scheduled_snapshot')::boolean is distinct from (v_item->'plan_snapshot'->>'scheduled')::boolean then
      raise exception using errcode = '22023', message = 'A workout session scheduled status must match its historical plan snapshot.';
    end if;
    for v_exercise in select value from jsonb_array_elements(v_item->'plan_snapshot'->'exercises') loop
      if jsonb_typeof(v_exercise) is distinct from 'object' then
        raise exception using errcode = '22023', message = 'A historical plan exercise must be a JSON object.';
      end if;
      if exists (select 1 from jsonb_object_keys(v_exercise) as keys(key) where key not in ('id', 'name', 'sets', 'quantity', 'unit', 'note'))
         or jsonb_typeof(v_exercise->'id') is distinct from 'string'
         or length(btrim(v_exercise->>'id')) = 0
         or jsonb_typeof(v_exercise->'name') is distinct from 'string'
         or jsonb_typeof(v_exercise->'sets') is distinct from 'number'
         or jsonb_typeof(v_exercise->'quantity') is distinct from 'number'
         or jsonb_typeof(v_exercise->'unit') is distinct from 'string'
         or jsonb_typeof(v_exercise->'note') is distinct from 'string' then
        raise exception using errcode = '22023', message = 'A historical plan snapshot contains an invalid exercise.';
      end if;
      if (v_exercise->>'sets')::numeric <> trunc((v_exercise->>'sets')::numeric)
         or (v_exercise->>'sets')::numeric < 1
         or (v_exercise->>'sets')::numeric > 2147483647
         or (v_exercise->>'quantity')::numeric < 0
         or (v_exercise->>'quantity')::numeric > 99999999.99
         or (v_exercise->>'quantity')::numeric <> round((v_exercise->>'quantity')::numeric, 2) then
        raise exception using errcode = '22023', message = 'A historical exercise snapshot has invalid sets or amount values.';
      end if;
    end loop;
    if exists (
      select 1 from jsonb_array_elements(v_item->'plan_snapshot'->'exercises') as exercise(value)
      group by value->>'id' having count(*) > 1
    ) then
      raise exception using errcode = '22023', message = 'A historical plan snapshot contains duplicate exercise IDs.';
    end if;
    if not exists (
      select 1 from jsonb_array_elements(p_payload->'plans') as plan(value)
      where (value->>'day_of_week')::numeric = (v_item->>'plan_day_of_week')::numeric
    ) then
      raise exception using errcode = '22023', message = 'A workout session references a weekday that is absent from the imported plans.';
    end if;
    for v_exercise in select value from jsonb_array_elements(v_item->'completed_exercises') loop
      if jsonb_typeof(v_exercise) is distinct from 'object' then
        raise exception using errcode = '22023', message = 'An exercise completion must be a JSON object.';
      end if;
      if exists (select 1 from jsonb_object_keys(v_exercise) as keys(key) where key not in ('client_exercise_key', 'exercise_name', 'sets', 'quantity', 'unit', 'note', 'performance'))
         or jsonb_typeof(v_exercise->'client_exercise_key') is distinct from 'string'
         or length(btrim(v_exercise->>'client_exercise_key')) = 0
         or length(v_exercise->>'client_exercise_key') > 512
         or jsonb_typeof(v_exercise->'exercise_name') is distinct from 'string'
         or length(btrim(v_exercise->>'exercise_name')) = 0
         or not (v_exercise ? 'sets')
         or (jsonb_typeof(v_exercise->'sets') is distinct from 'null' and jsonb_typeof(v_exercise->'sets') is distinct from 'number')
         or not (v_exercise ? 'quantity')
         or (jsonb_typeof(v_exercise->'quantity') is distinct from 'null' and jsonb_typeof(v_exercise->'quantity') is distinct from 'number')
         or jsonb_typeof(v_exercise->'unit') is distinct from 'string'
         or jsonb_typeof(v_exercise->'note') is distinct from 'string'
         or jsonb_typeof(v_exercise->'performance') is distinct from 'object' then
        raise exception using errcode = '22023', message = 'An exercise completion has missing or invalid fields.';
      end if;
      if jsonb_typeof(v_exercise->'sets') = 'number' then
        v_numeric := (v_exercise->>'sets')::numeric;
        if v_numeric <> trunc(v_numeric) or v_numeric < 0 or v_numeric > 2147483647 then
          raise exception using errcode = '22023', message = 'Exercise completion sets must be a non-negative integer or null.';
        end if;
      end if;
      if jsonb_typeof(v_exercise->'quantity') = 'number' then
        v_numeric := (v_exercise->>'quantity')::numeric;
        if v_numeric < 0 or v_numeric > 99999999.99 or v_numeric <> round(v_numeric, 2) then
          raise exception using errcode = '22023', message = 'Exercise completion amount must be non-negative and have at most two decimal places.';
        end if;
      end if;
      if not exists (
        select 1 from jsonb_array_elements(v_item->'plan_snapshot'->'exercises') as snapshot(value)
        where value->>'id' = v_exercise->>'client_exercise_key'
      ) then
        raise exception using errcode = '22023', message = 'An exercise completion does not match an exercise in its saved plan snapshot.';
      end if;
    end loop;
  end loop;
  if exists (
    select 1 from jsonb_array_elements(p_payload->'plans') as item(value)
    group by value->>'day_of_week' having count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_payload->'plans') as item(value)
    group by value->>'client_plan_key' having count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_payload->'schedule_events') as item(value)
    group by value->>'day_of_week', value->>'effective_on' having count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_payload->'reschedules') as item(value)
    group by value->>'source_date' having count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_payload->'reschedules') as item(value)
    group by value->>'target_date' having count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_payload->'sessions') as item(value)
    group by value->>'session_date' having count(*) > 1
  ) or exists (
    select 1
    from jsonb_array_elements(p_payload->'sessions') as session(value)
    cross join lateral jsonb_array_elements(session.value->'completed_exercises') as exercise(value)
    group by session.value->>'session_date', exercise.value->>'client_exercise_key'
    having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'The workout import contains duplicate plan, date, reschedule, or exercise keys.';
  end if;

  -- Serialize import attempts for one workspace. This prevents two import RPCs
  -- from racing each other; table uniqueness remains the final integrity guard.
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text, 0));
  v_fingerprint := encode(sha256(convert_to(p_payload::text, 'UTF8')), 'hex');

  select id into v_existing_import
  from public.local_data_imports
  where workspace_id = p_workspace_id
    and source_storage_key = 'fittrack.workouts.v1'
    and source_fingerprint = v_fingerprint;
  if found then
    return jsonb_build_object(
      'status', 'already_imported',
      'fingerprint', v_fingerprint,
      'can_import', false,
      'imported', jsonb_build_object('workspace_tracking_started_on', '[]'::jsonb, 'plans', '[]'::jsonb, 'schedule_events', '[]'::jsonb, 'reschedules', '[]'::jsonb, 'sessions', '[]'::jsonb, 'exercise_completions', '[]'::jsonb),
      'skipped', jsonb_build_object('workspace_tracking_started_on', '[]'::jsonb, 'plans', '[]'::jsonb, 'schedule_events', '[]'::jsonb, 'reschedules', '[]'::jsonb, 'sessions', '[]'::jsonb, 'exercise_completions', '[]'::jsonb),
      'conflicts', '[]'::jsonb
    );
  end if;

  select * into v_workspace from public.workspaces where id = p_workspace_id for update;
  if jsonb_typeof(p_payload->'tracking_started_on') = 'string' then
    if v_workspace.tracking_started_on is null then
      v_missing := jsonb_set(v_missing, '{workspace_tracking_started_on}', jsonb_build_array(p_payload->>'tracking_started_on'));
    elsif v_workspace.tracking_started_on = (p_payload->>'tracking_started_on')::date then
      v_skipped := jsonb_set(v_skipped, '{workspace_tracking_started_on}', jsonb_build_array(p_payload->>'tracking_started_on'));
    else
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('type', 'tracking_start_date', 'key', p_payload->>'tracking_started_on', 'reason', 'The workspace already has a different tracking start date.'));
    end if;
  end if;

  -- Plans: a weekday or client key already occupied by different content is a
  -- conflict. Existing identical plans are skipped, never updated.
  for v_item in select value from jsonb_array_elements(p_payload->'plans') loop
    if jsonb_typeof(v_item) is distinct from 'object'
       or nullif(v_item->>'client_plan_key', '') is null
       or nullif(v_item->>'day_of_week', '') is null
       or jsonb_typeof(v_item->'exercises') is distinct from 'array' then
      raise exception using errcode = '22023', message = 'A workout plan is missing a required value.';
    end if;
    select * into v_plan from public.workout_plans
    where workspace_id = p_workspace_id and day_of_week = (v_item->>'day_of_week')::smallint;
    v_found_by_day := found;
    select * into v_key_plan from public.workout_plans
    where workspace_id = p_workspace_id and client_plan_key = v_item->>'client_plan_key';
    v_found_by_key := found;
    if v_found_by_day and not v_found_by_key then
      v_key_plan := v_plan;
    end if;
    if not v_found_by_day and not v_found_by_key then
      v_missing := jsonb_set(v_missing, '{plans}', (v_missing->'plans') || jsonb_build_array(v_item->>'client_plan_key'));
    elsif v_found_by_day and v_found_by_key and v_plan.id <> v_key_plan.id then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('type', 'plan', 'key', v_item->>'client_plan_key', 'reason', 'The weekday and local plan key belong to different existing plans.'));
    elsif v_key_plan.client_plan_key = v_item->>'client_plan_key'
      and v_key_plan.day_of_week = (v_item->>'day_of_week')::smallint
      and v_key_plan.title = v_item->>'title'
      and v_key_plan.scheduled = (v_item->>'scheduled')::boolean
      and v_key_plan.schedule_baseline = (v_item->>'schedule_baseline')::boolean
      and v_key_plan.rest_note = coalesce(v_item->>'rest_note', '')
      and v_key_plan.exercises = v_item->'exercises' then
      v_skipped := jsonb_set(v_skipped, '{plans}', (v_skipped->'plans') || jsonb_build_array(v_item->>'client_plan_key'));
    else
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('type', 'plan', 'key', v_item->>'client_plan_key', 'reason', 'A plan for this weekday or local plan key already exists with different content.'));
    end if;
  end loop;

  for v_item in select value from jsonb_array_elements(p_payload->'schedule_events') loop
    select * into v_event from public.workout_schedule_events
    where workspace_id = p_workspace_id
      and day_of_week = (v_item->>'day_of_week')::smallint
      and effective_on = (v_item->>'effective_on')::date;
    if not found then
      v_missing := jsonb_set(v_missing, '{schedule_events}', (v_missing->'schedule_events') || jsonb_build_array(jsonb_build_object('day_of_week', v_item->>'day_of_week', 'effective_on', v_item->>'effective_on')));
    elsif v_event.scheduled = (v_item->>'scheduled')::boolean then
      v_skipped := jsonb_set(v_skipped, '{schedule_events}', (v_skipped->'schedule_events') || jsonb_build_array(jsonb_build_object('day_of_week', v_item->>'day_of_week', 'effective_on', v_item->>'effective_on')));
    else
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('type', 'schedule_event', 'key', (v_item->>'day_of_week') || ':' || (v_item->>'effective_on'), 'reason', 'A schedule event already exists for this weekday and date with a different scheduled value.'));
    end if;
  end loop;

  for v_item in select value from jsonb_array_elements(p_payload->'reschedules') loop
    select count(*) into v_match_count from public.workout_reschedules
    where workspace_id = p_workspace_id
      and (source_date = (v_item->>'source_date')::date or target_date = (v_item->>'target_date')::date);
    if v_match_count = 0 then
      v_missing := jsonb_set(v_missing, '{reschedules}', (v_missing->'reschedules') || jsonb_build_array(v_item->>'source_date'));
    elsif v_match_count = 1 then
      select * into v_reschedule from public.workout_reschedules
      where workspace_id = p_workspace_id
        and (source_date = (v_item->>'source_date')::date or target_date = (v_item->>'target_date')::date);
      if v_reschedule.source_date = (v_item->>'source_date')::date
      and v_reschedule.target_date = (v_item->>'target_date')::date
      and v_reschedule.plan_day_of_week = (v_item->>'plan_day_of_week')::smallint
      and v_reschedule.session_minutes is not distinct from nullif(v_item->>'session_minutes', '')::smallint then
        v_skipped := jsonb_set(v_skipped, '{reschedules}', (v_skipped->'reschedules') || jsonb_build_array(v_item->>'source_date'));
      else
        v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('type', 'reschedule', 'key', v_item->>'source_date', 'reason', 'An existing reschedule uses this source date or target date differently.'));
      end if;
    else
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('type', 'reschedule', 'key', v_item->>'source_date', 'reason', 'The source and target dates are already used by different reschedules.'));
    end if;
  end loop;

  for v_item in select value from jsonb_array_elements(p_payload->'sessions') loop
    if (v_item->>'is_completed') is distinct from 'true'
       and (v_item->>'is_completed') is distinct from 'false' then
      raise exception using errcode = '22023', message = 'A workout session must have a valid completion status.';
    end if;
    if (v_item->>'is_completed') = 'true' and nullif(v_item->>'completed_at', '') is null then
      raise exception using errcode = '22023', message = 'A completed workout session must include its completion timestamp.';
    end if;
    if (v_item->>'is_completed') = 'false' and nullif(v_item->>'completed_at', '') is not null then
      raise exception using errcode = '22023', message = 'An incomplete workout session must not include a completion timestamp.';
    end if;
    select * into v_session from public.workout_sessions
    where workspace_id = p_workspace_id and session_date = (v_item->>'session_date')::date;
    if not found then
      v_missing := jsonb_set(v_missing, '{sessions}', (v_missing->'sessions') || jsonb_build_array(v_item->>'session_date'));
    elsif v_session.plan_day_of_week = (v_item->>'plan_day_of_week')::smallint
      and v_session.title_snapshot = v_item->>'title_snapshot'
      and v_session.scheduled_snapshot = (v_item->>'scheduled_snapshot')::boolean
      and v_session.is_completed = (v_item->>'is_completed')::boolean
      and v_session.completed_at is not distinct from nullif(v_item->>'completed_at', '')::timestamptz
      and v_session.plan_snapshot = v_item->'plan_snapshot' then
      v_skipped := jsonb_set(v_skipped, '{sessions}', (v_skipped->'sessions') || jsonb_build_array(v_item->>'session_date'));
    else
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('type', 'session', 'key', v_item->>'session_date', 'reason', 'A workout session already exists on this date with different content.'));
    end if;

    select id into v_session_id from public.workout_sessions
    where workspace_id = p_workspace_id and session_date = (v_item->>'session_date')::date;
    if jsonb_typeof(v_item->'completed_exercises') is distinct from 'array' then
      raise exception using errcode = '22023', message = 'A workout session has an invalid exercise completion list.';
    end if;
    for v_exercise in select value from jsonb_array_elements(v_item->'completed_exercises') loop
      if v_session_id is null then
        v_missing := jsonb_set(v_missing, '{exercise_completions}', (v_missing->'exercise_completions') || jsonb_build_array(jsonb_build_object('session_date', v_item->>'session_date', 'client_exercise_key', v_exercise->>'client_exercise_key')));
      else
        select * into v_completion from public.exercise_completions
        where workspace_id = p_workspace_id and workout_session_id = v_session_id and client_exercise_key = v_exercise->>'client_exercise_key';
        if not found then
          v_missing := jsonb_set(v_missing, '{exercise_completions}', (v_missing->'exercise_completions') || jsonb_build_array(jsonb_build_object('session_date', v_item->>'session_date', 'client_exercise_key', v_exercise->>'client_exercise_key')));
        elsif v_completion.exercise_name = v_exercise->>'exercise_name'
          and v_completion.sets is not distinct from nullif(v_exercise->>'sets', '')::integer
          and v_completion.quantity is not distinct from nullif(v_exercise->>'quantity', '')::numeric
          and v_completion.unit = coalesce(v_exercise->>'unit', 'reps')
          and v_completion.note = coalesce(v_exercise->>'note', '')
          and v_completion.performance = coalesce(v_exercise->'performance', '{}'::jsonb) then
          v_skipped := jsonb_set(v_skipped, '{exercise_completions}', (v_skipped->'exercise_completions') || jsonb_build_array(jsonb_build_object('session_date', v_item->>'session_date', 'client_exercise_key', v_exercise->>'client_exercise_key')));
        else
          v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object('type', 'exercise_completion', 'key', (v_item->>'session_date') || ':' || (v_exercise->>'client_exercise_key'), 'reason', 'This exercise completion already exists with different saved performance details.'));
        end if;
      end if;
    end loop;
  end loop;

  if jsonb_array_length(v_conflicts) > 0 then
    return jsonb_build_object(
      'status', 'conflicts', 'fingerprint', v_fingerprint, 'can_import', false,
      'imported', jsonb_build_object('workspace_tracking_started_on', '[]'::jsonb, 'plans', '[]'::jsonb, 'schedule_events', '[]'::jsonb, 'reschedules', '[]'::jsonb, 'sessions', '[]'::jsonb, 'exercise_completions', '[]'::jsonb),
      'skipped', v_skipped, 'conflicts', v_conflicts
    );
  end if;

  if coalesce(p_apply, false) = false then
    return jsonb_build_object(
      'status', 'preview', 'fingerprint', v_fingerprint, 'can_import', true,
      'would_import', v_missing, 'skipped', v_skipped, 'conflicts', '[]'::jsonb
    );
  end if;

  if jsonb_typeof(p_payload->'tracking_started_on') = 'string' then
    update public.workspaces
    set tracking_started_on = (p_payload->>'tracking_started_on')::date,
        updated_at = now()
    where id = p_workspace_id and tracking_started_on is null;
  end if;

  for v_item in select value from jsonb_array_elements(p_payload->'plans') loop
    if not exists (select 1 from public.workout_plans where workspace_id = p_workspace_id and (day_of_week = (v_item->>'day_of_week')::smallint or client_plan_key = v_item->>'client_plan_key')) then
      insert into public.workout_plans(workspace_id, client_plan_key, day_of_week, title, scheduled, schedule_baseline, rest_note, exercises)
      values (p_workspace_id, v_item->>'client_plan_key', (v_item->>'day_of_week')::smallint, v_item->>'title', (v_item->>'scheduled')::boolean, (v_item->>'schedule_baseline')::boolean, coalesce(v_item->>'rest_note', ''), v_item->'exercises');
    end if;
  end loop;
  for v_item in select value from jsonb_array_elements(p_payload->'schedule_events') loop
    if not exists (select 1 from public.workout_schedule_events where workspace_id = p_workspace_id and day_of_week = (v_item->>'day_of_week')::smallint and effective_on = (v_item->>'effective_on')::date) then
      insert into public.workout_schedule_events(workspace_id, day_of_week, effective_on, scheduled)
      values (p_workspace_id, (v_item->>'day_of_week')::smallint, (v_item->>'effective_on')::date, (v_item->>'scheduled')::boolean);
    end if;
  end loop;
  for v_item in select value from jsonb_array_elements(p_payload->'reschedules') loop
    if not exists (select 1 from public.workout_reschedules where workspace_id = p_workspace_id and (source_date = (v_item->>'source_date')::date or target_date = (v_item->>'target_date')::date)) then
      insert into public.workout_reschedules(workspace_id, source_date, target_date, plan_day_of_week, session_minutes, created_at)
      values (p_workspace_id, (v_item->>'source_date')::date, (v_item->>'target_date')::date, (v_item->>'plan_day_of_week')::smallint, nullif(v_item->>'session_minutes', '')::smallint, coalesce(nullif(v_item->>'created_at', '')::timestamptz, now()));
    end if;
  end loop;
  for v_item in select value from jsonb_array_elements(p_payload->'sessions') loop
    if not exists (select 1 from public.workout_sessions where workspace_id = p_workspace_id and session_date = (v_item->>'session_date')::date) then
      insert into public.workout_sessions(workspace_id, workout_plan_id, session_date, plan_day_of_week, title_snapshot, scheduled_snapshot, is_completed, completed_at, plan_snapshot)
      select p_workspace_id, wp.id, (v_item->>'session_date')::date, (v_item->>'plan_day_of_week')::smallint, v_item->>'title_snapshot', (v_item->>'scheduled_snapshot')::boolean, (v_item->>'is_completed')::boolean, nullif(v_item->>'completed_at', '')::timestamptz, v_item->'plan_snapshot'
      from public.workout_plans wp
      where wp.workspace_id = p_workspace_id and wp.day_of_week = (v_item->>'plan_day_of_week')::smallint;
      if not found then
        raise exception using errcode = '23503', message = 'A session weekday plan is missing; no workout data was imported.';
      end if;
    end if;
  end loop;
  for v_item in select value from jsonb_array_elements(p_payload->'sessions') loop
    select id into v_session_id from public.workout_sessions where workspace_id = p_workspace_id and session_date = (v_item->>'session_date')::date;
    for v_exercise in select value from jsonb_array_elements(v_item->'completed_exercises') loop
      if not exists (select 1 from public.exercise_completions where workspace_id = p_workspace_id and workout_session_id = v_session_id and client_exercise_key = v_exercise->>'client_exercise_key') then
        insert into public.exercise_completions(workspace_id, workout_session_id, client_exercise_key, exercise_name, sets, quantity, unit, note, performance, completed_at)
        values (p_workspace_id, v_session_id, v_exercise->>'client_exercise_key', v_exercise->>'exercise_name', nullif(v_exercise->>'sets', '')::integer, nullif(v_exercise->>'quantity', '')::numeric, coalesce(v_exercise->>'unit', 'reps'), coalesce(v_exercise->>'note', ''), coalesce(v_exercise->'performance', '{}'::jsonb), null);
      end if;
    end loop;
  end loop;

  select jsonb_build_object(
    'workspace_tracking_started_on', jsonb_array_length(v_missing->'workspace_tracking_started_on'),
    'plans', jsonb_array_length(v_missing->'plans'),
    'schedule_events', jsonb_array_length(v_missing->'schedule_events'),
    'reschedules', jsonb_array_length(v_missing->'reschedules'),
    'sessions', jsonb_array_length(v_missing->'sessions'),
    'exercise_completions', jsonb_array_length(v_missing->'exercise_completions')
  ) into v_counts;
  insert into public.local_data_imports(workspace_id, source_storage_key, source_version, source_fingerprint, imported_by, row_counts)
  values (p_workspace_id, 'fittrack.workouts.v1', nullif(p_payload->>'source_version', '')::integer, v_fingerprint, v_user_id, v_counts);

  return jsonb_build_object(
    'status', 'imported', 'fingerprint', v_fingerprint, 'can_import', false,
    'imported', v_missing, 'skipped', v_skipped, 'conflicts', '[]'::jsonb
  );
end;
$function$;

revoke all on function public.import_workout_backup(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.import_workout_backup(uuid, jsonb, boolean) to authenticated;

commit;
