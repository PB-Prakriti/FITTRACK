import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Static checks only. The database integration script is never run by this suite.
const sql = readFileSync(new URL('../supabase/migrations/005_secure_workspace_membership.sql', import.meta.url), 'utf8')
const accept = sql.split('create or replace function public.accept_workspace_invitation(')[1]
  .split('create or replace function public.revoke_workspace_invitation(')[0]
const revoke = sql.split('create or replace function public.revoke_workspace_invitation(')[1]
  .split('-- Remove direct API access')[0]

test('membership insertion is removed from API privileges and RLS', () => {
  assert.match(sql, /revoke all on table public\.workspace_members, public\.workspace_invitations from public, anon, authenticated/)
  assert.match(sql, /revoke all privileges \(%s\) on table/)
  assert.match(sql, /drop policy if exists workspace_members_insert_owner_member/)
  assert.doesNotMatch(sql, /create policy \S+ on public\.workspace_members for (insert|all)/i)
  assert.match(sql, /has_any_column_privilege\('authenticated', t.name, 'INSERT,UPDATE,REFERENCES'\)/)
  assert.match(sql, /workspaces_add_owner_membership/)
})

test('acceptance checks identity, confirmed email, token state and duplicate membership before inserting', () => {
  const insert = accept.indexOf('insert into public.workspace_members')
  for (const guard of ['v_user_id := auth.uid()', 'v_email_confirmed_at is null',
    'v_user_email is distinct from v_invitation.intended_email', 'v_invitation.revoked_at is not null',
    'v_invitation.expires_at <= clock_timestamp()', 'v_invitation.role <> \'member\'',
    'This account is already a workspace member.', 'for update']) {
    assert.ok(accept.indexOf(guard) >= 0 && accept.indexOf(guard) < insert, guard)
  }
  assert.match(accept, /values \(v_invitation.workspace_id, v_user_id, 'member', v_invitation.created_by\)/)
  assert.match(accept, /set accepted_at = clock_timestamp\(\), accepted_by = v_user_id/)
})

test('revocation is owner-only and pending-only; membership uniqueness is required', () => {
  assert.match(revoke, /not public\.is_workspace_owner\(v_workspace_id\)/)
  assert.match(revoke, /accepted_at is null and revoked_at is null/)
  assert.match(sql, /PRIMARY KEY \(workspace_id, user_id\)/)
  assert.match(sql, /p\.proowner = role_id and p\.prosecdef/)
  assert.match(sql, /search_path=pg_catalog/)
})

test('migration does not mutate existing membership or invitation rows', () => {
  const outer = sql.split('-- Remove direct API access')[1]
  assert.doesNotMatch(outer, /^\s*(insert into|update public\.|delete from|truncate)\b/im)
})
