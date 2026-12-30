import { fromDateKey, getRescheduledWorkoutForDate, getRescheduledWorkoutFromDate, localDateKey, WEEKDAYS } from '../data/workoutPlan'
import { workoutScheduled } from './progressAnalytics'

export function collegeWorkoutView(state, date) {
  if (!state) return null
  const move = getRescheduledWorkoutFromDate(state, date) || getRescheduledWorkoutForDate(state, date)
  const sourceDate = move?.sourceDate || date
  const day = move?.planDay || state.records?.[date]?.day || WEEKDAYS[(fromDateKey(date).getDay() + 6) % 7]
  const plan = state.plans?.[day] || null
  return { move, sourceDate, day, plan, scheduled: !!move || workoutScheduled(state, date),
    recorded: !!(state.records?.[sourceDate] || (move && state.records?.[move.targetDate])) }
}

function validDate(key) {
  return typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key) && localDateKey(fromDateKey(key)) === key
}

// The server remains authoritative. These checks explain common rejections
// before a request and never change the stored move or workout records.
export function collegeMoveError(state, source, target, today) {
  if (!state || !today || !validDate(source) || source < today) return 'Past workout moves cannot be changed.'
  const current = getRescheduledWorkoutFromDate(state, source)
  if (state.records?.[source] || (current && state.records?.[current.targetDate])) return 'A recorded session prevents changing this move.'
  if (target === null) return current ? null : 'This move is no longer available.'
  if (!validDate(target) || target <= source) return 'Choose a date after the original workout.'
  if (state.records?.[target]) return 'The target date has a recorded session.'
  const others = Object.values(state.college?.rescheduledWorkouts || {}).filter(move => move.sourceDate !== source)
  if (others.some(move => [move.sourceDate, move.targetDate].some(date => date === source || date === target))) {
    return 'This move overlaps another reschedule.'
  }
  const natural = { ...state, college: { ...state.college, rescheduledWorkouts: Object.fromEntries(others.map(move => [move.sourceDate, move])) } }
  if (!workoutScheduled(natural, source) || workoutScheduled(natural, target)) return 'Move a scheduled workout to a rest or unscheduled date.'
  if (current?.targetDate === target) return 'Choose a different target date.'
  return null
}

export function collegeMovePayload(source, target, minutes) {
  return target === null ? { date: source, target_date: null }
    : { date: source, target_date: target, ...(minutes == null ? {} : { session_minutes: Number(minutes) }) }
}
