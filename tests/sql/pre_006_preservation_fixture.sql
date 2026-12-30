-- LOCAL DISPOSABLE POSTGRESQL ONLY. Run as postgres after 005 and before 006.
-- Persists synthetic fixtures solely inside the disposable container.
begin;
create schema test_audit;
revoke all on schema test_audit from public;
create table test_audit.fixture (workspace_id uuid primary key, before_state jsonb);
create function test_audit.snapshot(w uuid) returns jsonb
language sql stable set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'workspace', (select to_jsonb(t) from public.workspaces t where t.id = w),
    'members', (select jsonb_agg(to_jsonb(t) order by t.user_id) from public.workspace_members t where t.workspace_id = w),
    'invitations', (select jsonb_agg(to_jsonb(t) order by t.id) from public.workspace_invitations t where t.workspace_id = w),
    'plans', (select jsonb_agg(to_jsonb(t) order by t.id) from public.workout_plans t where t.workspace_id = w),
    'sessions', (select jsonb_agg(to_jsonb(t) order by t.id) from public.workout_sessions t where t.workspace_id = w),
    'completions', (select jsonb_agg(to_jsonb(t) order by t.id) from public.exercise_completions t where t.workspace_id = w),
    'schedule', (select jsonb_agg(to_jsonb(t) order by t.id) from public.workout_schedule_events t where t.workspace_id = w),
    'reschedules', (select jsonb_agg(to_jsonb(t) order by t.id) from public.workout_reschedules t where t.workspace_id = w),
    'receipts', (select jsonb_agg(to_jsonb(t) order by t.id) from public.local_data_imports t where t.workspace_id = w)
  )
$$;
revoke all on function test_audit.snapshot(uuid) from public;
do $fixture$
declare
  u uuid := gen_random_uuid();
  w uuid := gen_random_uuid();
  s uuid := gen_random_uuid();
begin
  insert into auth.users(id,email,email_confirmed_at) values (u,'fixture-' || u || '@example.test',now());
  insert into public.workspaces(id,name,owner_id,workout_schedule_timezone)
    values (w,'Preservation fixture',u,'UTC');
  insert into public.workout_plans(workspace_id,client_plan_key,day_of_week,title,scheduled,schedule_baseline)
    values (w,'fixture-day',3,'Old plan',true,true);
  insert into public.workout_sessions(id,workspace_id,session_date,plan_day_of_week,title_snapshot,
    scheduled_snapshot,plan_snapshot,is_completed,completed_at)
    values (s,w,'2020-01-01',3,'Old snapshot',true,'{"title":"Old snapshot","exercises":[]}',true,'2020-01-01 10:00:00+00');
  insert into public.exercise_completions(workspace_id,workout_session_id,client_exercise_key,exercise_name,completed_at)
    values (w,s,'old-exercise','Old exercise',null);
  insert into public.workspace_invitations(workspace_id,intended_email,token_hash,created_by,expires_at)
    values (w,'invited@example.test',repeat('a',64),u,now() + interval '7 days');
  insert into public.local_data_imports(workspace_id,source_storage_key,source_version,source_fingerprint,imported_by)
    values (w,'fittrack.workouts.v1',1,repeat('b',64),u);
  insert into test_audit.fixture values (w,test_audit.snapshot(w));
end;
$fixture$;
commit;