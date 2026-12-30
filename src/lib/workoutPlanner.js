import { WEEKDAYS, getRescheduledWorkoutForDate, getRescheduledWorkoutFromDate, isWorkoutScheduledOnDate } from '../data/workoutPlan'
import { workoutDateKey } from './workspaceTimezone'

// A saved session always uses its own snapshot, even if the plan has changed.
export function plannerDay(state, date, weekday) {
  const movedTo = getRescheduledWorkoutForDate(state, date)
  const movedFrom = getRescheduledWorkoutFromDate(state, date)
  const record = state.records[date]
  const planDay = record?.day || movedTo?.planDay || weekday
  const plan = state.plans[planDay]
  const display = record ? record.planSnapshot : plan
  return { record, planDay, plan, display, movedFrom, movedTo,
    scheduled: record ? record.scheduledSnapshot : isWorkoutScheduledOnDate(state, weekday, date) }
}

export function workspaceToday(timezone, now = new Date()) {
  return workoutDateKey(timezone, now)
}

export function planPayload(day, plan) {
  return { day_of_week: WEEKDAYS.indexOf(day) + 1, title: plan.title, rest_note: plan.restNote || '', exercises: plan.exercises }
}

export function sessionPayload(date, ids, completed = false) {
  return { date, is_completed: completed, exercise_ids: ids }
}
