import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'
let workoutDateKey, workoutScheduled, workoutAnalytics, getDateStatus, getDateDetails, getExerciseHistory, getCalendarDates

const days = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']
const today = '2026-12-30'
function fixture() {
  const current = { title: 'Current plan', scheduled: true, exercises: [{ id: 'new', name: 'Current exercise', sets: 3, quantity: 10, unit: 'reps' }] }
  const old = { title: 'Saved plan', scheduled: true, exercises: [{ id: 'old', name: 'Old prescription', sets: 2, quantity: 5, unit: 'reps' }] }
  return { plans: Object.fromEntries(days.map(day => [day, structuredClone(current)])),
    scheduleBaseline: Object.fromEntries(days.map(day => [day, day !== 'Sunday'])), scheduleHistory: {},
    trackingStartDate: '2026-12-28', college: { rescheduledWorkouts: {} },
    records: { '2026-12-28': { day: 'Monday', scheduledSnapshot: true, planSnapshot: old, completed: true,
      completedExerciseIds: ['old'], completedExerciseSnapshots: [{ id: 'old', name: 'Recorded exercise', sets: null, quantity: 4, unit: 'reps', note: 'legacy', completedAt: null }] },
      '2026-12-29': { day: 'Tuesday', scheduledSnapshot: true, planSnapshot: old, completed: false, completedExerciseIds: [], completedExerciseSnapshots: [] },
      '2026-12-30': { day: 'Wednesday', scheduledSnapshot: true, planSnapshot: old, completed: true, completedExerciseIds: [], completedExerciseSnapshots: [] } } }
}

test('workspace date handles midnight, DST and invalid zones', () => {
  const instant = new Date('2026-12-29T19:00:00Z')
  assert.equal(workoutDateKey('Asia/Kolkata', instant), '2026-12-30')
  assert.equal(workoutDateKey('America/New_York', instant), '2026-12-29')
  assert.equal(workoutDateKey('America/New_York', new Date('2026-03-08T07:00:00Z')), '2026-03-08')
  assert.equal(workoutDateKey('Invalid/Zone', instant), null)
  assert.equal(workoutDateKey(null, instant), null)
})

test('counts saved completions, missed days and streaks through the workspace date', () => {
  const state = fixture()
  const stats = workoutAnalytics(state, today)
  assert.deepEqual([stats.completed, stats.missed, stats.missedWeek, stats.streak, stats.longestStreak, stats.totalExercises], [2, 1, 1, 1, 1, 1])
  assert.deepEqual([stats.completedWeek, stats.dueThisWeek, stats.progress, stats.completedMonth, stats.dueThisMonth, stats.monthlyProgress], [2, 3, 67, 2, 3, 67])
  assert.equal(stats.week[2].key, today)
  assert.equal(workoutAnalytics(null, today), null)
})

test('calendar uses recorded snapshots and dated schedule and reschedule changes', () => {
  const state = fixture()
  state.scheduleHistory.Wednesday = [{ date: '2027-01-06', scheduled: false }]
  state.college.rescheduledWorkouts['2026-12-31'] = { sourceDate: '2026-12-31', targetDate: '2027-01-03', planDay: 'Thursday' }
  assert.equal(getDateDetails(state, '2026-12-28', today).plan.title, 'Saved plan')
  assert.equal(getDateStatus(state, '2026-12-29', today), 'missed')
  assert.equal(getDateStatus(state, today, today), 'completed')
  assert.equal(workoutScheduled(state, '2027-01-06'), false)
  assert.equal(workoutScheduled(state, '2026-12-31'), false)
  assert.equal(workoutScheduled(state, '2027-01-03'), true)
  assert.equal(getDateDetails(state, '2027-01-03', today).day, 'Thursday')
  assert.equal(getCalendarDates(2028, 1).filter(Boolean).length, 29)
})

test('history uses only actual completion snapshots including nullable values', () => {
  const state = fixture()
  const before = structuredClone(state)
  const entries = getExerciseHistory(state, today)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].name, 'Recorded exercise')
  assert.equal(entries[0].sets, null)
  assert.equal(entries[0].completedAt, null)
  delete state.records['2026-12-28'].completedExerciseSnapshots
  assert.deepEqual(getExerciseHistory(state, today), [])
  state.records['2026-12-28'].completedExerciseSnapshots = before.records['2026-12-28'].completedExerciseSnapshots
  assert.deepEqual(state, before)
})

test('missing cloud plans never produce default workouts', () => {
  const state = { plans: {}, records: {}, scheduleHistory: {}, scheduleBaseline: {}, trackingStartDate: '2026-12-01' }
  assert.equal(workoutScheduled(state, today), false)
  assert.equal(getDateDetails(state, today, today).plan, null)
  assert.equal(getDateStatus(state, today, today), 'unscheduled')
  assert.equal(workoutAnalytics(state, today).dueThisMonth, 0)
})

let server, mocks, Dashboard, Progress, Calendar, History
before(async () => {
  const mockId = '\0analytics-mocks'
  server = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [{ name: 'analytics-mocks', enforce: 'pre',
      resolveId(source, importer) {
        if (source === 'virtual:analytics-mocks' ||
          ((importer?.endsWith('/src/pages/Dashboard.jsx') || importer?.endsWith('/src/pages/Progress.jsx')) &&
          ['../workspace/WorkoutCloudContext', '../hooks/useFitState', '../hooks/useWorkoutToday', '../components/Layout', '../components/progress/WeightTracker', '../auth/AuthContext', '../hooks/usePersonalPreferences'].includes(source))) return mockId
      },
      load(id) {
        if (id !== mockId) return
        return `
          import React from 'react'
          let cloud, local
          export function setMocks(c, l) { cloud = c; local = l }
          export function useWorkoutCloudContext() { return cloud }
          export function useWorkoutToday() { return '2026-12-30' }
          export function useFitState() { return [local, () => {}] }
          export function useAuth() { return { user: { id: 'test' } } }
          export function usePersonalPreferences() { return { weightUnit: 'kg' } }
          export function PageHeading({title, children}) { return React.createElement('header', null, title, children) }
          export function SectionLink({children}) { return React.createElement('span', null, children) }
          export default function WeightTracker({weights}) { return React.createElement('div', null, 'Weight entries: ' + weights.length) }
        `
      }
    }] })
  mocks = await server.ssrLoadModule('virtual:analytics-mocks')
  ;({ workoutDateKey, workoutScheduled, workoutAnalytics, getDateStatus, getDateDetails, getExerciseHistory, getCalendarDates } =
    await server.ssrLoadModule('/src/lib/progressAnalytics.js'))
  Dashboard = (await server.ssrLoadModule('/src/pages/Dashboard.jsx')).default
  Progress = (await server.ssrLoadModule('/src/pages/Progress.jsx')).default
  Calendar = (await server.ssrLoadModule('/src/components/progress/WorkoutCalendar.jsx')).default
  History = (await server.ssrLoadModule('/src/components/progress/ExerciseHistory.jsx')).default
})
after(async () => { await server?.close() })

function localState() {
  return { plans: { Monday: { title: 'Local fake plan' } }, records: {}, weights: [1, 2], goals: [],
    nutrition: { foodLogsByDate: {}, targets: {} }, wellness: { waterByDate: {}, sleepByDate: {}, recoveryByDate: {} } }
}
function render(Component, props = {}) {
  return renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(Component, props)))
}
test('dashboard and progress use cloud metrics and preserve local weight tracking', () => {
  mocks.setMocks({ workoutState: fixture(), timezone: 'Asia/Kolkata', status: 'ready' }, localState())
  const dashboard = render(Dashboard)
  const progress = render(Progress)
  assert.match(dashboard, /2 of 3 scheduled so far/)
  assert.match(progress, /2 complete \/ 3 scheduled so far/)
  assert.match(progress, /Weight entries: 2/)
  assert.match(progress, /Recorded exercise/)
  assert.doesNotMatch(dashboard + progress, /Local fake plan/)
})
test('calendar and history render saved details and handle missing plans', () => {
  const state = fixture()
  const calendar = render(Calendar, { state, today, selectedDate: '2026-12-28', onSelect() {} })
  assert.match(calendar, /Saved plan/)
  assert.match(calendar, /Old prescription/)
  const history = render(History, { state, today })
  assert.match(history, /Recorded exercise/)
  assert.match(history, /Completion time not recorded/)
  const missing = render(Calendar, { state: { plans: {}, records: {} }, today, selectedDate: today, onSelect() {} })
  assert.match(missing, /Workout plan unavailable/)
  assert.doesNotMatch(missing, /Chest \+ Triceps/)
})
test('unavailable and offline cloud data never falls back to local workouts', () => {
  mocks.setMocks({ workoutState: null, timezone: null, status: 'loading' }, localState())
  const loading = render(Progress)
  assert.match(loading, /Loading shared workouts/)
  assert.match(loading, /calendar unavailable/)
  assert.match(loading, /Weight entries: 2/)
  mocks.setMocks({ workoutState: fixture(), timezone: 'Asia/Kolkata', status: 'offline' }, localState())
  assert.match(render(Dashboard), /Offline/)
  mocks.setMocks({ workoutState: fixture(), timezone: 'Asia/Kolkata', status: 'conflict' }, localState())
  assert.match(render(Progress), /Refresh to review/)
})
