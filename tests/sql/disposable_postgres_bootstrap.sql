-- LOCAL DISPOSABLE POSTGRESQL ONLY. Never run against a Supabase project.
-- Minimal stand-ins for Supabase roles and Auth; not an Auth integration test.
-- Run before migrations 001–006 in a fresh PostgreSQL 16 database as postgres.
begin;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (
  id uuid primary key,
  email text unique,
  email_confirmed_at timestamptz
);
create function auth.uid() returns uuid
language sql stable set search_path = pg_catalog
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
revoke create on schema public from public;
grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
commit;