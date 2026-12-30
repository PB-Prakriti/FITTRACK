-- FITTRACK Stage 6A: shared workspace schema and RLS.
-- This migration creates structure only. It does not read or migrate browser data.
-- Apply through the Supabase SQL Editor after reviewing the companion docs.

begin;

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'FITTRACK',
  owner_id uuid not null references auth.users(id) on delete cascade,
  tracking_started_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'member')),
  created_by uuid references auth.users(id) on delete set null,
  joined_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table if not exists public.workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  intended_email text not null check (intended_email = lower(btrim(intended_email))),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  role text not null default 'member' check (role = 'member'),
  created_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at),
  check (accepted_at is null or revoked_at is null),
  check (accepted_by is null or accepted_at is not null)
);

create index if not exists workspace_invitations_owner_list_idx
  on public.workspace_invitations(workspace_id, created_at desc);
create unique index if not exists workspace_invitations_one_pending_email_uidx
  on public.workspace_invitations(workspace_id, intended_email)
  where accepted_at is null and revoked_at is null;

create table if not exists public.workout_plans (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_plan_key text not null,
  day_of_week smallint not null check (day_of_week between 1 and 7),
  title text not null,
  scheduled boolean not null default false,
  schedule_baseline boolean not null default false,
  rest_note text not null default '',
  exercises jsonb not null default '[]'::jsonb check (jsonb_typeof(exercises) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, day_of_week),
  unique (workspace_id, client_plan_key)
);

create table if not exists public.workout_schedule_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  day_of_week smallint not null check (day_of_week between 1 and 7),
  effective_on date not null,
  scheduled boolean not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, day_of_week) references public.workout_plans(workspace_id, day_of_week) on delete cascade,
  unique (workspace_id, day_of_week, effective_on)
);

create table if not exists public.workout_reschedules (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  source_date date not null,
  target_date date not null,
  plan_day_of_week smallint not null check (plan_day_of_week between 1 and 7),
  session_minutes smallint check (session_minutes is null or session_minutes > 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (source_date <> target_date),
  foreign key (workspace_id, plan_day_of_week) references public.workout_plans(workspace_id, day_of_week) on delete cascade,
  unique (workspace_id, source_date),
  unique (workspace_id, target_date)
);

create table if not exists public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  workout_plan_id uuid,
  session_date date not null,
  plan_day_of_week smallint not null check (plan_day_of_week between 1 and 7),
  title_snapshot text not null,
  scheduled_snapshot boolean not null,
  is_completed boolean not null default false,
  completed_at timestamptz,
  plan_snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(plan_snapshot) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, workout_plan_id) references public.workout_plans(workspace_id, id) on delete restrict,
  foreign key (workspace_id, plan_day_of_week) references public.workout_plans(workspace_id, day_of_week) on delete restrict,
  unique (workspace_id, id),
  unique (workspace_id, session_date)
);

create table if not exists public.exercise_completions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  workout_session_id uuid not null,
  client_exercise_key text not null,
  exercise_name text not null,
  sets integer check (sets is null or sets >= 0),
  quantity numeric(10,2) check (quantity is null or quantity >= 0),
  unit text not null default 'reps',
  note text not null default '',
  performance jsonb not null default '{}'::jsonb check (jsonb_typeof(performance) = 'object'),
  completed_at timestamptz not null default now(),
  foreign key (workspace_id, workout_session_id) references public.workout_sessions(workspace_id, id) on delete cascade,
  unique (workspace_id, workout_session_id, client_exercise_key)
);

create table if not exists public.fitness_goals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_goal_key text not null,
  title text not null,
  description text not null default '',
  target_label text not null default '',
  target_value numeric(12,3) check (target_value is null or target_value >= 0),
  target_unit text not null default '',
  progress_value numeric(12,3) check (progress_value is null or progress_value >= 0),
  priority_rank smallint not null default 1 check (priority_rank > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, client_goal_key)
);

create table if not exists public.goal_progress_notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  goal_id uuid not null,
  client_note_key text not null,
  note text not null,
  recorded_on date,
  original_date_label text not null default '',
  created_at timestamptz not null default now(),
  foreign key (workspace_id, goal_id) references public.fitness_goals(workspace_id, id) on delete cascade,
  unique (workspace_id, client_note_key)
);

create table if not exists public.nutrition_targets (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  calories_min integer check (calories_min is null or calories_min >= 0),
  calories_max integer check (calories_max is null or calories_max >= 0),
  protein_min_g numeric(8,2) check (protein_min_g is null or protein_min_g >= 0),
  protein_max_g numeric(8,2) check (protein_max_g is null or protein_max_g >= 0),
  water_litres numeric(6,2) check (water_litres is null or water_litres >= 0),
  sleep_min_hours numeric(5,2) check (sleep_min_hours is null or sleep_min_hours >= 0),
  sleep_max_hours numeric(5,2) check (sleep_max_hours is null or sleep_max_hours >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.food_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_food_key text not null,
  logged_on date not null,
  meal text not null check (meal in ('Breakfast', 'Lunch', 'Snacks', 'Dinner')),
  food_name text not null,
  serving text not null default '',
  calories numeric(10,2) not null default 0 check (calories >= 0),
  protein_g numeric(10,2) not null default 0 check (protein_g >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, client_food_key)
);

create table if not exists public.water_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_water_key text not null,
  logged_on date not null,
  amount_ml integer not null check (amount_ml > 0),
  logged_at_local time without time zone,
  created_at timestamptz not null default now(),
  unique (workspace_id, client_water_key)
);

create table if not exists public.sleep_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  sleep_date date not null,
  duration_hours numeric(5,2) check (duration_hours is null or duration_hours between 0 and 24),
  quality text,
  sleep_notes text not null default '',
  recovery_notes text not null default '',
  recovery_checklist jsonb not null default '{}'::jsonb check (jsonb_typeof(recovery_checklist) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, sleep_date)
);

create table if not exists public.weight_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_weight_key text not null,
  measured_on date not null,
  weight_kg numeric(8,3) not null check (weight_kg > 0),
  created_at timestamptz not null default now(),
  unique (workspace_id, client_weight_key)
);

create table if not exists public.college_timetables (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  enabled boolean not null default false,
  college_days jsonb not null default '{}'::jsonb check (jsonb_typeof(college_days) = 'object'),
  class_start_time time without time zone,
  class_end_time time without time zone,
  commute_minutes integer check (commute_minutes is null or commute_minutes >= 0),
  breaks jsonb not null default '[]'::jsonb check (jsonb_typeof(breaks) = 'array'),
  daily_schedule_overrides date[] not null default '{}'::date[],
  meal_suggestions jsonb not null default '[]'::jsonb check (jsonb_typeof(meal_suggestions) = 'array'),
  meal_prep_by_date jsonb not null default '{}'::jsonb check (jsonb_typeof(meal_prep_by_date) = 'object'),
  reminders jsonb not null default '{}'::jsonb check (jsonb_typeof(reminders) = 'object'),
  default_session_minutes smallint check (default_session_minutes is null or default_session_minutes > 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.daily_activities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_activity_key text not null,
  schedule_date date,
  title text not null,
  starts_at time without time zone,
  ends_at time without time zone,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

create unique index if not exists daily_activities_template_key_uidx
  on public.daily_activities(workspace_id, client_activity_key)
  where schedule_date is null;
create unique index if not exists daily_activities_date_key_uidx
  on public.daily_activities(workspace_id, schedule_date, client_activity_key)
  where schedule_date is not null;

create table if not exists public.daily_activity_completions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  activity_id uuid references public.daily_activities(id) on delete set null,
  client_activity_key text not null,
  completed_on date not null,
  is_completed boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (workspace_id, completed_on, client_activity_key)
);

create table if not exists public.local_data_imports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  source_storage_key text not null,
  source_version integer,
  source_fingerprint text not null,
  imported_by uuid not null references auth.users(id),
  row_counts jsonb not null default '{}'::jsonb check (jsonb_typeof(row_counts) = 'object'),
  imported_at timestamptz not null default now(),
  unique (workspace_id, source_storage_key, source_fingerprint)
);

create index if not exists workout_sessions_workspace_date_idx on public.workout_sessions(workspace_id, session_date desc);
create index if not exists workout_schedule_events_workspace_date_idx on public.workout_schedule_events(workspace_id, effective_on desc);
create index if not exists workout_reschedules_workspace_target_idx on public.workout_reschedules(workspace_id, target_date);
create index if not exists exercise_completions_session_idx on public.exercise_completions(workspace_id, workout_session_id);
create index if not exists goal_progress_notes_goal_date_idx on public.goal_progress_notes(workspace_id, goal_id, recorded_on desc);
create index if not exists food_logs_workspace_date_idx on public.food_logs(workspace_id, logged_on desc);
create index if not exists water_logs_workspace_date_idx on public.water_logs(workspace_id, logged_on desc);
create index if not exists weight_entries_workspace_date_idx on public.weight_entries(workspace_id, measured_on desc);
create index if not exists daily_activities_workspace_date_idx on public.daily_activities(workspace_id, schedule_date, sort_order);
create index if not exists daily_activity_completions_workspace_date_idx on public.daily_activity_completions(workspace_id, completed_on);

create or replace function public.is_workspace_member(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select auth.uid() is not null and (
    exists (
      select 1 from public.workspaces w
      where w.id = p_workspace_id and w.owner_id = auth.uid()
    ) or exists (
      select 1 from public.workspace_members wm
      where wm.workspace_id = p_workspace_id and wm.user_id = auth.uid()
    )
  );
$$;

create or replace function public.is_workspace_owner(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select auth.uid() is not null and exists (
    select 1 from public.workspaces w
    where w.id = p_workspace_id and w.owner_id = auth.uid()
  );
$$;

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
  -- SECURITY DEFINER runs with the migration function owner's table privileges.
  -- The caller still cannot write directly: this function fixes role to member,
  -- and the membership table's direct authenticated policy remains owner-only.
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

create or replace function public.add_workspace_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  insert into public.workspace_members(workspace_id, user_id, role, created_by)
  values (new.id, new.owner_id, 'owner', new.owner_id)
  on conflict (workspace_id, user_id) do nothing;
  return new;
end;
$$;

create or replace function public.protect_workspace_membership_updates()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'Workspace membership rows cannot be updated; remove and re-add a member instead.';
  end if;
  if new.role = 'owner' and not exists (
    select 1 from public.workspaces w where w.id = new.workspace_id and w.owner_id = new.user_id
  ) then
    raise exception 'Only the workspace owner may have the owner role.';
  end if;
  return new;
end;
$$;

create or replace function public.prevent_workspace_reassignment()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.workspace_id is distinct from old.workspace_id then
    raise exception 'A record cannot be moved between workspaces.';
  end if;
  return new;
end;
$$;

create or replace function public.prevent_workspace_identity_change()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.id is distinct from old.id or new.owner_id is distinct from old.owner_id then
    raise exception 'Workspace identity and owner are immutable.';
  end if;
  return new;
end;
$$;

create or replace function public.check_daily_activity_workspace()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.activity_id is not null and not exists (
    select 1 from public.daily_activities a
    where a.id = new.activity_id and a.workspace_id = new.workspace_id
  ) then
    raise exception 'Daily activity completion must reference an activity in the same workspace.';
  end if;
  return new;
end;
$$;

drop trigger if exists workspaces_add_owner_membership on public.workspaces;
create trigger workspaces_add_owner_membership
  after insert on public.workspaces
  for each row execute function public.add_workspace_owner_membership();

drop trigger if exists workspace_members_protect_updates on public.workspace_members;
create trigger workspace_members_protect_updates
  before insert or update on public.workspace_members
  for each row execute function public.protect_workspace_membership_updates();

drop trigger if exists workspaces_protect_identity on public.workspaces;
create trigger workspaces_protect_identity
  before update on public.workspaces
  for each row execute function public.prevent_workspace_identity_change();

drop trigger if exists workout_plans_keep_workspace on public.workout_plans;
create trigger workout_plans_keep_workspace before update on public.workout_plans for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists workout_schedule_events_keep_workspace on public.workout_schedule_events;
create trigger workout_schedule_events_keep_workspace before update on public.workout_schedule_events for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists workout_reschedules_keep_workspace on public.workout_reschedules;
create trigger workout_reschedules_keep_workspace before update on public.workout_reschedules for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists workout_sessions_keep_workspace on public.workout_sessions;
create trigger workout_sessions_keep_workspace before update on public.workout_sessions for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists exercise_completions_keep_workspace on public.exercise_completions;
create trigger exercise_completions_keep_workspace before update on public.exercise_completions for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists fitness_goals_keep_workspace on public.fitness_goals;
create trigger fitness_goals_keep_workspace before update on public.fitness_goals for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists goal_progress_notes_keep_workspace on public.goal_progress_notes;
create trigger goal_progress_notes_keep_workspace before update on public.goal_progress_notes for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists nutrition_targets_keep_workspace on public.nutrition_targets;
create trigger nutrition_targets_keep_workspace before update on public.nutrition_targets for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists food_logs_keep_workspace on public.food_logs;
create trigger food_logs_keep_workspace before update on public.food_logs for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists water_logs_keep_workspace on public.water_logs;
create trigger water_logs_keep_workspace before update on public.water_logs for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists sleep_logs_keep_workspace on public.sleep_logs;
create trigger sleep_logs_keep_workspace before update on public.sleep_logs for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists weight_entries_keep_workspace on public.weight_entries;
create trigger weight_entries_keep_workspace before update on public.weight_entries for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists college_timetables_keep_workspace on public.college_timetables;
create trigger college_timetables_keep_workspace before update on public.college_timetables for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists daily_activities_keep_workspace on public.daily_activities;
create trigger daily_activities_keep_workspace before update on public.daily_activities for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists daily_activity_completions_keep_workspace on public.daily_activity_completions;
create trigger daily_activity_completions_keep_workspace before update on public.daily_activity_completions for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists local_data_imports_keep_workspace on public.local_data_imports;
create trigger local_data_imports_keep_workspace before update on public.local_data_imports for each row execute function public.prevent_workspace_reassignment();
drop trigger if exists daily_activity_completions_match_workspace on public.daily_activity_completions;
create trigger daily_activity_completions_match_workspace
  before insert or update on public.daily_activity_completions
  for each row execute function public.check_daily_activity_workspace();

revoke all on function public.is_workspace_member(uuid) from public, anon;
revoke all on function public.is_workspace_owner(uuid) from public, anon;
revoke all on function public.add_workspace_owner_membership() from public, anon, authenticated;
revoke all on function public.protect_workspace_membership_updates() from public, anon, authenticated;
revoke all on function public.prevent_workspace_reassignment() from public, anon, authenticated;
revoke all on function public.prevent_workspace_identity_change() from public, anon, authenticated;
revoke all on function public.check_daily_activity_workspace() from public, anon, authenticated;
grant execute on function public.is_workspace_member(uuid) to authenticated;
grant execute on function public.is_workspace_owner(uuid) to authenticated;

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invitations enable row level security;
alter table public.workout_plans enable row level security;
alter table public.workout_schedule_events enable row level security;
alter table public.workout_reschedules enable row level security;
alter table public.workout_sessions enable row level security;
alter table public.exercise_completions enable row level security;
alter table public.fitness_goals enable row level security;
alter table public.goal_progress_notes enable row level security;
alter table public.nutrition_targets enable row level security;
alter table public.food_logs enable row level security;
alter table public.water_logs enable row level security;
alter table public.sleep_logs enable row level security;
alter table public.weight_entries enable row level security;
alter table public.college_timetables enable row level security;
alter table public.daily_activities enable row level security;
alter table public.daily_activity_completions enable row level security;
alter table public.local_data_imports enable row level security;

revoke all on table
  public.workspaces, public.workspace_members, public.workspace_invitations, public.workout_plans,
  public.workout_schedule_events, public.workout_reschedules, public.workout_sessions,
  public.exercise_completions, public.fitness_goals, public.goal_progress_notes,
  public.nutrition_targets, public.food_logs, public.water_logs, public.sleep_logs,
  public.weight_entries, public.college_timetables, public.daily_activities,
  public.daily_activity_completions, public.local_data_imports
from public, anon, authenticated;

grant select, insert, update, delete on table
  public.workspaces, public.workspace_members, public.workout_plans,
  public.workout_schedule_events, public.workout_reschedules, public.workout_sessions,
  public.exercise_completions, public.fitness_goals, public.goal_progress_notes,
  public.nutrition_targets, public.food_logs, public.water_logs, public.sleep_logs,
  public.weight_entries, public.college_timetables, public.daily_activities,
  public.daily_activity_completions, public.local_data_imports
to authenticated;
grant select on table public.workspace_invitations to authenticated;

revoke all on function public.create_workspace_invitation(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.accept_workspace_invitation(text) from public, anon, authenticated;
revoke all on function public.revoke_workspace_invitation(uuid) from public, anon, authenticated;
grant execute on function public.create_workspace_invitation(uuid, text, integer) to authenticated;
grant execute on function public.accept_workspace_invitation(text) to authenticated;
grant execute on function public.revoke_workspace_invitation(uuid) to authenticated;

drop policy if exists workspaces_select_member on public.workspaces;
create policy workspaces_select_member on public.workspaces
  for select to authenticated using (public.is_workspace_member(id));
drop policy if exists workspaces_insert_self_owner on public.workspaces;
create policy workspaces_insert_self_owner on public.workspaces
  for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists workspaces_update_owner on public.workspaces;
create policy workspaces_update_owner on public.workspaces
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists workspaces_delete_owner on public.workspaces;
create policy workspaces_delete_owner on public.workspaces
  for delete to authenticated using (owner_id = auth.uid());

drop policy if exists workspace_members_select_member on public.workspace_members;
create policy workspace_members_select_member on public.workspace_members
  for select to authenticated using (public.is_workspace_member(workspace_id));
drop policy if exists workspace_members_insert_owner_member on public.workspace_members;
create policy workspace_members_insert_owner_member on public.workspace_members
  for insert to authenticated with check (
    public.is_workspace_owner(workspace_id) and role = 'member' and user_id <> auth.uid() and created_by = auth.uid()
  );
drop policy if exists workspace_members_delete_member_or_owner on public.workspace_members;
create policy workspace_members_delete_member_or_owner on public.workspace_members
  for delete to authenticated using (
    role = 'member' and (user_id = auth.uid() or public.is_workspace_owner(workspace_id))
  );
-- There is deliberately no workspace_members UPDATE policy.

drop policy if exists workspace_invitations_select_owner on public.workspace_invitations;
create policy workspace_invitations_select_owner on public.workspace_invitations
  for select to authenticated using (public.is_workspace_owner(workspace_id));
-- No direct INSERT, UPDATE, or DELETE policies: invitation changes go through checked RPCs.

drop policy if exists workout_plans_workspace_access on public.workout_plans;
create policy workout_plans_workspace_access on public.workout_plans for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists workout_schedule_events_workspace_access on public.workout_schedule_events;
create policy workout_schedule_events_workspace_access on public.workout_schedule_events for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists workout_reschedules_workspace_access on public.workout_reschedules;
create policy workout_reschedules_workspace_access on public.workout_reschedules for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists workout_sessions_workspace_access on public.workout_sessions;
create policy workout_sessions_workspace_access on public.workout_sessions for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists exercise_completions_workspace_access on public.exercise_completions;
create policy exercise_completions_workspace_access on public.exercise_completions for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists fitness_goals_workspace_access on public.fitness_goals;
create policy fitness_goals_workspace_access on public.fitness_goals for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists goal_progress_notes_workspace_access on public.goal_progress_notes;
create policy goal_progress_notes_workspace_access on public.goal_progress_notes for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists nutrition_targets_workspace_access on public.nutrition_targets;
create policy nutrition_targets_workspace_access on public.nutrition_targets for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists food_logs_workspace_access on public.food_logs;
create policy food_logs_workspace_access on public.food_logs for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists water_logs_workspace_access on public.water_logs;
create policy water_logs_workspace_access on public.water_logs for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists sleep_logs_workspace_access on public.sleep_logs;
create policy sleep_logs_workspace_access on public.sleep_logs for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists weight_entries_workspace_access on public.weight_entries;
create policy weight_entries_workspace_access on public.weight_entries for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists college_timetables_workspace_access on public.college_timetables;
create policy college_timetables_workspace_access on public.college_timetables for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists daily_activities_workspace_access on public.daily_activities;
create policy daily_activities_workspace_access on public.daily_activities for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists daily_activity_completions_workspace_access on public.daily_activity_completions;
create policy daily_activity_completions_workspace_access on public.daily_activity_completions for all to authenticated
  using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
drop policy if exists local_data_imports_select_member on public.local_data_imports;
create policy local_data_imports_select_member on public.local_data_imports
  for select to authenticated using (public.is_workspace_member(workspace_id));
drop policy if exists local_data_imports_insert_member on public.local_data_imports;
create policy local_data_imports_insert_member on public.local_data_imports
  for insert to authenticated with check (public.is_workspace_member(workspace_id) and imported_by = auth.uid());
-- Import ledger rows are append-only to authenticated users.

comment on table public.workspaces is 'Shared FITTRACK data boundary; owner_id is the sole authority for owner membership.';
comment on table public.workspace_members is 'Owner-authorized membership; role rows are not directly updatable.';
comment on table public.workout_schedule_events is 'Effective-date changes preserving historical workout schedule interpretation.';
comment on table public.workout_reschedules is 'Moves a planned workout without rewriting its source-date record.';
comment on table public.local_data_imports is 'Idempotency ledger for a later, separately reviewed LocalStorage import.';

commit;
