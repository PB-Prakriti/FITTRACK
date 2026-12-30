import { WEEKDAYS } from '../data/workoutPlan.js'

const fail = label => { throw new Error(`Invalid ${label} in the backup.`) }
const object = (v, label) => {
  if (!v || typeof v !== 'object' || Array.isArray(v) || ![Object.prototype, null].includes(Object.getPrototypeOf(v))) fail(label)
  return v
}
const array = (v, label) => { if (!Array.isArray(v)) fail(label); return v }
const string = (v, label, empty = false) => {
  if (typeof v !== 'string' || (!empty && !v.trim()) || v.length > 100000) fail(label)
  return v
}
const bool = (v, label) => { if (typeof v !== 'boolean') fail(label) }
const number = (v, label, { min = 0, max = 1e9, blank = false, integer = false } = {}) => {
  if (blank && v === '') return
  if ((typeof v !== 'number' && typeof v !== 'string') || (typeof v === 'string' && !v.trim())) fail(label)
  if (typeof v === 'string' && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v)) fail(label)
  const n = Number(v)
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) fail(label)
}
const date = (v, label) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) fail(label)
  const d = new Date(`${v}T12:00:00Z`)
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== v) fail(label)
}
const timestamp = (v, label) => {
  if (v == null) return
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v) || !Number.isFinite(Date.parse(v))) fail(label)
  date(v.slice(0, 10), label)
}
const time = (v, label) => { if (typeof v !== 'string' || !/^(?:|(?:[01]\d|2[0-3]):[0-5]\d)$/.test(v)) fail(label) }
const noteDate = v => {
  if (typeof v !== 'string') fail('goal note date')
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { date(v, 'goal note date'); return }
  const parts = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(v)
  if (!parts) fail('goal note date')
  const [, a, b, year] = parts.map(Number)
  const valid = (month, day) => {
    const d = new Date(Date.UTC(year, month - 1, day))
    return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day
  }
  if (!valid(a, b) && !valid(b, a)) fail('goal note date')
}
const optionalString = (v, label) => { if (v !== undefined) string(v, label, true) }
const rows = (v, label, validate) => array(v, label).forEach((row, i) => validate(object(row, label), `${label} ${i + 1}`))
const uniqueIds = (v, label) => {
  const ids = v.map(row => row.id)
  if (new Set(ids).size !== ids.length) fail(`duplicate ${label} IDs`)
}
const dated = (v, label, validate) => {
  for (const [day, value] of Object.entries(object(v, label))) { date(day, label); validate(value, `${label} ${day}`) }
}
const id = (row, label) => string(row.id, `${label} ID`)
const flags = (v, label) => { for (const value of Object.values(object(v, label))) bool(value, label) }
const exercise = (row, label) => {
  id(row, label); string(row.name, `${label} name`)
  if (row.sets != null) number(row.sets, `${label} sets`, { integer: true })
  if (row.quantity != null) number(row.quantity, `${label} quantity`)
  optionalString(row.unit, label); optionalString(row.note, label)
  timestamp(row.completedAt, label)
  if (row.performance !== undefined) object(row.performance, label)
}
const plan = (row, label) => {
  string(row.title, `${label} title`); bool(row.scheduled, label)
  optionalString(row.restNote, label); rows(row.exercises, `${label} exercises`, exercise)
  uniqueIds(row.exercises, 'exercise')
}
const activity = (row, label) => {
  id(row, label); string(row.title, label, true); time(row.startTime, label); time(row.endTime, label)
}

// Reject unsafe keys and non-JSON values even inside optional metadata.
function safeTree(value, depth = 0) {
  if (depth > 32) fail('nested data')
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return
  if (typeof value === 'number') { if (!Number.isFinite(value)) fail('number'); return }
  if (Array.isArray(value)) { value.forEach(item => safeTree(item, depth + 1)); return }
  for (const [key, item] of Object.entries(object(value, 'data'))) {
    if (/^(?:__proto__|prototype|constructor|access[_-]?token|refresh[_-]?token|id[_-]?token|password|api[_-]?key|authorization|session)$/i.test(key)) fail('sensitive or unsupported field')
    safeTree(item, depth + 1)
  }
}

export function validateBackupData(data, { personalOnly = false, complete = false } = {}) {
  object(data, 'data'); safeTree(data)
  const allowed = personalOnly ? ['weights', 'nutrition', 'wellness', 'goals', 'college'] :
    ['version', 'plans', 'records', 'scheduleBaseline', 'scheduleHistory', 'trackingStartDate', 'weights', 'nutrition', 'wellness', 'goals', 'college']
  for (const key of Object.keys(data)) if (!allowed.includes(key)) fail(`unsupported section ${key}`)
  const only = (value, keys, label) => {
    if (personalOnly) for (const key of Object.keys(object(value, label))) if (!keys.includes(key)) fail(`unsupported ${label} field ${key}`)
  }
  const required = personalOnly ? ['weights', 'nutrition', 'wellness', 'goals', 'college'] : ['plans', 'records']
  for (const key of required) if (data[key] === undefined) fail(`missing ${key}`)
  if (complete) {
    for (const [section, fields] of Object.entries({ nutrition: ['targets', 'foodLogsByDate'], wellness: ['waterByDate', 'sleepByDate', 'recoveryByDate'],
      college: ['enabled', 'collegeDays', 'timetable', 'dailyTemplate', 'dailySchedulesByDate', 'activityDoneByDate', 'mealSuggestions', 'mealPrepByDate', 'reminders'] })) {
      const value = object(data[section], section)
      for (const field of fields) if (value[field] === undefined) fail(`missing ${section}.${field}`)
    }
    for (const field of ['weights', 'goals']) if (data[field] === undefined) fail(`missing ${field}`)
    for (const key of ['caloriesMin','caloriesMax','proteinMin','proteinMax','waterLitres','sleepMin','sleepMax'])
      if (data.nutrition.targets?.[key] === undefined) fail(`missing nutrition target ${key}`)
    for (const day of WEEKDAYS) if (data.college.collegeDays?.[day] === undefined) fail(`missing college day ${day}`)
    for (const key of ['meals','water','workout','sleep','collegeEssentials'])
      if (data.college.reminders?.[key] === undefined) fail(`missing reminder ${key}`)
  }
  if (data.version !== undefined) number(data.version, 'version', { min: 1, max: 4, integer: true })
  if (data.trackingStartDate !== undefined) date(data.trackingStartDate, 'tracking start date')
  if (data.plans !== undefined) for (const [day, value] of Object.entries(object(data.plans, 'plans'))) {
    if (!WEEKDAYS.includes(day)) fail('plan day'); plan(object(value, day), day)
  }
  if (data.records !== undefined) dated(data.records, 'workout records', (value, label) => {
    const row = object(value, label)
    if (row.date !== undefined) { date(row.date, label); if (!label.endsWith(row.date)) fail('workout record date') }
    if (!WEEKDAYS.includes(row.day)) fail('workout day')
    bool(row.completed, label); timestamp(row.completedAt, label)
    if (row.scheduledSnapshot !== undefined) bool(row.scheduledSnapshot, label)
    plan(object(row.planSnapshot, label), label)
    array(row.completedExerciseIds, label).forEach(key => string(key, label))
    if (new Set(row.completedExerciseIds).size !== row.completedExerciseIds.length) fail('duplicate completion IDs')
    if (row.completedExerciseSnapshots !== undefined) {
      rows(row.completedExerciseSnapshots, label, exercise)
      uniqueIds(row.completedExerciseSnapshots, 'completion')
      if (row.completedExerciseSnapshots.some(item => !row.completedExerciseIds.includes(item.id))) fail('completion snapshot ID')
    }
  })
  if (data.scheduleBaseline !== undefined) flags(data.scheduleBaseline, 'schedule baseline')
  if (data.scheduleHistory !== undefined) for (const [day, events] of Object.entries(object(data.scheduleHistory, 'schedule history'))) {
    if (!WEEKDAYS.includes(day)) fail('schedule day')
    rows(events, 'schedule event', event => { date(event.date, 'schedule date'); bool(event.scheduled, 'schedule status') })
  }
  if (data.weights !== undefined) rows(data.weights, 'weight', (row, label) => {
    id(row, label); date(row.date, label); number(row.weight, label, { min: 0.001 }); timestamp(row.createdAt, label)
  })
  if (data.weights !== undefined) uniqueIds(data.weights, 'weight')
  if (data.goals !== undefined) rows(data.goals, 'goal', (row, label) => {
    id(row, label); string(row.title, label, true)
    for (const field of ['description', 'targetLabel', 'targetUnit']) optionalString(row[field], label)
    for (const field of ['targetValue', 'progressValue']) if (row[field] !== undefined) number(row[field], label, { blank: true })
    if (row.progressNotes !== undefined) rows(row.progressNotes, 'goal note', note => {
      id(note, 'goal note'); string(note.text, 'goal note', true)
      // Existing notes use the browser's locale date.
      noteDate(note.date)
    })
  })
  if (data.goals !== undefined) uniqueIds(data.goals, 'goal')
  if (data.nutrition !== undefined) {
    const n = object(data.nutrition, 'nutrition')
    only(n, ['targets','foodLogsByDate'], 'nutrition')
    if (n.targets !== undefined) for (const [key, value] of Object.entries(object(n.targets, 'nutrition targets'))) {
      if (!['caloriesMin','caloriesMax','proteinMin','proteinMax','waterLitres','sleepMin','sleepMax'].includes(key)) fail('nutrition target')
      number(value, key, { blank: true, max: key.startsWith('sleep') ? 24 : 1e6 })
    }
    for (const [low, high] of [['caloriesMin','caloriesMax'], ['proteinMin','proteinMax'], ['sleepMin','sleepMax']])
      if (n.targets?.[low] !== undefined && n.targets?.[high] !== undefined && n.targets[low] !== '' && n.targets[high] !== '' && Number(n.targets[low]) > Number(n.targets[high])) fail('nutrition target range')
    if (n.foodLogsByDate !== undefined) dated(n.foodLogsByDate, 'food log', (list, label) => rows(list, label, row => {
      id(row, label); string(row.name, label); string(row.meal, label); optionalString(row.serving, label)
      if (!['Breakfast','Lunch','Snacks','Dinner'].includes(row.meal)) fail('meal type')
      number(row.calories, label); number(row.protein, label)
      // IDs are checked for uniqueness within each date below.
    }))
    if (n.foodLogsByDate !== undefined) for (const list of Object.values(n.foodLogsByDate)) uniqueIds(list, 'food')
  }
  if (data.wellness !== undefined) {
    const w = object(data.wellness, 'wellness')
    only(w, ['waterByDate','sleepByDate','recoveryByDate'], 'wellness')
    if (w.waterByDate !== undefined) dated(w.waterByDate, 'water', (list, label) => rows(list, label, row => {
      id(row, label); number(row.ml, label, { min: 1 }); optionalString(row.at, label)
    }))
    if (w.waterByDate !== undefined) for (const list of Object.values(w.waterByDate)) uniqueIds(list, 'water')
    if (w.sleepByDate !== undefined) dated(w.sleepByDate, 'sleep', value => {
      const row = object(value, 'sleep'); if (row.hours !== undefined) number(row.hours, 'sleep hours', { max: 24, blank: true })
      optionalString(row.quality, 'sleep quality'); optionalString(row.notes, 'sleep notes')
    })
    if (w.recoveryByDate !== undefined) dated(w.recoveryByDate, 'recovery', value => {
      const row = object(value, 'recovery'); if (row.checked !== undefined) flags(row.checked, 'recovery checks'); optionalString(row.notes, 'recovery notes')
    })
  }
  if (data.college !== undefined) {
    const c = object(data.college, 'college')
    only(c, ['enabled','collegeDays','timetable','dailyTemplate','dailySchedulesByDate','activityDoneByDate','mealSuggestions','mealPrepByDate','reminders','sessionMinutes'], 'college')
    if (c.enabled !== undefined) bool(c.enabled, 'college enabled')
    if (c.collegeDays !== undefined) flags(c.collegeDays, 'college days')
    if (c.timetable !== undefined) {
      const t = object(c.timetable, 'timetable'); time(t.classStart, 'class start'); time(t.classEnd, 'class end')
      number(t.commuteMinutes, 'commute', { max: 1440, blank: true })
      rows(t.breaks, 'break', row => { id(row, 'break'); string(row.label, 'break', true); time(row.startTime, 'break'); time(row.endTime, 'break') })
    }
    if (c.dailyTemplate !== undefined) rows(c.dailyTemplate, 'activity', activity)
    if (c.dailyTemplate !== undefined) uniqueIds(c.dailyTemplate, 'activity')
    if (c.dailySchedulesByDate !== undefined) dated(c.dailySchedulesByDate, 'daily schedule', list => rows(list, 'activity', activity))
    if (c.dailySchedulesByDate !== undefined) for (const list of Object.values(c.dailySchedulesByDate)) uniqueIds(list, 'activity')
    if (c.activityDoneByDate !== undefined) dated(c.activityDoneByDate, 'activity checks', value => flags(value, 'activity checks'))
    if (c.mealPrepByDate !== undefined) dated(c.mealPrepByDate, 'meal prep', value => flags(value, 'meal prep'))
    if (c.mealSuggestions !== undefined) rows(c.mealSuggestions, 'meal suggestion', row => {
      id(row, 'meal suggestion'); string(row.category, 'meal category'); string(row.text, 'meal suggestion', true)
    })
    if (c.mealSuggestions !== undefined) uniqueIds(c.mealSuggestions, 'meal suggestion')
    if (c.reminders !== undefined) flags(c.reminders, 'reminders')
    if (c.sessionMinutes !== undefined) number(c.sessionMinutes, 'session minutes', { min: 1, max: 1440, integer: true })
    if (c.rescheduledWorkouts !== undefined) dated(c.rescheduledWorkouts, 'legacy reschedule', value => {
      const row = object(value, 'reschedule'); date(row.sourceDate, 'source date'); date(row.targetDate, 'target date')
      if (!WEEKDAYS.includes(row.planDay)) fail('reschedule day')
      if (row.sessionMinutes != null) number(row.sessionMinutes, 'session minutes', { min: 1, max: 1440, integer: true })
      timestamp(row.createdAt, 'reschedule time')
    })
  }
  return data
}
