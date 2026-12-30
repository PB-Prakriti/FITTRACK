// Read-only adapter for the versioned workout schema. No storage or write calls.
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const WRITE_OPERATIONS = new Set(['plan', 'session', 'reset', 'schedule', 'reschedule'])

export class WorkoutWriteError extends Error {
  constructor(message, code, { uncertain = false, cause } = {}) {
    super(message, { cause })
    this.name = 'WorkoutWriteError'
    this.code = code
    this.uncertain = uncertain
  }
}

function writeFailure(error) {
  // PostgreSQL and PostgREST errors indicate a rejected request. Transport
  // failures may arrive after the transaction has committed.
  const code = String(error?.code || '')
  const rejected = /^(22|23|28|2D|40|42|44|53|54|55|P0)[0-9A-Z]{3}$/.test(code) || /^PGRST[23]\d\d$/.test(code)
  return new WorkoutWriteError(
    rejected ? `Workout save was rejected: ${error.message || code}`
      : 'The save result is uncertain. Refresh and review the latest workout data.',
    rejected ? code : 'WORKOUT_SAVE_UNCERTAIN',
    { uncertain: !rejected, cause: error },
  )
}

// The only workout write path. The caller must supply the version that
// belonged to the displayed data or draft when editing began.
export async function writeWorkoutCloud(client, workspaceId, expectedVersion, operation, payload) {
  if (!client || !workspaceId || typeof expectedVersion !== 'string' || !expectedVersion) {
    throw new WorkoutWriteError('A workspace and its workout version are required.', 'WORKOUT_VERSION_REQUIRED')
  }
  if (!WRITE_OPERATIONS.has(operation)) {
    throw new WorkoutWriteError('Unsupported workout operation.', 'WORKOUT_INVALID_OPERATION')
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new WorkoutWriteError('A workout operation payload is required.', 'WORKOUT_INVALID_PAYLOAD')
  }
  let response
  try {
    response = await client.rpc('fittrack_workout_write', {
      p_workspace_id: workspaceId, p_expected_version: expectedVersion,
      p_operation: operation, p_payload: payload,
    })
  } catch (error) {
    throw writeFailure(error)
  }
  if (response?.error) throw writeFailure(response.error)
  if (!['saved', 'conflict', 'not_found'].includes(response?.data?.status)) {
    throw new WorkoutWriteError('The save result is uncertain. Refresh and review the latest workout data.',
      'WORKOUT_SAVE_UNCERTAIN', { uncertain: true })
  }
  return response.data
}

const TABLES = {
  plans: ['workout_plans', 'id,workspace_id,client_plan_key,day_of_week,title,scheduled,schedule_baseline,rest_note,exercises'],
  sessions: ['workout_sessions', 'id,workspace_id,workout_plan_id,session_date,plan_day_of_week,title_snapshot,scheduled_snapshot,is_completed,completed_at,plan_snapshot'],
  completions: ['exercise_completions', 'id,workspace_id,workout_session_id,client_exercise_key,exercise_name,sets,quantity,unit,note,performance,completed_at'],
  events: ['workout_schedule_events', 'id,workspace_id,day_of_week,effective_on,scheduled'],
  reschedules: ['workout_reschedules', 'id,workspace_id,source_date,target_date,plan_day_of_week,session_minutes,created_at'],
}

function dayName(number) {
  if (!Number.isInteger(number) || !DAYS[number - 1]) throw new Error('Invalid workout weekday.')
  return DAYS[number - 1]
}

class ChangedDuringReadError extends Error {
  constructor() { super('Workout data changed while loading. Refresh to try again.') }
}

function withSignal(query, signal) {
  return signal ? query.abortSignal(signal) : query
}

async function readTable(client, workspaceId, table, columns, signal) {
  const rows = []
  const ids = new Set()
  // Supabase may cap a page below 1000. Continue until an empty page.
  for (;;) {
    const query = client.from(table).select(columns).eq('workspace_id', workspaceId)
      .order('id').range(rows.length, rows.length + 999)
    const { data, error } = await withSignal(query, signal)
    if (error) throw error
    if (!Array.isArray(data)) throw new Error('Invalid workout response.')
    if (!data.length) return rows
    for (const row of data) {
      if (row.workspace_id !== workspaceId || !row.id || ids.has(row.id)) {
        throw new ChangedDuringReadError()
      }
      ids.add(row.id)
      rows.push(row)
    }
  }
}

async function readWorkspace(client, workspaceId, signal) {
  const query = client.from('workspaces')
    .select('id,tracking_started_on,workout_version,workout_schedule_timezone')
    .eq('id', workspaceId).maybeSingle()
  const { data, error } = await withSignal(query, signal)
  if (error) throw error
  if (data?.id !== workspaceId) throw new Error('Workspace access is unavailable.')
  if (typeof data.workout_version !== 'string' || !data.workout_version) {
    throw new Error('The workspace workout version is unavailable.')
  }
  return data
}

async function readTables(client, workspaceId, signal) {
  const tables = await Promise.all(
    Object.values(TABLES).map(([table, columns]) => readTable(client, workspaceId, table, columns, signal)),
  )
  return Object.fromEntries(Object.keys(TABLES).map((key, index) => [key, tables[index]]))
}

export function mapWorkoutSnapshot(rows) {
  const plans = {}, scheduleBaseline = {}, scheduleHistory = {}, records = {}, rescheduledWorkouts = {}
  const sessionIds = new Set(rows.sessions.map(session => session.id))
  const completionsBySession = new Map()
  for (const completion of rows.completions) {
    if (!sessionIds.has(completion.workout_session_id)) throw new Error('Workout data changed while loading. Refresh to try again.')
    const list = completionsBySession.get(completion.workout_session_id) || []
    list.push(completion)
    completionsBySession.set(completion.workout_session_id, list)
  }
  for (const row of rows.plans) {
    const day = dayName(row.day_of_week)
    plans[day] = { id: row.client_plan_key, title: row.title, scheduled: row.scheduled, restNote: row.rest_note, exercises: row.exercises }
    scheduleBaseline[day] = row.schedule_baseline
    scheduleHistory[day] = []
  }
  for (const row of rows.events) {
    const day = dayName(row.day_of_week)
    if (!scheduleHistory[day]) throw new Error('Workout schedule has no matching plan.')
    scheduleHistory[day].push({ date: row.effective_on, scheduled: row.scheduled })
  }
  for (const events of Object.values(scheduleHistory)) events.sort((a, b) => a.date.localeCompare(b.date))
  for (const row of rows.sessions) {
    const completions = completionsBySession.get(row.id) || []
    records[row.session_date] = {
      date: row.session_date, day: dayName(row.plan_day_of_week), scheduledSnapshot: row.scheduled_snapshot,
      planSnapshot: row.plan_snapshot, completed: row.is_completed, completedAt: row.completed_at,
      completedExerciseIds: completions.map(item => item.client_exercise_key),
      completedExerciseSnapshots: completions.map(item => ({
        id: item.client_exercise_key, name: item.exercise_name, sets: item.sets, quantity: item.quantity,
        unit: item.unit, note: item.note, performance: item.performance, completedAt: item.completed_at,
      })),
    }
  }
  for (const row of rows.reschedules) {
    rescheduledWorkouts[row.source_date] = {
      sourceDate: row.source_date, targetDate: row.target_date, planDay: dayName(row.plan_day_of_week),
      sessionMinutes: row.session_minutes, createdAt: row.created_at,
    }
  }
  return { plans, scheduleBaseline, scheduleHistory, records, trackingStartDate: rows.workspace.tracking_started_on,
    workoutVersion: rows.workspace.workout_version, timezone: rows.workspace.workout_schedule_timezone,
    college: { rescheduledWorkouts } }
}

// The workspace token changes with every workout write. Bracket the paginated
// reads with that token so a mixed snapshot is never returned after a change.
export async function loadWorkoutCloud(client, workspaceId, userId, { signal } = {}) {
  if (!client || !workspaceId || !userId) throw new Error('Sign in and select a workspace first.')
  const { data: authData, error: authError } = await client.auth.getUser()
  if (authError) throw authError
  if (authData?.user?.id !== userId) throw new Error('Your sign-in changed. Refresh your workspace.')
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const first = await readWorkspace(client, workspaceId, signal)
    let tables
    try {
      tables = await readTables(client, workspaceId, signal)
    } catch (error) {
      // Pagination can encounter duplicate rows during a concurrent change.
      // Retry that case only if the workspace token actually changed.
      if (!(error instanceof ChangedDuringReadError)) throw error
      const latest = await readWorkspace(client, workspaceId, signal)
      if (first.workout_version !== latest.workout_version) continue
      throw error
    }
    const latest = await readWorkspace(client, workspaceId, signal)
    if (first.workout_version === latest.workout_version) {
      const { data: latestAuth, error } = await client.auth.getUser()
      if (error) throw error
      if (latestAuth?.user?.id !== userId) throw new Error('Your sign-in changed. Refresh your workspace.')
      const rows = { workspace: latest, ...tables }
      return { state: mapWorkoutSnapshot(rows), rows }
    }
  }
  throw new Error('Workouts changed while loading. Refresh to try again.')
}
