-- LOCAL DISPOSABLE POSTGRESQL ONLY. Run as postgres after 001–006.
-- Synthetic fixtures only. All changes are rolled back, including on error.
-- psql must use ON_ERROR_STOP=1. No connection information belongs in this file.
begin;
do $test$
<<fixture>>
declare
  owner_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  workspace_id uuid := gen_random_uuid();
  member_email text := 'member-' || gen_random_uuid()::text || '@example.test';
  invitation_token text;
  local_today date := (clock_timestamp() at time zone 'Asia/Kolkata')::date;
  past_day smallint := extract(isodow from ((clock_timestamp() at time zone 'Asia/Kolkata')::date - 1));
  past_session uuid := gen_random_uuid();
  exercise jsonb := '[{"id":"e1","name":"Squat","sets":3.0,"quantity":10,"unit":"reps","note":""}]'::jsonb;
  original_history jsonb;
  current_history jsonb;
  v uuid;
  old_v uuid;
  result jsonb;
begin
  if pg_catalog.has_column_privilege('authenticated','public.workspaces','workout_version','INSERT,UPDATE')
     or pg_catalog.has_column_privilege('authenticated','public.workspaces','workout_schedule_timezone','INSERT,UPDATE')
     or pg_catalog.has_function_privilege('anon','public.fittrack_workout_write(uuid,uuid,text,jsonb)','EXECUTE')
     or pg_catalog.has_function_privilege('authenticated','public.fittrack_workout_write_v1(uuid,uuid,text,jsonb)','EXECUTE')
     or pg_catalog.has_table_privilege('authenticated','public.workout_sessions','INSERT,UPDATE,DELETE')
     or not pg_catalog.has_function_privilege('authenticated','public.fittrack_workout_write(uuid,uuid,text,jsonb)','EXECUTE') then
    raise exception 'Unexpected effective API privileges';
  end if;
  insert into auth.users(id,email,email_confirmed_at) values
    (owner_id,'owner-' || owner_id::text || '@example.test',now()),
    (member_id,member_email,now()),
    (outsider_id,'outsider-' || outsider_id::text || '@example.test',now());

  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  insert into public.workspaces(id,name,owner_id) values (workspace_id,'Synthetic security test',owner_id);
  if not exists (select 1 from public.workspaces where id = workspace_id
      and workout_schedule_timezone = 'Asia/Kolkata') then
    raise exception 'New workspace default missing';
  end if;
  if not exists (select 1 from public.workspace_members where workspace_id = fixture.workspace_id
      and user_id = owner_id and role = 'owner') then
    raise exception 'Owner bootstrap failed';
  end if;
  begin
    update public.workspaces set workout_schedule_timezone = 'UTC' where id = workspace_id;
    raise exception 'Authenticated timezone update unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.workspaces set workout_version = gen_random_uuid() where id = workspace_id;
    raise exception 'Authenticated version update unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.workspaces(id,name,owner_id,workout_schedule_timezone)
      values (gen_random_uuid(),'Forbidden',owner_id,'UTC');
    raise exception 'Authenticated timezone insert unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.workout_plans set title = 'Forbidden' where false;
    raise exception 'Direct workout write unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;  begin
    insert into public.workspace_members(workspace_id,user_id,role,created_by)
      values (workspace_id,member_id,'member',owner_id);
    raise exception 'Direct membership insert unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  select x.invitation_token into invitation_token
    from public.create_workspace_invitation(workspace_id, member_email, 7) x;
  perform set_config('request.jwt.claim.sub', outsider_id::text, true);
  if exists (select 1 from public.workspaces w where w.id = workspace_id) then
    raise exception 'Outsider could read workspace';
  end if;
  begin
    perform public.accept_workspace_invitation(invitation_token);
    raise exception 'Wrong email accepted';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub', member_id::text, true);
  if public.accept_workspace_invitation(invitation_token) is distinct from workspace_id then
    raise exception 'Invitation acceptance failed';
  end if;

  -- Trusted fixture setup and operator checks.
  execute 'reset role';
  select workout_version into old_v from public.workspaces w where w.id = workspace_id;
  begin
    update public.workspaces set workout_schedule_timezone = 'Invalid/Timezone' where id = workspace_id;
    raise exception 'Invalid timezone accepted';
  exception when invalid_parameter_value then null;
  end;
  update public.workspaces set workout_schedule_timezone = 'UTC' where id = workspace_id;
  select workout_version into v from public.workspaces w where w.id = workspace_id;
  if v is not distinct from old_v then raise exception 'Timezone change did not advance version'; end if;
  update public.workspaces set workout_schedule_timezone = 'Asia/Kolkata' where id = workspace_id;
  select workout_version into old_v from public.workspaces w where w.id = workspace_id;
  insert into public.workout_plans(workspace_id,client_plan_key,day_of_week,title,scheduled,schedule_baseline,exercises)
    select workspace_id, 'day-' || n, n, 'Synthetic day ' || n, true, true, exercise
    from generate_series(1,7) n;
  select workout_version into v from public.workspaces w where w.id = workspace_id;
  if v is not distinct from old_v then raise exception 'Plan change did not advance version'; end if;
  insert into public.workout_sessions(id,workspace_id,session_date,plan_day_of_week,title_snapshot,
    scheduled_snapshot,plan_snapshot,is_completed,completed_at)
    values (past_session,workspace_id,local_today - 1,past_day,'Historical snapshot',true,
      jsonb_build_object('title','Historical snapshot','exercises',exercise),true,
      (local_today - 1)::timestamp at time zone 'Asia/Kolkata');
  insert into public.exercise_completions(workspace_id,workout_session_id,client_exercise_key,
    exercise_name,sets,quantity,unit,completed_at)
    values (workspace_id,past_session,'e1','Squat',3,10,'reps',null);
  select jsonb_build_object('session',to_jsonb(s),'completions',
    (select jsonb_agg(to_jsonb(c) order by c.id) from public.exercise_completions c where c.workout_session_id = s.id))
    into original_history from public.workout_sessions s where s.id = past_session;

  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', member_id::text, true);
  select workout_version into v from public.workspaces w where w.id = workspace_id;
  begin
    perform public.fittrack_workout_write(workspace_id,v,'reset',jsonb_build_object('date',local_today - 1));
    raise exception 'Historical reset unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.fittrack_workout_write(workspace_id,v,'session',
      jsonb_build_object('date',local_today - 1,'is_completed',false,'exercise_ids','[]'::jsonb));
    raise exception 'Historical edit unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  result := public.fittrack_workout_write(workspace_id,v,'session',
    jsonb_build_object('date',local_today,'is_completed',false,'exercise_ids',jsonb_build_array('e1')));
  if result->>'status' is distinct from 'saved' then raise exception 'Current session save failed: %',result; end if;
  old_v := v;
  v := (result->>'workout_version')::uuid;
  if v is null or v = old_v then raise exception 'Session write did not advance version'; end if;
  result := public.fittrack_workout_write(workspace_id,old_v,'reset',jsonb_build_object('date',local_today));
  if result->>'status' is distinct from 'conflict' then raise exception 'Stale reset was not rejected'; end if;
  result := public.fittrack_workout_write(workspace_id,v,'reset',jsonb_build_object('date',local_today));
  if result->>'status' is distinct from 'saved' then raise exception 'Current reset failed'; end if;
  result := public.fittrack_workout_write(workspace_id,v,'session',
    jsonb_build_object('date',local_today,'is_completed',false,'exercise_ids','[]'::jsonb));
  if result->>'status' is distinct from 'conflict' then raise exception 'Stale create after reset was not rejected'; end if;
  result := public.fittrack_workout_write(workspace_id,(result->>'workout_version')::uuid,'session',
    jsonb_build_object('date',local_today,'is_completed',true,'exercise_ids',jsonb_build_array('e1')));
  if result->>'status' is distinct from 'saved' then raise exception 'Current completion failed'; end if;
  v := (result->>'workout_version')::uuid;
  begin
    perform public.fittrack_workout_write(workspace_id,v,'reset',jsonb_build_object('date',local_today));
    raise exception 'Completed session reset unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.fittrack_workout_write(workspace_id,v,'session',
      jsonb_build_object('date',local_today,'is_completed',false,'exercise_ids','[]'::jsonb));
    raise exception 'Completed session edit unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  old_v := v;
  result := public.fittrack_workout_write(workspace_id,v,'schedule',
    jsonb_build_object('date',local_today + 1,'day_of_week',extract(isodow from local_today + 1),'scheduled',false));
  v := (result->>'workout_version')::uuid;
  if result->>'status' is distinct from 'saved' or v is null or v = old_v then
    raise exception 'Schedule version did not advance';
  end if;
  old_v := v;
  result := public.fittrack_workout_write(workspace_id,v,'reschedule',
    jsonb_build_object('date',local_today + 7,'target_date',local_today + 8));
  v := (result->>'workout_version')::uuid;
  if result->>'status' is distinct from 'saved' or v is null or v = old_v then
    raise exception 'Reschedule version did not advance';
  end if;
  old_v := v;
  result := public.fittrack_workout_write(workspace_id,v,'reschedule',
    jsonb_build_object('date',local_today + 7,'target_date',null));
  v := (result->>'workout_version')::uuid;
  if result->>'status' is distinct from 'saved' or v is null or v = old_v then
    raise exception 'Reschedule cancellation version did not advance';
  end if;
  perform set_config('request.jwt.claim.sub', outsider_id::text, true);
  begin
    perform public.fittrack_workout_write(workspace_id,v,'reset',jsonb_build_object('date',local_today));
    raise exception 'Outsider write unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  select jsonb_build_object('session',to_jsonb(s),'completions',
    (select jsonb_agg(to_jsonb(c) order by c.id) from public.exercise_completions c where c.workout_session_id = s.id))
    into current_history from public.workout_sessions s where s.id = past_session;
  if current_history is distinct from original_history then raise exception 'Historical data changed'; end if;
  raise notice 'Combined workout security assertions passed.';
end;
$test$;
rollback;