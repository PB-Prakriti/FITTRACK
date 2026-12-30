-- Review only. Apply after 001–004 using the trusted function-owner role.
-- Changes privileges and policies only. Existing memberships and invitations are untouched.
begin;
set local search_path = pg_catalog;

do $preflight$
declare
  f record;
  t record;
  role_id oid;
  role_info record;
begin
  select oid, rolsuper, rolbypassrls into role_info from pg_roles where rolname = current_user;
  role_id := role_info.oid;
  if current_user in ('anon', 'authenticated', 'service_role') then
    raise exception 'Use the trusted migration role.';
  end if;
  if not has_schema_privilege(current_user, 'auth', 'USAGE')
     or not has_function_privilege(current_user, 'auth.uid()', 'EXECUTE')
     or not has_table_privilege(current_user, 'auth.users', 'SELECT')
     or not has_any_column_privilege(current_user, 'auth.users', 'UPDATE')
     or not has_table_privilege(current_user, 'public.workspaces', 'SELECT')
     or not has_table_privilege(current_user, 'public.workspace_members', 'SELECT')
     or not has_table_privilege(current_user, 'public.workspace_members', 'INSERT')
     or not has_table_privilege(current_user, 'public.workspace_invitations', 'SELECT')
     or not has_table_privilege(current_user, 'public.workspace_invitations', 'INSERT')
     or not has_table_privilege(current_user, 'public.workspace_invitations', 'UPDATE') then
    raise exception 'Migration role lacks privileges required by the invitation functions.';
  end if;
  for f in select * from (values
    ('public.is_workspace_member(uuid)'), ('public.is_workspace_owner(uuid)'),
    ('public.add_workspace_owner_membership()'), ('public.protect_workspace_membership_updates()'),
    ('public.create_workspace_invitation(uuid,text,integer)'),
    ('public.accept_workspace_invitation(text)'), ('public.revoke_workspace_invitation(uuid)')
  ) expected(signature) loop
    if not exists (select 1 from pg_proc p where p.oid = to_regprocedure(f.signature)
      and p.proowner = role_id and p.prosecdef
      and coalesce(p.proconfig @> array['search_path=pg_catalog'], false)) then
      raise exception 'Unexpected function ownership or security settings: %', f.signature;
    end if;
  end loop;
  for t in select c.* from pg_class c where c.oid in (
    'public.workspaces'::regclass, 'public.workspace_members'::regclass,
    'public.workspace_invitations'::regclass
  ) loop
    if not t.relrowsecurity or not (role_info.rolsuper or role_info.rolbypassrls
       or (not t.relforcerowsecurity and pg_has_role(role_id, t.relowner, 'USAGE'))) then
      raise exception 'Migration role cannot safely manage RLS table %', t.relname;
    end if;
  end loop;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.workspaces'::regclass
    and tgname = 'workspaces_add_owner_membership'
    and tgfoid = 'public.add_workspace_owner_membership()'::regprocedure
    and tgenabled in ('O','A') and not tgisinternal) then
    raise exception 'Owner bootstrap trigger is missing or disabled.';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.workspace_members'::regclass
    and contype = 'p' and pg_get_constraintdef(oid) = 'PRIMARY KEY (workspace_id, user_id)') then
    raise exception 'Expected workspace membership primary key is missing.';
  end if;
  if exists (select 1 from pg_policy where
    (polrelid = 'public.workspace_members'::regclass and polname not in
      ('workspace_members_select_member','workspace_members_insert_owner_member','workspace_members_delete_member_or_owner'))
    or (polrelid = 'public.workspace_invitations'::regclass and polname <> 'workspace_invitations_select_owner')) then
    raise exception 'Unexpected membership or invitation policies require review.';
  end if;
end;
$preflight$;

create or replace function public.create_workspace_invitation(
  p_workspace_id uuid,
  p_email text,
  p_expires_in_days integer default 7
)
returns table (invitation_id uuid, invitation_token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_email text;
  v_token text;
  v_expires_at timestamptz;
  v_invitation_id uuid;
begin
  if auth.uid() is null or not public.is_workspace_owner(p_workspace_id) then
    raise exception 'Only this workspace owner can create an invitation.' using errcode = '42501';
  end if;

  v_email := lower(btrim(coalesce(p_email, '')));
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter a valid invitation email address.' using errcode = '22023';
  end if;
  if p_expires_in_days is null or p_expires_in_days < 1 or p_expires_in_days > 30 then
    raise exception 'Invitation expiry must be between 1 and 30 days.' using errcode = '22023';
  end if;

  -- Serialize invitation changes for this workspace/email pair. The unique
  -- partial index remains the final integrity guard if another write path races.
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text || ':' || v_email, 0));

  if exists (
    select 1
    from auth.users u
    join public.workspace_members wm on wm.user_id = u.id
    where wm.workspace_id = p_workspace_id and lower(btrim(u.email)) = v_email
  ) then
    raise exception 'This account is already a workspace member.' using errcode = '23505';
  end if;
  -- Retire expired pending invitations so a new owner-issued invitation can be created.
  update public.workspace_invitations wi
  set revoked_at = clock_timestamp()
  where wi.workspace_id = p_workspace_id
    and wi.intended_email = v_email
    and wi.accepted_at is null
    and wi.revoked_at is null
    and wi.expires_at <= clock_timestamp();

  if exists (
    select 1 from public.workspace_invitations wi
    where wi.workspace_id = p_workspace_id
      and wi.intended_email = v_email
      and wi.accepted_at is null
      and wi.revoked_at is null
  ) then
    raise exception 'An active invitation already exists for this email. Revoke it before creating another.' using errcode = '23505';
  end if;

  -- Two random v4 UUIDs provide 244 bits of random token material. Only SHA-256 is stored.
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_expires_at := clock_timestamp() + make_interval(days => p_expires_in_days);

  begin
    insert into public.workspace_invitations(workspace_id, intended_email, token_hash, role, created_by, expires_at)
    values (p_workspace_id, v_email, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), 'member', auth.uid(), v_expires_at)
    returning id into v_invitation_id;
  exception when unique_violation then
    -- A concurrent or alternate writer may have won the unique-index race.
    -- The insert subtransaction rolls back; an existing pending invitation stays valid.
    raise exception 'An active invitation already exists for this email. Revoke it before creating another.' using errcode = '23505';
  end;

  return query select v_invitation_id, v_token, v_expires_at;
end;
$$;

create or replace function public.accept_workspace_invitation(p_invitation_token text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_invitation public.workspace_invitations%rowtype;
  v_user_email text;
  v_email_confirmed_at timestamptz;
  v_user_id uuid;
  v_workspace_id uuid;
  v_intended_email text;
  v_token_hash text;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Sign in before accepting an invitation.' using errcode = '42501';
  end if;
  if p_invitation_token is null or p_invitation_token !~ '^[0-9a-f]{64}$' then
    raise exception 'This invitation is invalid, expired, revoked, or already used.' using errcode = '22023';
  end if;

  v_token_hash := encode(sha256(convert_to(p_invitation_token, 'UTF8')), 'hex');
  select wi.workspace_id, wi.intended_email
  into v_workspace_id, v_intended_email
  from public.workspace_invitations wi
  where wi.token_hash = v_token_hash;

  if not found then
    raise exception 'This invitation is invalid, expired, revoked, or already used.' using errcode = '22023';
  end if;

  -- Use the same lock order as creation: workspace/email advisory lock first,
  -- then invitation row lock. This also serializes acceptance with re-invites.
  perform pg_advisory_xact_lock(hashtextextended(v_workspace_id::text || ':' || v_intended_email, 0));

  select wi.* into v_invitation
  from public.workspace_invitations wi
  where wi.token_hash = v_token_hash
  for update;

  if not found
     or v_invitation.accepted_at is not null
     or v_invitation.revoked_at is not null
     or v_invitation.expires_at <= clock_timestamp() then
    raise exception 'This invitation is invalid, expired, revoked, or already used.' using errcode = '22023';
  end if;

  select lower(btrim(u.email)), u.email_confirmed_at
  into v_user_email, v_email_confirmed_at
  from auth.users u
  where u.id = v_user_id
  for share;

  if not found or v_email_confirmed_at is null or v_user_email is distinct from v_invitation.intended_email then
    raise exception 'This invitation is invalid, expired, revoked, or already used.' using errcode = '42501';
  end if;
  if v_invitation.role <> 'member' then
    raise exception 'This invitation cannot grant the requested membership role.' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = v_invitation.workspace_id and wm.user_id = v_user_id
  ) then
    raise exception 'This account is already a workspace member.' using errcode = '23505';
  end if;

  -- The invitation lock, member insert, and accepted marker commit atomically.
  -- The trusted function owner inserts a fixed member role; API roles cannot insert directly.
  insert into public.workspace_members(workspace_id, user_id, role, created_by)
  values (v_invitation.workspace_id, v_user_id, 'member', v_invitation.created_by);

  update public.workspace_invitations
  set accepted_at = clock_timestamp(), accepted_by = v_user_id
  where id = v_invitation.id and accepted_at is null and revoked_at is null;

  if not found then
    raise exception 'This invitation is invalid, expired, revoked, or already used.' using errcode = '22023';
  end if;
  return v_invitation.workspace_id;
end;
$$;

create or replace function public.revoke_workspace_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_workspace_id uuid;
begin
  select wi.workspace_id into v_workspace_id
  from public.workspace_invitations wi
  where wi.id = p_invitation_id;
  if not found or not public.is_workspace_owner(v_workspace_id) then
    raise exception 'Invitation not found or not owned by this account.' using errcode = '42501';
  end if;

  update public.workspace_invitations
  set revoked_at = clock_timestamp()
  where id = p_invitation_id and accepted_at is null and revoked_at is null;
  if not found then
    raise exception 'Only a pending invitation can be revoked.' using errcode = '22023';
  end if;
end;
$$;

-- Remove direct API access to membership creation and invitation mutation,
-- including any column grants. Keep member removal governed by the existing rule.
revoke all on table public.workspace_members, public.workspace_invitations from public, anon, authenticated;
do $columns$
declare t record; cols text;
begin
  for t in select unnest(array['workspace_members','workspace_invitations']) as name loop
    select string_agg(quote_ident(attname), ', ' order by attnum) into cols
    from pg_attribute where attrelid = to_regclass('public.' || t.name) and attnum > 0 and not attisdropped;
    execute format('revoke all privileges (%s) on table public.%I from public, anon, authenticated', cols, t.name);
  end loop;
end;
$columns$;
grant select, delete on table public.workspace_members to authenticated;
grant select on table public.workspace_invitations to authenticated;

drop policy if exists workspace_members_insert_owner_member on public.workspace_members;
drop policy if exists workspace_members_select_member on public.workspace_members;
create policy workspace_members_select_member on public.workspace_members for select to authenticated
  using (public.is_workspace_member(workspace_id));
drop policy if exists workspace_members_delete_member_or_owner on public.workspace_members;
create policy workspace_members_delete_member_or_owner on public.workspace_members for delete to authenticated
  using (role = 'member' and (user_id = auth.uid() or public.is_workspace_owner(workspace_id)));
drop policy if exists workspace_invitations_select_owner on public.workspace_invitations;
create policy workspace_invitations_select_owner on public.workspace_invitations for select to authenticated
  using (public.is_workspace_owner(workspace_id));

revoke all on function public.create_workspace_invitation(uuid,text,integer),
  public.accept_workspace_invitation(text), public.revoke_workspace_invitation(uuid) from public, anon, authenticated;
grant execute on function public.create_workspace_invitation(uuid,text,integer),
  public.accept_workspace_invitation(text), public.revoke_workspace_invitation(uuid) to authenticated;

do $postflight$
declare t record; f record;
begin
  for t in select unnest(array['public.workspace_members','public.workspace_invitations']) as name loop
    if has_any_column_privilege('authenticated', t.name, 'INSERT,UPDATE,REFERENCES')
       or has_table_privilege('authenticated', t.name, 'TRUNCATE,TRIGGER')
       or has_any_column_privilege('anon', t.name, 'SELECT,INSERT,UPDATE,REFERENCES')
       or has_table_privilege('anon', t.name, 'DELETE,TRUNCATE,TRIGGER') then
      raise exception 'Unexpected effective API privileges on %', t.name;
    end if;
  end loop;
  if has_table_privilege('authenticated', 'public.workspace_invitations', 'DELETE')
     or not has_table_privilege('authenticated', 'public.workspace_members', 'SELECT')
     or not has_table_privilege('authenticated', 'public.workspace_members', 'DELETE')
     or not has_table_privilege('authenticated', 'public.workspace_invitations', 'SELECT') then
    raise exception 'Unexpected membership or invitation access.';
  end if;
  for f in select unnest(array['public.create_workspace_invitation(uuid,text,integer)',
    'public.accept_workspace_invitation(text)', 'public.revoke_workspace_invitation(uuid)']) as signature loop
    if has_function_privilege('anon', f.signature, 'EXECUTE')
       or not has_function_privilege('authenticated', f.signature, 'EXECUTE') then
      raise exception 'Unexpected invitation function privileges: %', f.signature;
    end if;
  end loop;
end;
$postflight$;
commit;


