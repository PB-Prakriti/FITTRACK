import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isWorkoutTimezone, workoutDateKey } from '../src/lib/workspaceTimezone.js'

const sql = readFileSync(new URL('../supabase/migrations/006_trusted_workspace_timezone.sql', import.meta.url), 'utf8')

test('named workspace zones determine calendar dates independently of the browser', () => {
  const instant = new Date('2026-12-29T20:00:00Z')
  assert.equal(workoutDateKey('Asia/Kolkata', instant), '2026-12-30')
  assert.equal(workoutDateKey('America/New_York', instant), '2026-12-29')
  assert.equal(workoutDateKey('UTC', instant), '2026-12-29')
})

test('missing, invalid and offset-only zones never fall back to the browser', () => {
  for (const zone of [null, undefined, '', 'Invalid/Zone', '+05:30', 'posix/Asia/Kolkata', 'localtime']) {
    assert.equal(isWorkoutTimezone(zone), false)
    assert.equal(workoutDateKey(zone), null)
  }
})

test('migration defaults future inserts and preserves existing workspace values', () => {
  assert.match(sql, /alter column workout_schedule_timezone set default 'Asia\/Kolkata'/)
  assert.match(sql, /before insert or update of workout_schedule_timezone/)
  assert.doesNotMatch(sql, /^\s*(?:update public\.workspaces|insert into public\.workspaces|delete from public\.workspaces|truncate)\b/im)
  assert.match(sql, /from pg_catalog\.pg_timezone_names where name = new\.workout_schedule_timezone/)
})

test('migration restricts API access to trusted fields and validates operator changes', () => {
  assert.match(sql, /Only a trusted operator may change the workspace timezone/)
  assert.match(sql, /revoke insert \(workout_schedule_timezone, workout_version\), update \(workout_schedule_timezone, workout_version\)/)
  assert.match(sql, /has_column_privilege\('authenticated', 'public.workspaces', 'workout_schedule_timezone', 'INSERT,UPDATE'\)/)
  assert.match(sql, /security invoker set search_path = pg_catalog/)
})
