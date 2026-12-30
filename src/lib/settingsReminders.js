import { getDateStatus } from './progressAnalytics'

export function pendingReminders(state, date, workoutState, workoutDate) {
  const flags = state?.college?.reminders || {}
  const nutrition = state?.nutrition || {}
  const wellness = state?.wellness || {}
  const water = (wellness.waterByDate?.[date] || []).reduce((sum, item) => sum + Number(item.ml || 0), 0)
  const day = new Intl.DateTimeFormat('en', { weekday: 'long' }).format(new Date(date + 'T12:00:00'))
  const items = []
  if (flags.meals && !(nutrition.foodLogsByDate?.[date] || []).length) items.push({ id: 'meals', label: 'Log a meal', to: '/nutrition' })
  if (flags.water && water < Number(nutrition.targets?.waterLitres || 0) * 1000) items.push({ id: 'water', label: 'Check your water intake', to: '/nutrition' })
  if (flags.sleep && Number(wellness.sleepByDate?.[date]?.hours || 0) < Number(nutrition.targets?.sleepMin || 0)) items.push({ id: 'sleep', label: 'Log your sleep', to: '/nutrition' })
  if (flags.workout && workoutDate && workoutState && getDateStatus(workoutState, workoutDate, workoutDate) === 'pending') {
    items.push({ id: 'workout', label: 'Review today’s workout', to: '/workouts' })
  }
  if (flags.collegeEssentials && state?.college?.enabled && state.college.collegeDays?.[day] && !state.college.mealPrepByDate?.[date]?.essentials) {
    items.push({ id: 'collegeEssentials', label: 'Pack college essentials', to: '/college' })
  }
  return items
}
