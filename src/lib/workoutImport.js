import { WEEKDAYS } from '../data/workoutPlan'
import { parseWorkoutBackup } from './workoutBackup'

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

function assertDateKey(value, label) {
  if (typeof value !== 'string' || !DATE_KEY.test(value)) throw new Error(`${label} must use a local YYYY-MM-DD date.`)
  const [year, month, day] = value.split('-').map(Number)
  const check = new Date(Date.UTC(year, month - 1, day))
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new Error(`${label} is not a valid calendar date.`)
  }
  return value
}

function weekdayNumber(day, label) {
  const index = WEEKDAYS.indexOf(day)
  if (index < 0) throw new Error(`${label} has an invalid workout day.`)
  return index + 1
}

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`)
  return value
}

function list(value, label) {
  if (!Array.isArray(value)) throw new Error(`${label} must be a list.`)
  return value
}

function clientKey(value, fallback, label) {
  const key = typeof value === 'string' ? value.trim() : ''
  const result = key || fallback
  if (typeof result !== 'string' || !result.length || result.length > 512) throw new Error(`${label} has an invalid local ID.`)
  return result
}

function booleanValue(value, label) {
  if (typeof value !== 'boolean') throw new Error(`${label} must be true or false.`)
  return value
}

function finiteNumber(value, label, { nullable = false, min = 0 } = {}) {
  if (value == null && nullable) return null
  const number = Number(value)
  if (!Number.isFinite(number) || number < min) throw new Error(`${label} must be a valid number.`)
  return number
}

function nullableTimestamp(value, label) {
  if (value == null) return null
  if (typeof value !== 'string' || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error(`${label} must be a valid timestamp with a timezone or null.`)
  }
  return value
}

export function buildWorkoutImportPayload(backupText) {
  const backup = parseWorkoutBackup(backupText)
  const data = backup.data
  const plansByDay = object(data.plans, 'Workout plans')
  const records = object(data.records, 'Workout sessions')
  const baseline = data.scheduleBaseline && typeof data.scheduleBaseline === 'object' ? data.scheduleBaseline : {}
  const history = data.scheduleHistory && typeof data.scheduleHistory === 'object' ? data.scheduleHistory : {}

  const plans = WEEKDAYS.map(day => {
    const plan = object(plansByDay[day], `${day} plan`)
    const exercises = list(plan.exercises, `${day} exercises`)
    for (const [index, exercise] of exercises.entries()) {
      object(exercise, `${day} exercise ${index + 1}`)
      clientKey(exercise.id, '', `${day} exercise ${index + 1}`)
    }
    return {
      client_plan_key: clientKey(plan.id, `fittrack:weekday:${day.toLowerCase()}`, `${day} plan`),
      day_of_week: weekdayNumber(day, day),
      title: String(plan.title ?? ''),
      scheduled: booleanValue(plan.scheduled, `${day} scheduled status`),
      schedule_baseline: baseline[day] === undefined ? booleanValue(plan.scheduled, `${day} scheduled status`) : booleanValue(baseline[day], `${day} schedule baseline`),
      rest_note: String(plan.restNote ?? ''),
      exercises,
    }
  })

  const scheduleEvents = []
  const scheduleEventKeys = new Set()
  for (const day of WEEKDAYS) {
    const events = history[day] === undefined ? [] : list(history[day], `${day} schedule history`)
    for (const event of events) {
      object(event, `${day} schedule event`)
      const effectiveOn = assertDateKey(event.date, `${day} schedule event date`)
      const eventKey = `${day}:${effectiveOn}`
      if (scheduleEventKeys.has(eventKey)) throw new Error(`The backup contains duplicate schedule events for ${eventKey}.`)
      scheduleEventKeys.add(eventKey)
      scheduleEvents.push({
        day_of_week: weekdayNumber(day, day),
        effective_on: effectiveOn,
        scheduled: booleanValue(event.scheduled, `${day} schedule event status`),
      })
    }
  }

  const rescheduleMap = data.college?.rescheduledWorkouts || {}
  object(rescheduleMap, 'Workout reschedules')
  const rescheduleTargets = new Set()
  const reschedules = Object.entries(rescheduleMap).map(([sourceKey, value]) => {
    const item = object(value, 'Workout reschedule')
    const sourceDate = assertDateKey(item.sourceDate || sourceKey, 'Reschedule source date')
    const targetDate = assertDateKey(item.targetDate, 'Reschedule target date')
    if (sourceDate === targetDate || rescheduleTargets.has(targetDate)) throw new Error(`The backup contains a conflicting reschedule for ${targetDate}.`)
    rescheduleTargets.add(targetDate)
    const planDay = item.planDay || WEEKDAYS[(new Date(`${sourceDate}T12:00:00`).getDay() + 6) % 7]
    return {
      source_date: sourceDate,
      target_date: targetDate,
      plan_day_of_week: weekdayNumber(planDay, 'Reschedule plan day'),
      session_minutes: item.sessionMinutes == null ? null : finiteNumber(item.sessionMinutes, 'Rescheduled workout duration', { min: 1 }),
      created_at: nullableTimestamp(item.createdAt, 'Reschedule creation time'),
    }
  })

  const sessions = Object.entries(records).map(([dateKey, rawRecord]) => {
    const record = object(rawRecord, `Workout record ${dateKey}`)
    const sessionDate = assertDateKey(dateKey, 'Workout session date')
    const day = record.day
    weekdayNumber(day, `Workout on ${sessionDate}`)
    const planSnapshot = object(record.planSnapshot, `Plan snapshot for ${sessionDate}`)
    const snapshotExercises = list(planSnapshot.exercises, `Plan snapshot exercises for ${sessionDate}`)
    if (typeof planSnapshot.title !== 'string') throw new Error(`Workout on ${sessionDate} has no saved historical title.`)
    const completedIds = [...new Set(list(record.completedExerciseIds || [], `Checked exercise IDs for ${sessionDate}`).map(id => clientKey(id, '', `Checked exercise in ${sessionDate}`)))]
    const completedSnapshots = Array.isArray(record.completedExerciseSnapshots)
      ? record.completedExerciseSnapshots
      : snapshotExercises.filter(exercise => completedIds.includes(exercise.id))
    const byId = new Map(completedSnapshots.map(item => [item?.id, item]))
    const completedExercises = completedIds.map(id => {
      const exercise = byId.get(id)
      if (!exercise) throw new Error(`The checked exercise ${id} on ${sessionDate} has no saved historical snapshot.`)
      return {
        client_exercise_key: id,
        exercise_name: typeof exercise.name === 'string' ? exercise.name : '',
        sets: exercise.sets == null ? null : finiteNumber(exercise.sets, `Sets for ${id}`, { min: 0 }),
        quantity: exercise.quantity == null ? null : finiteNumber(exercise.quantity, `Amount for ${id}`, { min: 0 }),
        unit: String(exercise.unit || 'reps'),
        note: String(exercise.note || ''),
        performance: exercise.performance && typeof exercise.performance === 'object' && !Array.isArray(exercise.performance) ? exercise.performance : {},
      }
    })
    if (record.date && record.date !== sessionDate) throw new Error(`Workout record date ${record.date} does not match its LocalStorage key ${sessionDate}.`)
    const scheduledSnapshot = booleanValue(record.scheduledSnapshot, `Scheduled-day status for ${sessionDate}`)
    const historicalScheduled = booleanValue(planSnapshot.scheduled, `Historical scheduled-day status for ${sessionDate}`)
    if (scheduledSnapshot !== historicalScheduled) {
      throw new Error(`Workout on ${sessionDate} has a scheduled status that does not match its historical plan snapshot.`)
    }
    booleanValue(record.completed, `Completion status for ${sessionDate}`)
    const completedAt = nullableTimestamp(record.completedAt, `Workout completion time for ${sessionDate}`)
    return {
      session_date: sessionDate,
      plan_day_of_week: weekdayNumber(day, `Workout on ${sessionDate}`),
      title_snapshot: String(planSnapshot.title ?? ''),
      scheduled_snapshot: record.scheduledSnapshot,
      is_completed: record.completed,
      completed_at: completedAt,
      plan_snapshot: planSnapshot,
      completed_exercises: completedExercises,
    }
  }).sort((left, right) => left.session_date.localeCompare(right.session_date))

  for (const session of sessions) {
    const matchingPlan = plans.find(plan => plan.day_of_week === session.plan_day_of_week)
    if (!matchingPlan) throw new Error(`Workout on ${session.session_date} does not match a saved weekday plan.`)
  }

  const trackingStartDate = data.trackingStartDate ? assertDateKey(data.trackingStartDate, 'Tracking start date') : null
  return {
    format: 'fittrack-workout-import',
    payload_version: 1,
    source_storage_key: 'fittrack.workouts.v1',
    source_version: Number.isInteger(data.version) ? data.version : null,
    tracking_started_on: trackingStartDate,
    plans,
    schedule_events: scheduleEvents,
    reschedules,
    sessions,
  }
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  return JSON.stringify(value)
}

async function fetchChunks(makeQuery, values) {
  const unique = [...new Set(values)]
  const rows = []
  for (let index = 0; index < unique.length; index += 100) {
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await makeQuery(unique.slice(index, index + 100)).range(offset, offset + 999)
      if (error) throw error
      rows.push(...(data || []))
      if (!data || data.length < 1000) break
    }
  }
  return rows
}

function sameTimestamp(left, right) {
  if (left == null || right == null) return left == null && right == null
  const leftTime = Date.parse(left)
  const rightTime = Date.parse(right)
  return Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime === rightTime
}

function sameNullableNumber(left, right) {
  if (left == null || right == null) return left == null && right == null
  const leftNumber = Number(left)
  const rightNumber = Number(right)
  return Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && leftNumber === rightNumber
}

export async function verifyWorkoutImport(supabase, workspaceId, payload) {
  const { data: workspace, error: workspaceError } = await supabase.from('workspaces')
    .select('tracking_started_on').eq('id', workspaceId).maybeSingle()
  if (workspaceError) throw workspaceError
  const missingWorkspaceDate = payload.tracking_started_on != null && workspace?.tracking_started_on !== payload.tracking_started_on
    ? [payload.tracking_started_on]
    : []

  const planKeys = payload.plans.map(plan => plan.client_plan_key)
  const planRows = await fetchChunks(keys => supabase.from('workout_plans')
    .select('client_plan_key,day_of_week,title,scheduled,schedule_baseline,rest_note,exercises')
    .eq('workspace_id', workspaceId).in('client_plan_key', keys), planKeys)
  const planByKey = new Map(planRows.map(row => [row.client_plan_key, row]))
  const missingPlans = payload.plans.filter(plan => {
    const row = planByKey.get(plan.client_plan_key)
    return !row || row.day_of_week !== plan.day_of_week || row.title !== plan.title || row.scheduled !== plan.scheduled || row.schedule_baseline !== plan.schedule_baseline || row.rest_note !== plan.rest_note || canonical(row.exercises) !== canonical(plan.exercises)
  }).map(plan => plan.client_plan_key)

  const eventDates = payload.schedule_events.map(item => item.effective_on)
  const eventRows = await fetchChunks(dates => supabase.from('workout_schedule_events')
    .select('day_of_week,effective_on,scheduled').eq('workspace_id', workspaceId).in('effective_on', dates), eventDates)
  const eventKeys = new Set(eventRows.map(row => `${row.day_of_week}:${row.effective_on}`))
  const missingEvents = payload.schedule_events.filter(item => !eventKeys.has(`${item.day_of_week}:${item.effective_on}`) || !eventRows.some(row => row.day_of_week === item.day_of_week && row.effective_on === item.effective_on && row.scheduled === item.scheduled)).map(item => `${item.day_of_week}:${item.effective_on}`)

  const sourceDates = payload.reschedules.map(item => item.source_date)
  const rescheduleRows = await fetchChunks(dates => supabase.from('workout_reschedules')
    .select('source_date,target_date,plan_day_of_week,session_minutes').eq('workspace_id', workspaceId).in('source_date', dates), sourceDates)
  const rescheduleBySource = new Map(rescheduleRows.map(row => [row.source_date, row]))
  const missingReschedules = payload.reschedules.filter(item => {
    const row = rescheduleBySource.get(item.source_date)
    return !row || row.target_date !== item.target_date || row.plan_day_of_week !== item.plan_day_of_week || !sameNullableNumber(row.session_minutes, item.session_minutes)
  }).map(item => item.source_date)

  const sessionDates = payload.sessions.map(item => item.session_date)
  const sessionRows = await fetchChunks(dates => supabase.from('workout_sessions')
    .select('id,session_date,plan_day_of_week,title_snapshot,scheduled_snapshot,is_completed,completed_at,plan_snapshot')
    .eq('workspace_id', workspaceId).in('session_date', dates), sessionDates)
  const sessionByDate = new Map(sessionRows.map(row => [row.session_date, row]))
  const missingSessions = payload.sessions.filter(item => {
    const row = sessionByDate.get(item.session_date)
    return !row || row.plan_day_of_week !== item.plan_day_of_week || row.title_snapshot !== item.title_snapshot || row.scheduled_snapshot !== item.scheduled_snapshot || row.is_completed !== item.is_completed || !sameTimestamp(row.completed_at, item.completed_at) || canonical(row.plan_snapshot) !== canonical(item.plan_snapshot)
  }).map(item => item.session_date)

  const sessionIds = payload.sessions.map(item => sessionByDate.get(item.session_date)?.id).filter(Boolean)
  const completionRows = await fetchChunks(ids => supabase.from('exercise_completions')
    .select('workout_session_id,client_exercise_key,exercise_name,sets,quantity,unit,note,performance')
    .eq('workspace_id', workspaceId).in('workout_session_id', ids), sessionIds)
  const completionByKey = new Map(completionRows.map(row => [`${row.workout_session_id}:${row.client_exercise_key}`, row]))
  const missingCompletions = []
  for (const session of payload.sessions) {
    const sessionId = sessionByDate.get(session.session_date)?.id
    for (const exercise of session.completed_exercises) {
      const row = sessionId ? completionByKey.get(`${sessionId}:${exercise.client_exercise_key}`) : null
      if (!row || row.exercise_name !== exercise.exercise_name || !sameNullableNumber(row.sets, exercise.sets) || !sameNullableNumber(row.quantity, exercise.quantity) || row.unit !== exercise.unit || row.note !== exercise.note || canonical(row.performance) !== canonical(exercise.performance)) {
        missingCompletions.push(`${session.session_date}:${exercise.client_exercise_key}`)
      }
    }
  }

  const missing = {
    workspace_tracking_started_on: missingWorkspaceDate,
    plans: missingPlans,
    schedule_events: missingEvents,
    reschedules: missingReschedules,
    sessions: missingSessions,
    exercise_completions: missingCompletions,
  }
  const verified = Object.values(missing).every(items => items.length === 0)
  return { verified, missing }
}
