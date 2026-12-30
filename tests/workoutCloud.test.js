import test from 'node:test'
import assert from 'node:assert/strict'
import { loadWorkoutCloud, mapWorkoutSnapshot, writeWorkoutCloud } from '../src/lib/workoutCloud.js'

const workspaceId = 'workspace-a'
const userId = 'member-a'
const versionA = '00000000-0000-0000-0000-000000000001'
const versionB = '00000000-0000-0000-0000-000000000002'
const fixture = () => ({
  workspaces: [{ id: workspaceId, tracking_started_on: '2024-01-01', workout_version: versionA,
    workout_schedule_timezone: 'Asia/Kolkata' }],
  workout_plans: [{ id: 'p1', workspace_id: workspaceId, client_plan_key: 'monday', day_of_week: 1,
    title: 'Current plan', scheduled: true, schedule_baseline: true, rest_note: '', exercises: [{ id: 'e1', name: 'Current name' }] }],
  workout_sessions: [{ id: 's1', workspace_id: workspaceId, workout_plan_id: 'p1', session_date: '2024-01-01',
    plan_day_of_week: 1, title_snapshot: 'Old plan', scheduled_snapshot: true, is_completed: true,
    completed_at: '2024-01-01T10:00:00.123456+00:00', plan_snapshot: { title: 'Old plan', scheduled: true, exercises: [{ id: 'e1', name: 'Old name', extra: 42 }] } }],
  exercise_completions: [{ id: 'c1', workspace_id: workspaceId, workout_session_id: 's1', client_exercise_key: 'e1',
    exercise_name: 'Historical name', sets: 3, quantity: 10, unit: 'reps', note: '', performance: {}, completed_at: null }],
  workout_schedule_events: [{ id: 'e2', workspace_id: workspaceId, day_of_week: 1, effective_on: '2025-01-01', scheduled: false }],
  workout_reschedules: [{ id: 'r1', workspace_id: workspaceId, source_date: '2024-01-08', target_date: '2024-01-09',
    plan_day_of_week: 1, session_minutes: null, created_at: '2024-01-01T00:00:00Z' }],
})

function mockClient(tables, { user = userId, failTable, onQuery, pageLimit = 1 } = {}) {
  const queries = []
  return {
    queries,
    auth: { getUser: async () => ({ data: { user: { id: user } }, error: null }) },
    from(table) {
      let field, value, columns, start, end, single = false
      const query = {
        select(c) { columns = c; return query },
        eq(f, v) { field = f; value = v; return query },
        order() { return query },
        range(a, b) { start = a; end = b; return query },
        maybeSingle() { single = true; return query },
        abortSignal() { return query },
        then(resolve, reject) {
          queries.push({ table, field, value, columns })
          onQuery?.(table, tables, queries)
          const matches = (tables[table] || []).filter(row => row[field] === value).sort((a, b) => a.id.localeCompare(b.id))
          const data = single ? matches[0] || null : matches.slice(start, Math.min(end + 1, start + pageLimit))
          return Promise.resolve({ data: structuredClone(data), error: table === failTable ? new Error('Denied') : null }).then(resolve, reject)
        },
      }
      return query
    },
  }
}

test('loads scoped, paginated data and preserves historical values', async () => {
  const tables = fixture()
  tables.workout_plans.push({ ...tables.workout_plans[0], id: 'p2', workspace_id: 'other' })
  const client = mockClient(tables)
  const { state, rows } = await loadWorkoutCloud(client, workspaceId, userId)
  assert.equal(state.plans.Monday.title, 'Current plan')
  assert.equal(state.workoutVersion, versionA)
  assert.equal(state.timezone, 'Asia/Kolkata')
  assert.equal(state.trackingStartDate, '2024-01-01')
  assert.equal(client.queries.filter(q => q.table === 'workspaces').length, 2)
  assert.ok(client.queries.filter(q => q.table === 'workspaces').every(q =>
    q.columns.includes('workout_version') && q.columns.includes('workout_schedule_timezone')))
  assert.deepEqual(state.records['2024-01-01'].planSnapshot, tables.workout_sessions[0].plan_snapshot)
  assert.equal(state.records['2024-01-01'].completedAt, '2024-01-01T10:00:00.123456+00:00')
  assert.equal(state.records['2024-01-01'].completedExerciseSnapshots[0].completedAt, null)
  assert.equal(state.records['2024-01-01'].completedExerciseSnapshots[0].name, 'Historical name')
  assert.equal(state.scheduleHistory.Monday[0].scheduled, false)
  assert.equal(state.college.rescheduledWorkouts['2024-01-08'].targetDate, '2024-01-09')
  assert.equal(rows.plans.length, 1)
  assert.ok(client.queries.every(q => q.value === workspaceId && q.field === (q.table === 'workspaces' ? 'id' : 'workspace_id')))
})

test('reads preserve the stored workspace timezone without substituting the default', async () => {
  for (const zone of ['America/New_York', null]) {
    const tables = fixture()
    tables.workspaces[0].workout_schedule_timezone = zone
    const result = await loadWorkoutCloud(mockClient(tables), workspaceId, userId)
    assert.equal(result.state.timezone, zone)
    assert.equal(tables.workspaces[0].workout_schedule_timezone, zone)
  }
})

test('rejects mismatched identity, inaccessible workspace and query errors', async () => {
  await assert.rejects(loadWorkoutCloud(mockClient(fixture(), { user: 'other' }), workspaceId, userId), /sign-in changed/)
  await assert.rejects(loadWorkoutCloud(mockClient(fixture()), 'other', userId), /Workspace access/)
  await assert.rejects(loadWorkoutCloud(mockClient(fixture(), { failTable: 'workout_sessions' }), workspaceId, userId), /Denied/)
})

test('reads every page even when the server caps page size', async () => {
  const tables = fixture()
  tables.workout_plans.push({ ...tables.workout_plans[0], id: 'p2', client_plan_key: 'tuesday', day_of_week: 2 })
  const { state } = await loadWorkoutCloud(mockClient(tables), workspaceId, userId)
  assert.equal(state.plans.Tuesday.id, 'tuesday')
})

test('rejects an identity change during loading', async () => {
  const client = mockClient(fixture())
  let calls = 0
  client.auth.getUser = async () => ({ data: { user: { id: ++calls === 1 ? userId : 'other' } }, error: null })
  await assert.rejects(loadWorkoutCloud(client, workspaceId, userId), /sign-in changed/)
})

test('retries when the version changes and returns only the latest snapshot', async () => {
  let reads = 0
  const client = mockClient(fixture(), { onQuery(table, tables) {
    if (table === 'workspaces' && ++reads === 2) {
      tables.workspaces[0].workout_version = versionB
      tables.workout_plans[0].title = 'Updated plan'
    }
  } })
  const { state } = await loadWorkoutCloud(client, workspaceId, userId)
  assert.equal(reads, 4)
  assert.equal(state.workoutVersion, versionB)
  assert.equal(state.plans.Monday.title, 'Updated plan')
})

test('rejects persistent version changes after the retry limit', async () => {
  let reads = 0
  const client = mockClient(fixture(), { onQuery(table, tables) {
    if (table === 'workspaces') tables.workspaces[0].workout_version = `version-${++reads}`
  } })
  await assert.rejects(loadWorkoutCloud(client, workspaceId, userId), /changed while loading/)
  assert.equal(reads, 4)
})

test('rejects a workspace that disappears or has no version', async () => {
  const missing = fixture()
  missing.workspaces = []
  await assert.rejects(loadWorkoutCloud(mockClient(missing), workspaceId, userId), /Workspace access/)
  const noVersion = fixture()
  noVersion.workspaces[0].workout_version = null
  await assert.rejects(loadWorkoutCloud(mockClient(noVersion), workspaceId, userId), /version is unavailable/)
  let reads = 0
  const removed = mockClient(fixture(), { onQuery(table, tables) {
    if (table === 'workspaces' && ++reads === 2) tables.workspaces = []
  } })
  await assert.rejects(loadWorkoutCloud(removed, workspaceId, userId), /Workspace access/)
})

test('propagates network errors without returning partial data', async () => {
  const client = mockClient(fixture())
  client.from = () => { throw new TypeError('Network unavailable') }
  await assert.rejects(loadWorkoutCloud(client, workspaceId, userId), /Network unavailable/)
  const authFailure = mockClient(fixture())
  authFailure.auth.getUser = async () => ({ data: null, error: new Error('Auth network unavailable') })
  await assert.rejects(loadWorkoutCloud(authFailure, workspaceId, userId), /Auth network unavailable/)
})

test('rejects orphan completions rather than dropping history', () => {
  const rows = { workspace: { tracking_started_on: null }, plans: [], sessions: [],
    completions: fixture().exercise_completions, events: [], reschedules: [] }
  assert.throws(() => mapWorkoutSnapshot(rows), /changed while loading/)
})

test('only the secure RPC is used for supported writes', async () => {
  const calls = []
  const client = { rpc: async (...args) => { calls.push(args); return { data: { status: 'saved' } } } }
  for (const operation of ['plan', 'session', 'reset', 'schedule', 'reschedule']) {
    const payload = { date: '2025-01-01' }
    assert.equal((await writeWorkoutCloud(client, workspaceId, versionA, operation, payload)).status, 'saved')
    assert.deepEqual(calls.at(-1), ['fittrack_workout_write', {
      p_workspace_id: workspaceId, p_expected_version: versionA, p_operation: operation, p_payload: payload,
    }])
  }
  await assert.rejects(writeWorkoutCloud(client, workspaceId, versionA, 'delete', {}), { code: 'WORKOUT_INVALID_OPERATION' })
  await assert.rejects(writeWorkoutCloud(client, workspaceId, '', 'plan', {}), { code: 'WORKOUT_VERSION_REQUIRED' })
  await assert.rejects(writeWorkoutCloud(client, workspaceId, versionA, 'plan', []), { code: 'WORKOUT_INVALID_PAYLOAD' })
  assert.equal(calls.length, 5)
})

test('distinguishes SQL rejection from uncertain transport or malformed responses', async () => {
  const call = rpc => writeWorkoutCloud({ rpc }, workspaceId, versionA, 'plan', {})
  await assert.rejects(call(async () => ({ error: { code: '22023', message: 'Invalid fields' } })),
    { code: '22023', uncertain: false })
  await assert.rejects(call(async () => { throw Object.assign(new Error('Broken pipe'), { code: 'EPIPE' }) }),
    { code: 'WORKOUT_SAVE_UNCERTAIN', uncertain: true })
  await assert.rejects(call(async () => ({ data: null })), { code: 'WORKOUT_SAVE_UNCERTAIN', uncertain: true })
})
