import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Source-level checks only. PostgreSQL behavior needs a separately authorized
// disposable-database integration test after review and application.
const sql = readFileSync(new URL('../supabase/migrations/004_protect_workout_history.sql', import.meta.url), 'utf8')
const guard = sql.split('as $guard$')[1].split('$guard$;')[0]

test('history guard checks authorization and version under the workspace lock before delegating', () => {
  const auth = guard.indexOf('public.is_workspace_member(p_workspace_id)')
  const lock = guard.indexOf('for update')
  const membershipLock = guard.indexOf('for share')
  const version = guard.indexOf('p_expected_version is distinct from w.workout_version')
  const delegate = guard.indexOf('return public.fittrack_workout_write_v1(')
  assert.ok(auth >= 0 && auth < lock && lock < membershipLock && membershipLock < version && version < delegate)
  assert.match(guard, /'status','conflict'/)
})

test('reset and session writes reject non-today dates and completed sessions before delegation', () => {
  const operations = guard.indexOf("p_operation in ('session', 'reset')")
  const date = guard.indexOf('if d <> today then')
  const completed = guard.indexOf('and is_completed)')
  const delegate = guard.indexOf('return public.fittrack_workout_write_v1(')
  assert.ok(operations >= 0 && operations < date && date < completed && completed < delegate)
  assert.match(guard, /clock_timestamp\(\) at time zone w\.workout_schedule_timezone/)
  assert.match(guard, /errcode = '22023', message = 'Completed workouts cannot be changed or reset\.'/)
})

test('the previous entry point is private and the migration contains no row mutations', () => {
  assert.match(sql, /rename to fittrack_workout_write_v1/)
  assert.match(sql, /revoke all on function public\.fittrack_workout_write_v1\(uuid,uuid,text,jsonb\)\s+from public, anon, authenticated, service_role/)
  assert.match(sql, /grant execute on function public\.fittrack_workout_write\(uuid,uuid,text,jsonb\) to authenticated/)
  assert.doesNotMatch(sql, /^\s*(insert into|update public\.|delete from|truncate)\b/im)
})
