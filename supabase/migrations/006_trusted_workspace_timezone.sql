-- Review only. Run after migrations 001–005 as the trusted workspaces table
-- owner (or a role with its effective owner privileges). The migration role
-- must also be able to create functions in public and manage the listed grants.
-- No existing workspace values are changed.
--
-- New workspaces default to Asia/Kolkata. The guard accepts UTC or a
-- slash-separated, case-sensitive name present in PostgreSQL's timezone list,
-- excluding posix/ and right/ names. Some PostgreSQL aliases are intentionally
-- excluded. Existing values are not backfilled or validated on unrelated edits.
--
-- A trusted timezone operator is the table owner, a superuser, or a role
-- currently inheriting the owner's privileges. SET ROLE may make an authorized
-- owner role effective. API roles must not have a membership path to the
-- owner. service_role remains a trusted backend role with its existing grants;
-- it is not automatically a timezone operator unless it has owner privileges.
-- Review its effective privileges and any security-definer callers separately.
begin;
set local search_path = pg_catalog;

do $preflight$
declare
  owner_id pg_catalog.oid;
  role_id pg_catalog.oid;
  authenticated_id pg_catalog.oid;
  anon_id pg_catalog.oid;
  service_id pg_catalog.oid;
begin
  select c.relowner into owner_id
    from pg_catalog.pg_class c
    where c.oid = 'public.workspaces'::pg_catalog.regclass;
  select r.oid into role_id from pg_catalog.pg_roles r where r.rolname = current_user;
  select r.oid into authenticated_id from pg_catalog.pg_roles r where r.rolname = 'authenticated';
  select r.oid into anon_id from pg_catalog.pg_roles r where r.rolname = 'anon';
  select r.oid into service_id from pg_catalog.pg_roles r where r.rolname = 'service_role';

  if owner_id is null or role_id is null or authenticated_id is null
     or anon_id is null or service_id is null then
    raise exception 'Required workspace owner or Supabase roles are missing.';
  end if;
  if current_user in ('anon','authenticated','service_role')
     or not pg_catalog.pg_has_role(role_id, owner_id, 'USAGE') then
    raise exception 'Use the trusted workspaces table owner.';
  end if;
  if pg_catalog.pg_has_role(authenticated_id, owner_id, 'MEMBER')
     or pg_catalog.pg_has_role(anon_id, owner_id, 'MEMBER') then
    raise exception 'API roles must not be members of the workspace table owner role.';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = 'public.workspaces'::pg_catalog.regclass
      and a.attname = 'workout_schedule_timezone'
      and a.atttypid = 'pg_catalog.text'::pg_catalog.regtype and not a.attisdropped
  ) or not exists (select 1 from pg_catalog.pg_timezone_names where name = 'Asia/Kolkata') then
    raise exception 'The timezone column or Asia/Kolkata is unavailable.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = 'public.workspaces'::pg_catalog.regclass
      and a.attname = 'workout_version'
      and a.atttypid = 'pg_catalog.uuid'::pg_catalog.regtype
      and a.attnotnull and not a.attisdropped
  ) then
    raise exception 'Expected migration 003 workout_version uuid not null.';
  end if;
  -- Require the enabled, unconditional, row-level BEFORE UPDATE calendar
  -- trigger from 003, covering both calendar columns.
  if not exists (
    select 1 from pg_catalog.pg_trigger t
    where t.tgrelid = 'public.workspaces'::pg_catalog.regclass
      and t.tgname = 'fittrack_version_calendar'
      and t.tgfoid = pg_catalog.to_regprocedure('public.fittrack_touch_calendar_version()')
      and t.tgenabled in ('O','A') and not t.tgisinternal
      and t.tgtype = 19 and t.tgqual is null and t.tgnargs = 0
      and exists (
        select 1 from pg_catalog.pg_attribute a
        where a.attrelid = t.tgrelid and a.attname = 'workout_schedule_timezone'
          and not a.attisdropped and a.attnum = any(t.tgattr::pg_catalog.int2[])
      )
      and exists (
        select 1 from pg_catalog.pg_attribute a
        where a.attrelid = t.tgrelid and a.attname = 'tracking_started_on'
          and not a.attisdropped and a.attnum = any(t.tgattr::pg_catalog.int2[])
      )
  ) then
    raise exception 'Expected enabled migration 003 calendar-version trigger.';
  end if;
  if pg_catalog.to_regprocedure('public.fittrack_validate_workspace_timezone()') is not null then
    raise exception 'Timezone protection already exists. Review before applying again.';
  end if;

  -- Preserve backend privileges. Report elevated access for operator review;
  -- RLS bypass alone does not confer table ownership or column privileges.
  if pg_catalog.pg_has_role(service_id, owner_id, 'MEMBER')
     or pg_catalog.has_column_privilege(service_id, 'public.workspaces', 'workout_version', 'INSERT,UPDATE')
     or pg_catalog.has_column_privilege(service_id, 'public.workspaces', 'workout_schedule_timezone', 'INSERT,UPDATE') then
    raise notice 'service_role has elevated workspace access; review its grants and owner-role membership.';
  end if;
end;
$preflight$;

-- Setting a default affects future inserts only, with no table-wide UPDATE.
alter table public.workspaces alter column workout_schedule_timezone set default 'Asia/Kolkata';

create function public.fittrack_validate_workspace_timezone()
returns trigger language plpgsql security invoker set search_path = pg_catalog
as $guard$
declare
  table_owner pg_catalog.oid;
  caller pg_catalog.oid;
  trusted boolean;
begin
  select c.relowner into table_owner from pg_catalog.pg_class c
    where c.oid = 'public.workspaces'::pg_catalog.regclass;
  select r.oid into caller from pg_catalog.pg_roles r where r.rolname = current_user;
  trusted := pg_catalog.pg_has_role(caller, table_owner, 'USAGE');

  if tg_op = 'UPDATE' then
    if new.workout_schedule_timezone is distinct from old.workout_schedule_timezone and not trusted then
      raise exception using errcode = '42501', message = 'Only a trusted operator may change the workspace timezone.';
    end if;
  end if;
  if tg_op = 'INSERT' and not trusted and new.workout_schedule_timezone is distinct from 'Asia/Kolkata' then
    raise exception using errcode = '42501', message = 'New workspaces use the configured default timezone.';
  end if;
  if new.workout_schedule_timezone is null
     or not (new.workout_schedule_timezone = 'UTC' or
       (new.workout_schedule_timezone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)+$'
        and new.workout_schedule_timezone !~ '^(posix|right)/'))
     or not exists (select 1 from pg_catalog.pg_timezone_names where name = new.workout_schedule_timezone) then
    raise exception using errcode = '22023', message = 'A valid named IANA timezone is required.';
  end if;
  return new;
end;
$guard$;
revoke all on function public.fittrack_validate_workspace_timezone() from public, anon, authenticated;
create trigger fittrack_validate_workspace_timezone
  before insert or update of workout_schedule_timezone on public.workspaces
  for each row execute function public.fittrack_validate_workspace_timezone();

-- Keep existing workspace creation and owner-editable columns. Never grant
-- API roles access to the trusted timezone or workout version columns.
revoke insert, update on table public.workspaces from public, anon, authenticated;
revoke insert (workout_schedule_timezone, workout_version), update (workout_schedule_timezone, workout_version)
  on table public.workspaces from public, anon, authenticated;
grant insert (id, name, owner_id, tracking_started_on, created_at, updated_at),
      update (id, name, owner_id, tracking_started_on, created_at, updated_at)
  on table public.workspaces to authenticated;

do $postflight$
begin
  if pg_catalog.has_column_privilege('authenticated', 'public.workspaces', 'workout_schedule_timezone', 'INSERT,UPDATE')
     or pg_catalog.has_column_privilege('anon', 'public.workspaces', 'workout_schedule_timezone', 'INSERT,UPDATE')
     or pg_catalog.has_column_privilege('authenticated', 'public.workspaces', 'workout_version', 'INSERT,UPDATE')
     or pg_catalog.has_column_privilege('anon', 'public.workspaces', 'workout_version', 'INSERT,UPDATE')
     or pg_catalog.has_function_privilege('authenticated', 'public.fittrack_validate_workspace_timezone()', 'EXECUTE')
     or pg_catalog.has_function_privilege('anon', 'public.fittrack_validate_workspace_timezone()', 'EXECUTE') then
    raise exception 'Unexpected effective API privileges on trusted workspace fields.';
  end if;
end;
$postflight$;
commit;