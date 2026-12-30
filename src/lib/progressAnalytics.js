import { addDays, fromDateKey, getRescheduledWorkoutForDate, getRescheduledWorkoutFromDate, localDateKey, WEEKDAYS, weekDates } from '../data/workoutPlan'

export { workoutDateKey } from './workspaceTimezone'

const weekday = key => WEEKDAYS[(fromDateKey(key).getDay() + 6) % 7]

export function workoutScheduled(state, dateKey) {
  const snapshot = state?.records?.[dateKey]?.scheduledSnapshot
  if (typeof snapshot === 'boolean') return snapshot
  if (!state || getRescheduledWorkoutFromDate(state, dateKey)) return false
  const moved = getRescheduledWorkoutForDate(state, dateKey)
  if (moved) return !!state.plans?.[moved.planDay]
  const day = weekday(dateKey)
  const plan = state.plans?.[day]
  if (!plan) return false
  const events = (state.scheduleHistory?.[day] || []).filter(event => event.date <= dateKey)
    .sort((a, b) => a.date.localeCompare(b.date))
  return events.length ? events.at(-1).scheduled === true : (state.scheduleBaseline?.[day] ?? plan.scheduled) === true
}

export function getDateStatus(state, dateKey, today) {
  if (!state || !today) return 'unscheduled'
  const record = state.records?.[dateKey]
  if (record?.completed) return 'completed'
  if (record) return dateKey < today && record.scheduledSnapshot !== false ? 'missed' : 'pending'
  if (getRescheduledWorkoutFromDate(state, dateKey)) return 'moved'
  if (!workoutScheduled(state, dateKey)) {
    return state.plans?.[weekday(dateKey)] ? 'rest' : 'unscheduled'
  }
  if (dateKey < (state.trackingStartDate || today)) return 'unscheduled'
  return dateKey < today ? 'missed' : 'pending'
}

export function getCalendarDates(year, month) {
  const first = new Date(year, month, 1, 12)
  const offset = (first.getDay() + 6) % 7
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  return Array.from({ length: Math.ceil((offset + daysInMonth) / 7) * 7 }, (_, index) => {
    const day = index - offset + 1
    if (day < 1 || day > daysInMonth) return null
    const date = new Date(year, month, day, 12)
    return { date, key: localDateKey(date), day: weekday(localDateKey(date)) }
  })
}

export function getDateDetails(state, dateKey, today) {
  const date = fromDateKey(dateKey)
  const day = weekday(dateKey)
  const record = state?.records?.[dateKey]
  const moved = state && getRescheduledWorkoutForDate(state, dateKey)
  const plan = record ? record.planSnapshot || null : state?.plans?.[moved?.planDay || day] || null
  const movedFrom = state && getRescheduledWorkoutFromDate(state, dateKey)
  return { date, day: record?.day || moved?.planDay || day, record, plan, movedFrom, status: getDateStatus(state, dateKey, today) }
}

export function getExerciseHistory(state, today) {
  if (!state || !today) return []
  return Object.entries(state.records || {}).filter(([date]) => date <= today)
    .flatMap(([date, record]) => {
      if (!record) return []
      // Only recorded completion snapshots describe what was actually logged.
      return (record.completedExerciseSnapshots || []).map((exercise, index) => ({
        ...exercise, id: date + ':' + exercise.id + ':' + index, date, day: record.day,
      }))
    }).sort((a, b) => b.date.localeCompare(a.date) || String(a.name).localeCompare(String(b.name)))
}

export function workoutAnalytics(state, today) {
  if (!state || !today) return null
  const start = state.trackingStartDate || today
  const week = weekDates(fromDateKey(today))
  const monthStart = today.slice(0, 7) + '-01'
  const weekStart = week[0].key
  const records = state.records || {}
  const completed = Object.entries(records).filter(([date, record]) => date <= today && record?.completed).length
  const totalExercises = Object.entries(records).reduce((total, [date, record]) =>
    date <= today ? total + (record?.completedExerciseSnapshots || []).length : total, 0)
  let missed = 0, missedWeek = 0, streak = 0, longestStreak = 0, run = 0
  let dueThisWeek = 0, completedWeek = 0, dueThisMonth = 0, completedMonth = 0
  // Walk calendar dates at local noon. These are date keys, not instants.
  for (let date = fromDateKey(start), count = 0; localDateKey(date) <= today && count < 20000; date = addDays(date, 1), count++) {
    const key = localDateKey(date)
    if (!workoutScheduled(state, key)) continue
    const done = !!records[key]?.completed
    if (key >= weekStart) { dueThisWeek++; if (done) completedWeek++ }
    if (key >= monthStart) { dueThisMonth++; if (done) completedMonth++ }
    if (done) { run++; longestStreak = Math.max(longestStreak, run) }
    else if (key < today) { missed++; if (key >= weekStart) missedWeek++; run = 0 }
  }
  streak = run
  return { completed, missed, missedWeek, streak, longestStreak, totalExercises, completedWeek, dueThisWeek,
    progress: dueThisWeek ? Math.round(completedWeek / dueThisWeek * 100) : 0,
    completedMonth, dueThisMonth, monthlyProgress: dueThisMonth ? Math.round(completedMonth / dueThisMonth * 100) : 0,
    week: week.map(item => ({ ...item, completed: !!records[item.key]?.completed, scheduled: workoutScheduled(state, item.key) })) }
}
