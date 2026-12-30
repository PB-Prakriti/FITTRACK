import { DEFAULT_COLLEGE, DEFAULT_GOALS, DEFAULT_NUTRITION_TARGETS } from './wellnessDefaults.js'

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

const exercise = (id, name, sets, quantity, unit = 'reps', note = '') => ({ id, name, sets, quantity, unit, note })

export const DEFAULT_PLAN = {
  Monday: { title: 'Chest + Triceps', scheduled: true, restNote: '', exercises: [
    exercise('mon-pushups', 'Standard push-ups', 3, 15), exercise('mon-wide', 'Wide push-ups', 3, 10),
    exercise('mon-diamond', 'Diamond push-ups', 3, 8), exercise('mon-pike', 'Pike push-ups', 3, 10),
    exercise('mon-triceps', 'Brick overhead triceps extension', 3, 12),
  ] },
  Tuesday: { title: 'Back + Biceps', scheduled: true, restNote: '', exercises: [
    exercise('tue-rows', 'Bent-over brick rows', 4, 12), exercise('tue-single', 'Single-arm brick rows', 3, 12),
    exercise('tue-curls', 'Brick bicep curls', 3, 12), exercise('tue-hammer', 'Hammer curls', 3, 12),
    exercise('tue-superman', 'Superman hold', 3, 30, 'sec'),
  ] },
  Wednesday: { title: 'Legs + Abs', scheduled: true, restNote: '', exercises: [
    exercise('wed-squats', 'Squats', 4, 15), exercise('wed-lunges', 'Reverse lunges', 3, 12),
    exercise('wed-goblet', 'Brick goblet squats', 3, 12), exercise('wed-calves', 'Calf raises', 4, 20),
    exercise('wed-raises', 'Leg raises', 3, 12), exercise('wed-plank', 'Plank', 3, 45, 'sec'),
  ] },
  Thursday: { title: 'Shoulders + Arms', scheduled: true, restNote: '', exercises: [
    exercise('thu-pike', 'Pike push-ups', 3, 10), exercise('thu-press', 'Brick shoulder press', 3, 12),
    exercise('thu-lateral', 'Lateral raises', 3, 12), exercise('thu-curls', 'Bicep curls', 3, 12),
    exercise('thu-diamond', 'Diamond push-ups', 3, 8),
  ] },
  Friday: { title: 'Full Body + Core', scheduled: true, restNote: '', exercises: [
    exercise('fri-pushups', 'Push-ups', 3, 15), exercise('fri-squats', 'Squats', 3, 20),
    exercise('fri-rows', 'Brick rows', 3, 12), exercise('fri-climbers', 'Mountain climbers', 3, 30, 'sec'),
    exercise('fri-bicycle', 'Bicycle crunches', 3, 20), exercise('fri-plank', 'Plank', 3, 45, 'sec'),
  ] },
  Saturday: { title: 'Active Recovery', scheduled: true, restNote: '', exercises: [
    exercise('sat-walk', 'Walking', 1, 25, 'min', '20-30 minutes'),
    exercise('sat-stretch', 'Full-body stretching', 1, 10, 'min'),
  ] },
  Sunday: { title: 'Rest + Recovery', scheduled: false, restNote: 'Complete muscle recovery.', exercises: [] },
}

export const STORAGE_KEY = 'fittrack.workouts.v1'
export function personalStorageKey(userId) {
  if (typeof userId !== 'string' || !userId) throw new Error('Sign in to access personal data.')
  return `fittrack.personal.v2:${encodeURIComponent(userId)}`
}
export const BACKUP_FORMAT_VERSION = 1
let storageReadError = null
export function getWorkoutStorageError() { return storageReadError }
export function getRawWorkoutStorage(userId) { return localStorage.getItem(personalStorageKey(userId)) }
export const localDateKey = (date = new Date()) => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}
export const fromDateKey = key => {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day, 12)
}
export const addDays = (date, count) => {
  const next = new Date(date)
  next.setDate(next.getDate() + count)
  return next
}
export function weekDates(date = new Date()) {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12)
  const weekdayIndex = (monday.getDay() + 6) % 7
  monday.setDate(monday.getDate() - weekdayIndex)
  return WEEKDAYS.map((day, index) => ({ day, date: addDays(monday, index), key: localDateKey(addDays(monday, index)) }))
}
function scheduledAt(day, dateKey, baseline, history) {
  let scheduled = baseline?.[day] ?? DEFAULT_PLAN[day]?.scheduled ?? false
  const events = [...(history?.[day] || [])].filter(event => event.date <= dateKey).sort((left, right) => left.date.localeCompare(right.date))
  if (events.length) scheduled = events[events.length - 1].scheduled
  return !!scheduled
}

export function isScheduledOnDate(state, day, dateKey) {
  return scheduledAt(day, dateKey, state.scheduleBaseline, state.scheduleHistory)
}

export function getRescheduledWorkoutForDate(state, dateKey) {
  return Object.values(state.college?.rescheduledWorkouts || {}).find(item => item.targetDate === dateKey) || null
}

export function getRescheduledWorkoutFromDate(state, dateKey) {
  return state.college?.rescheduledWorkouts?.[dateKey] || null
}

export function isRescheduledSourceDate(state, dateKey) {
  return Object.values(state.college?.rescheduledWorkouts || {}).some(item => item.sourceDate === dateKey && item.targetDate > dateKey)
}

export function isWorkoutScheduledOnDate(state, day, dateKey) {
  if (isRescheduledSourceDate(state, dateKey)) return false
  return isScheduledOnDate(state, day, dateKey) || !!getRescheduledWorkoutForDate(state, dateKey)
}

export function snapshotPlan(plan) {
  return { title: plan.title, scheduled: !!plan.scheduled, restNote: plan.restNote || '', exercises: plan.exercises.map(item => ({ ...item })) }
}

// Reject damaged personal collections before rendering or restoring them.
export function validatePersonalData(data) {
  const object = value => !!value && typeof value === 'object' && !Array.isArray(value)
  const rows = (value, label) => {
    if (!Array.isArray(value) || value.some(row => !object(row))) throw new Error(`Invalid ${label} records.`)
  }
  const datedRows = (value, label) => {
    if (!object(value)) throw new Error(`Invalid ${label} data.`)
    for (const list of Object.values(value)) rows(list, label)
  }
  if (data.weights !== undefined) {
    rows(data.weights, 'weight')
    for (const entry of data.weights) {
      if (typeof entry.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date) || !Number.isFinite(Number(entry.weight))) throw new Error('Invalid weight entry.')
    }
  }
  if (data.goals !== undefined) {
    rows(data.goals, 'goal')
    for (const goal of data.goals) if (goal.progressNotes !== undefined) rows(goal.progressNotes, 'goal note')
  }
  if (data.nutrition?.foodLogsByDate !== undefined) datedRows(data.nutrition.foodLogsByDate, 'food log')
  if (data.wellness?.waterByDate !== undefined) datedRows(data.wellness.waterByDate, 'water log')
  if (data.college?.dailySchedulesByDate !== undefined) datedRows(data.college.dailySchedulesByDate, 'daily schedule')
  for (const [section, fields] of Object.entries({ wellness: ['sleepByDate', 'recoveryByDate'], college: ['activityDoneByDate', 'mealPrepByDate'] })) {
    for (const field of fields) {
      const value = data[section]?.[field]
      if (value !== undefined && (!object(value) || Object.values(value).some(item => !object(item)))) throw new Error(`Invalid ${field} data.`)
    }
  }
}

export function readWorkoutState(userId, rawValue) {
  const key = personalStorageKey(userId)
  storageReadError = null
  const today = localDateKey()
  const emptyPlans = structuredClone(DEFAULT_PLAN)
  let saved
  try {
    saved = arguments.length > 1 ? rawValue : localStorage.getItem(key)
  } catch (error) {
    storageReadError = { message: error?.message || 'FITTRACK could not read local storage.', raw: null }
    return createDefaultState(today, emptyPlans)
  }
  if (saved === null) {
    storageReadError = null
    return createDefaultState(today, emptyPlans)
  }
  try {
    const parsed = JSON.parse(saved)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('The stored FITTRACK record must be a JSON object.')
    validatePersonalData(parsed)
    for (const key of ['plans', 'records', 'scheduleBaseline', 'scheduleHistory', 'nutrition', 'wellness', 'college']) {
      if (parsed[key] !== undefined && (!parsed[key] || typeof parsed[key] !== 'object' || Array.isArray(parsed[key]))) throw new Error(`Stored FITTRACK field “${key}” has an invalid structure.`)
    }
    if (parsed.weights !== undefined && !Array.isArray(parsed.weights)) throw new Error('Stored FITTRACK weight history is not a list.')
    if (parsed.goals !== undefined && !Array.isArray(parsed.goals)) throw new Error('Stored FITTRACK goals are not a list.')
    for (const day of WEEKDAYS) if (parsed.plans && Object.prototype.hasOwnProperty.call(parsed.plans, day) && (!parsed.plans[day] || typeof parsed.plans[day] !== 'object' || Array.isArray(parsed.plans[day]) || !Array.isArray(parsed.plans[day].exercises))) throw new Error(`Stored ${day} workout plan is invalid.`)
    for (const [section, fields] of Object.entries({ nutrition: ['targets', 'foodLogsByDate'], wellness: ['waterByDate', 'sleepByDate', 'recoveryByDate'], college: ['collegeDays', 'timetable', 'dailyTemplate', 'dailySchedulesByDate', 'activityDoneByDate', 'mealSuggestions', 'mealPrepByDate', 'reminders', 'rescheduledWorkouts'] })) {
      for (const field of fields) if (parsed[section]?.[field] !== undefined && parsed[section][field] !== null && typeof parsed[section][field] !== 'object') throw new Error(`Stored FITTRACK field “${section}.${field}” has an invalid structure.`)
    }
    storageReadError = null
    const plans = { ...(parsed.plans || {}), ...Object.fromEntries(WEEKDAYS.map(day => [day, { ...structuredClone(DEFAULT_PLAN[day]), ...(parsed.plans?.[day] || {}) }])) }
    const records = parsed.records && typeof parsed.records === 'object' ? { ...parsed.records } : {}
    const scheduleBaseline = parsed.scheduleBaseline || Object.fromEntries(WEEKDAYS.map(day => [day, !!plans[day].scheduled]))
    const scheduleHistory = parsed.scheduleHistory && typeof parsed.scheduleHistory === 'object' ? parsed.scheduleHistory : {}
    const recordDates = Object.keys(records).filter(key => /^\d{4}-\d{2}-\d{2}$/.test(key)).sort()
    const trackingStartDate = parsed.trackingStartDate || recordDates[0] || today
    for (const [date, record] of Object.entries(records)) {
      if (!record || typeof record !== 'object') continue
      const day = record.day || WEEKDAYS[(fromDateKey(date).getDay() + 6) % 7]
      const sourcePlan = plans[day] || DEFAULT_PLAN[day]
      const planSnapshot = record.planSnapshot || snapshotPlan(sourcePlan)
      const completedExerciseIds = Array.isArray(record.completedExerciseIds) ? [...new Set(record.completedExerciseIds)] : []
      records[date] = {
        ...record,
        date: record.date || date,
        day,
        completedExerciseIds,
        planSnapshot,
        completedExerciseSnapshots: Array.isArray(record.completedExerciseSnapshots)
          ? record.completedExerciseSnapshots
          : planSnapshot.exercises.filter(item => completedExerciseIds.includes(item.id)).map(item => ({ ...item })),
        scheduledSnapshot: typeof record.scheduledSnapshot === 'boolean' ? record.scheduledSnapshot : scheduledAt(day, date, scheduleBaseline, scheduleHistory),
      }
    }
    const college = parsed.college || {}
    return {
      ...parsed,
      version: 4,
      plans,
      records,
      scheduleBaseline,
      scheduleHistory,
      trackingStartDate,
      weights: Array.isArray(parsed.weights) ? parsed.weights : [],
      nutrition: {
        ...(parsed.nutrition || {}),
        targets: { ...DEFAULT_NUTRITION_TARGETS, ...(parsed.nutrition?.targets || {}) },
        foodLogsByDate: parsed.nutrition?.foodLogsByDate && typeof parsed.nutrition.foodLogsByDate === 'object' ? parsed.nutrition.foodLogsByDate : {},
      },
      wellness: {
        ...(parsed.wellness || {}),
        waterByDate: parsed.wellness?.waterByDate && typeof parsed.wellness.waterByDate === 'object' ? parsed.wellness.waterByDate : {},
        sleepByDate: parsed.wellness?.sleepByDate && typeof parsed.wellness.sleepByDate === 'object' ? parsed.wellness.sleepByDate : {},
        recoveryByDate: parsed.wellness?.recoveryByDate && typeof parsed.wellness.recoveryByDate === 'object' ? parsed.wellness.recoveryByDate : {},
      },
      goals: Array.isArray(parsed.goals) ? parsed.goals : structuredClone(DEFAULT_GOALS),
      college: {
        ...structuredClone(DEFAULT_COLLEGE),
        ...college,
        collegeDays: { ...DEFAULT_COLLEGE.collegeDays, ...(college.collegeDays || {}) },
        timetable: { ...DEFAULT_COLLEGE.timetable, ...(college.timetable || {}), breaks: Array.isArray(college.timetable?.breaks) ? college.timetable.breaks : [] },
        dailyTemplate: Array.isArray(college.dailyTemplate) ? college.dailyTemplate : structuredClone(DEFAULT_COLLEGE.dailyTemplate),
        dailySchedulesByDate: college.dailySchedulesByDate || {},
        activityDoneByDate: college.activityDoneByDate || {},
        mealSuggestions: Array.isArray(college.mealSuggestions) ? college.mealSuggestions : structuredClone(DEFAULT_COLLEGE.mealSuggestions),
        mealPrepByDate: college.mealPrepByDate || {},
        reminders: { ...DEFAULT_COLLEGE.reminders, ...(college.reminders || {}) },
        rescheduledWorkouts: college.rescheduledWorkouts || {},
      },
    }
  } catch (error) {
    storageReadError = { message: error?.message || 'Stored FITTRACK data could not be read safely.', raw: saved }
    return createDefaultState(today, emptyPlans)
  }
}

function createDefaultState(today, plans = structuredClone(DEFAULT_PLAN)) {
  return { version: 4, plans, records: {}, scheduleBaseline: Object.fromEntries(WEEKDAYS.map(day => [day, !!plans[day].scheduled])), scheduleHistory: {}, trackingStartDate: today, weights: [], nutrition: { targets: structuredClone(DEFAULT_NUTRITION_TARGETS), foodLogsByDate: {} }, wellness: { waterByDate: {}, sleepByDate: {}, recoveryByDate: {} }, goals: structuredClone(DEFAULT_GOALS), college: structuredClone(DEFAULT_COLLEGE) }
}

export function writeWorkoutState(state, userId) {
  localStorage.setItem(personalStorageKey(userId), JSON.stringify(state))
  return true
}

export function newExercise() {
  return { id: globalThis.crypto?.randomUUID?.() || `exercise-${Date.now()}-${Math.random().toString(16).slice(2)}`, name: 'New exercise', sets: 3, quantity: 10, unit: 'reps', note: '' }
}

export function workoutStats(state, now = new Date()) {
  const todayKey = localDateKey(now)
  const startKey = state.trackingStartDate || todayKey
  const dates = weekDates(now)
  const monthStart = localDateKey(new Date(now.getFullYear(), now.getMonth(), 1, 12))
  const dueThroughToday = (fromKey, throughKey) => {
    const due = []
    let date = fromDateKey(fromKey)
    const end = fromDateKey(throughKey)
    for (let count = 0; date <= end && count < 20000; count += 1, date = addDays(date, 1)) {
      const key = localDateKey(date)
      const day = WEEKDAYS[(date.getDay() + 6) % 7]
      if (isWorkoutScheduledOnDate(state, day, key)) due.push(key)
    }
    return due
  }
  const weekStart = dates[0].key < startKey ? startKey : dates[0].key
  const weeklyDue = weekStart <= todayKey ? dueThroughToday(weekStart, todayKey) : []
  const monthStartInRange = monthStart < startKey ? startKey : monthStart
  const monthlyDue = monthStartInRange <= todayKey ? dueThroughToday(monthStartInRange, todayKey) : []
  const completed = Object.entries(state.records).filter(([date, record]) => date <= todayKey && record?.completed)
  const completedFor = keys => keys.filter(key => state.records[key]?.completed).length
  const missedThroughYesterday = []
  if (startKey < todayKey) {
    let date = fromDateKey(startKey)
    const end = fromDateKey(localDateKey(addDays(now, -1)))
    for (let count = 0; date <= end && count < 20000; count += 1, date = addDays(date, 1)) {
      const key = localDateKey(date)
      const day = WEEKDAYS[(date.getDay() + 6) % 7]
      if (isWorkoutScheduledOnDate(state, day, key) && !state.records[key]?.completed) missedThroughYesterday.push(key)
    }
  }
  let cursor = state.records[todayKey]?.completed ? fromDateKey(todayKey) : fromDateKey(localDateKey(addDays(now, -1)))
  let streak = 0
  for (let count = 0; count < 20000 && localDateKey(cursor) >= startKey; count += 1, cursor = addDays(cursor, -1)) {
    const key = localDateKey(cursor)
    const day = WEEKDAYS[(cursor.getDay() + 6) % 7]
    if (!isWorkoutScheduledOnDate(state, day, key)) continue
    if (!state.records[key]?.completed) break
    streak += 1
  }
  let longestStreak = 0
  let runningStreak = 0
  if (startKey <= todayKey) {
    let date = fromDateKey(startKey)
    const end = fromDateKey(todayKey)
    for (let count = 0; date <= end && count < 20000; count += 1, date = addDays(date, 1)) {
      const key = localDateKey(date)
      const day = WEEKDAYS[(date.getDay() + 6) % 7]
      if (!isWorkoutScheduledOnDate(state, day, key)) continue
      if (state.records[key]?.completed) {
        runningStreak += 1
        longestStreak = Math.max(longestStreak, runningStreak)
      } else runningStreak = 0
    }
  }
  const totalExercises = Object.entries(state.records).reduce((total, [date, record]) => date <= todayKey ? total + new Set(record?.completedExerciseIds || []).size : total, 0)
  const completedWeekKeys = dates.filter(item => item.key <= todayKey && item.key >= startKey && state.records[item.key]?.completed).map(item => item.key)
  return {
    completed: completed.length,
    missed: missedThroughYesterday.length,
    streak,
    longestStreak,
    totalExercises,
    completedWeek: completedWeekKeys.length,
    dueThisWeek: weeklyDue.length,
    progress: weeklyDue.length ? Math.round((completedFor(weeklyDue) / weeklyDue.length) * 100) : 0,
    completedMonth: completedFor(monthlyDue),
    dueThisMonth: monthlyDue.length,
    monthlyProgress: monthlyDue.length ? Math.round((completedFor(monthlyDue) / monthlyDue.length) * 100) : 0,
    week: dates.map(item => ({ ...item, completed: !!state.records[item.key]?.completed, scheduled: isWorkoutScheduledOnDate(state, item.day, item.key) })),
  }
}
