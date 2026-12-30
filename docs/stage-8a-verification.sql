-- READ ONLY draft. No queries have been executed.
-- Use only in an independently verified FITTRACK-TEST project after approval.
-- 0. Run under the intended trusted migration role before application.
-- Compare the importer and helper bodies with 001/002. Save the importer
-- source digest; it must match the renamed legacy function after 003.
select current_user as migration_role, session_user,
       has_schema_privilege('anon', 'public', 'CREATE') as anon_public_create,
       has_schema_privilege('authenticated', 'public', 'CREATE') as authenticated_public_create;
select p.oid::regprocedure as function_name, pg_get_userbyid(p.proowner) as owner,
       r.rolsuper, r.rolbypassrls, p.prosecdef, p.proconfig,
       md5(p.prosrc) as source_digest, p.prosrc as source_body
from pg_proc p join pg_roles r on r.oid = p.proowner
where p.oid in (
  coalesce(to_regprocedure('public.fittrack_import_workout_backup_legacy(uuid,jsonb,boolean)'),
           to_regprocedure('public.import_workout_backup(uuid,jsonb,boolean)')),
  to_regprocedure('public.is_workspace_member(uuid)'),
  to_regprocedure('public.is_workspace_owner(uuid)')
)
order by p.oid::regprocedure::text;

-- Section 1 works before and after 003. Replace NULL only with an authorized
-- workspace UUID. Save results privately using the same session timezone.
-- An empty result is not a successful baseline.
with target as (select null::uuid as workspace_id),
rows_to_check as (
  select 'plans' as kind, p.id::text as key, to_jsonb(p) as data
    from public.workout_plans p join target t on t.workspace_id = p.workspace_id
  union all select 'sessions', s.id::text, to_jsonb(s)
    from public.workout_sessions s join target t on t.workspace_id = s.workspace_id
  union all select 'completions', c.id::text, to_jsonb(c)
    from public.exercise_completions c join target t on t.workspace_id = c.workspace_id
  union all select 'schedule_events', e.id::text, to_jsonb(e)
    from public.workout_schedule_events e join target t on t.workspace_id = e.workspace_id
  union all select 'reschedules', r.id::text, to_jsonb(r)
    from public.workout_reschedules r join target t on t.workspace_id = r.workspace_id
  union all select 'receipts', i.id::text, to_jsonb(i)
    from public.local_data_imports i join target t on t.workspace_id = i.workspace_id
  union all select 'tracking_start', w.id::text, to_jsonb(w.tracking_started_on)
    from public.workspaces w join target t on t.workspace_id = w.id
)
select kind, count(*) as row_count,
       md5(string_agg(key || ':' || coalesce(data::text, 'null'), E'\n' order by key)) as content_digest
from rows_to_check group by kind order by kind;

-- Sections 2 onward require the replacement 003 to have committed.
-- 2. Two workspace columns, UUID version default and nullable timezone.
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'workspaces'
  and column_name in ('workout_version', 'workout_schedule_timezone')
order by column_name;

-- 3. Six version triggers. All enabled (O).
select t.tgrelid::regclass as table_name, t.tgname, t.tgenabled,
       pg_get_triggerdef(t.oid) as definition
from pg_trigger t join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and not t.tgisinternal
  and t.tgname in ('fittrack_version_plans','fittrack_version_sessions',
    'fittrack_version_completions','fittrack_version_schedule','fittrack_version_reschedules',
    'fittrack_version_calendar')
order by t.tgrelid::regclass::text, t.tgname;

-- 4. Exact signatures and effective privileges. Every matches_expectation
-- must be true. Existing membership helpers and invitation RPCs are callable
-- by authenticated. New private helpers and the legacy importer are not.
with expected(signature, definer, authenticated_execute, same_owner) as (values
  ('public.is_workspace_member(uuid)', true, true, true),
  ('public.is_workspace_owner(uuid)', true, true, true),
  ('public.create_workspace_invitation(uuid,text,integer)', true, true, false),
  ('public.accept_workspace_invitation(text)', true, true, false),
  ('public.revoke_workspace_invitation(uuid)', true, true, false),
  ('public.fittrack_import_workout_backup_legacy(uuid,jsonb,boolean)', true, false, true),
  ('public.import_workout_backup(uuid,jsonb,boolean)', true, true, true),
  ('public.fittrack_workout_write(uuid,uuid,text,jsonb)', true, true, true),
  ('public.fittrack_touch_workout_version()', true, false, true),
  ('public.fittrack_touch_calendar_version()', false, false, true),
  ('public.fittrack_scheduled_on(uuid,smallint,date)', false, false, true),
  ('public.fittrack_validate_exercises(jsonb)', false, false, true)
)
select e.signature, r.rolname as owner, r.rolsuper, r.rolbypassrls, r.rolcanlogin,
       p.prosecdef, p.proconfig, p.proacl,
       case when p.oid is not null then has_function_privilege('anon', p.oid, 'EXECUTE') end as anon_execute,
       case when p.oid is not null then has_function_privilege('authenticated', p.oid, 'EXECUTE') end as authenticated_execute,
       coalesce(p.prosecdef = e.definer
         and p.proconfig @> array['search_path=pg_catalog']
         and not has_function_privilege('anon', p.oid, 'EXECUTE')
         and has_function_privilege('authenticated', p.oid, 'EXECUTE') = e.authenticated_execute
         and (not e.same_owner or p.proowner = (
           select proowner from pg_proc where oid = to_regprocedure('public.fittrack_workout_write(uuid,uuid,text,jsonb)')
         )), false) as matches_expectation
from expected e left join pg_proc p on p.oid = to_regprocedure(e.signature)
left join pg_roles r on r.oid = p.proowner
order by e.signature;

-- The wrapper owner must be able to execute the private SECURITY DEFINER
-- legacy importer. Its owner must match the trusted migration role.
select w.proowner::regrole as wrapper_owner, l.proowner::regrole as legacy_owner,
       l.prosecdef as legacy_definer, l.proconfig as legacy_settings,
       has_function_privilege(w.proowner, l.oid, 'EXECUTE') as wrapper_can_execute_legacy
from pg_proc w cross join pg_proc l
where w.oid = to_regprocedure('public.import_workout_backup(uuid,jsonb,boolean)')
  and l.oid = to_regprocedure('public.fittrack_import_workout_backup_legacy(uuid,jsonb,boolean)');

-- 5. Owners, RLS and effective API table privileges.
-- Workout tables and ledger: authenticated SELECT true, all writes false.
select c.oid::regclass as table_name, pg_get_userbyid(c.relowner) as owner,
       c.relrowsecurity, c.relforcerowsecurity,
       has_table_privilege('authenticated', c.oid, 'SELECT') as can_select,
       has_table_privilege('authenticated', c.oid, 'INSERT') as can_insert,
       has_table_privilege('authenticated', c.oid, 'UPDATE') as can_update,
       has_table_privilege('authenticated', c.oid, 'DELETE') as can_delete,
       has_table_privilege('authenticated', c.oid, 'TRUNCATE') as can_truncate,
       has_any_column_privilege('authenticated', c.oid, 'INSERT') as any_insert,
       has_any_column_privilege('authenticated', c.oid, 'UPDATE') as any_update,
       has_any_column_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE') as anon_column_access,
       has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as anon_access
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in
  ('workspaces','workspace_members','workout_plans','workout_sessions','exercise_completions',
   'workout_schedule_events','workout_reschedules','local_data_imports')
order by c.relname;

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies where schemaname = 'public' and tablename in
  ('workspaces','workspace_members','workout_plans','workout_sessions','exercise_completions',
   'workout_schedule_events','workout_reschedules','local_data_imports')
order by tablename, policyname;

-- 6. Neither protected workspace column may be directly writable by API roles.
select role_name, column_name,
       has_column_privilege(role_name, 'public.workspaces', column_name, 'INSERT') as can_insert,
       has_column_privilege(role_name, 'public.workspaces', column_name, 'UPDATE') as can_update
from (values ('anon'), ('authenticated')) roles(role_name)
cross join (values ('workout_version'), ('workout_schedule_timezone')) cols(column_name)
order by role_name, column_name;

-- 7. Compare section 1 counts and digests with the saved baseline. No new
-- workout rows or content changes are expected from 003 itself.
-- Review possible legacy anomalies without changing anything. Replace NULL.
with target as (select null::uuid as workspace_id)
select s.session_date, s.plan_day_of_week, s.scheduled_snapshot, s.is_completed
from public.workout_sessions s join target t on t.workspace_id = s.workspace_id
where s.is_completed and not s.scheduled_snapshot
order by s.session_date;

with target as (select null::uuid as workspace_id)
select r.source_date, r.target_date, r.plan_day_of_week
from public.workout_reschedules r join target t on t.workspace_id = r.workspace_id
where r.target_date <= r.source_date or extract(isodow from r.source_date) <> r.plan_day_of_week
order by r.source_date;

