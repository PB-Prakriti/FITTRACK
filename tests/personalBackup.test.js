import test from 'node:test'
import assert from 'node:assert/strict'
import { personalStorageKey, readWorkoutState } from '../src/data/workoutPlan.js'
import { makePersonalBackup, parsePersonalBackup, restorePersonalBackup, latestPersonalRecovery } from '../src/lib/workoutBackup.js'

function storage(initial = {}) {
  const values = new Map(Object.entries(initial))
  return { values, get length() { return values.size }, key: i => [...values.keys()][i] ?? null,
    getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) }
}
function withStorage(local, fn) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local })
  try { return fn() } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  }
}
function fixture() {
  const state = readWorkoutState('a', null)
  state.weights = [{ id: 'w', date: '2026-01-01', weight: 70, createdAt: '2026-01-01T10:00:00Z' }]
  const local = storage({ [personalStorageKey('a')]: JSON.stringify(state) })
  const backup = withStorage(local, () => makePersonalBackup('a'))
  return { state, local, backup }
}

test('valid restore backs up the previous raw record and preserves local workout history', () => {
  const { state, local, backup } = fixture()
  state.records['2025-01-01'] = { historicalMarker: 'keep exactly' }
  state.college.rescheduledWorkouts = { legacy: { marker: 'keep' } }
  const raw = JSON.stringify(state)
  local.setItem(personalStorageKey('a'), raw)
  backup.data.weights[0].weight = 72
  const key = restorePersonalBackup(JSON.stringify(backup), 'a', local)
  const result = JSON.parse(local.getItem(personalStorageKey('a')))
  assert.equal(result.weights[0].weight, 72)
  assert.deepEqual(result.records, state.records)
  assert.deepEqual(result.college.rescheduledWorkouts, state.college.rescheduledWorkouts)
  assert.deepEqual(result.plans, state.plans)
  assert.equal(JSON.parse(local.getItem(key)).raw, raw)
  assert.equal(latestPersonalRecovery('a', local).raw, raw)
  assert.equal(latestPersonalRecovery('b', local), null)
})

test('malformed JSON, missing fields, wrong owners, invalid dates and numbers do not write', () => {
  const { local, backup } = fixture()
  const original = local.getItem(personalStorageKey('a'))
  const bad = [
    '{broken', JSON.stringify({ ...backup, ownerUserId: 'b' }),
    JSON.stringify({ ...backup, data: { ...backup.data, goals: undefined } }),
    JSON.stringify({ ...backup, data: { ...backup.data, weights: [{ id: 'w', date: '2026-02-30', weight: 70 }] } }),
    JSON.stringify({ ...backup, data: { ...backup.data, weights: [{ id: 'w', date: '2026-02-01', weight: 'NaN' }] } }),
    JSON.stringify({ ...backup, data: { ...backup.data, nutrition: { ...backup.data.nutrition, foodLogsByDate: { '2026-01-01': [{ id: 'f', name: 'Food', meal: 'Lunch', calories: -1, protein: 1 }] } } } }),
    JSON.stringify({ ...backup, data: { ...backup.data, college: { ...backup.data.college, dailyTemplate: [{}] } } }),
    JSON.stringify({ ...backup, data: { ...backup.data, college: { ...backup.data.college, rescheduledWorkouts: {} } } }),
  ]
  for (const text of bad) {
    assert.throws(() => restorePersonalBackup(text, 'a', local))
    assert.equal(local.getItem(personalStorageKey('a')), original)
    assert.equal(local.length, 1)
  }
})

test('a recovery write or verification failure never replaces current data', () => {
  const { local, backup } = fixture()
  const original = local.getItem(personalStorageKey('a'))
  const set = local.setItem
  local.setItem = (key, value) => { if (key.includes('recovery')) throw new Error('quota'); set(key, value) }
  assert.throws(() => restorePersonalBackup(JSON.stringify(backup), 'a', local), /recovery copy/)
  assert.equal(local.getItem(personalStorageKey('a')), original)
  local.setItem = (key, value) => { if (!key.includes('recovery')) set(key, value) }
  assert.throws(() => restorePersonalBackup(JSON.stringify(backup), 'a', local), /recovery copy/)
  assert.equal(local.getItem(personalStorageKey('a')), original)
})

test('interrupted replacement rolls back its own write and retains recovery', () => {
  const { local, backup } = fixture()
  const original = local.getItem(personalStorageKey('a'))
  backup.data.weights[0].weight = 80
  const set = local.setItem
  let interrupted = false
  local.setItem = (key, value) => {
    set(key, value)
    if (key === personalStorageKey('a') && !interrupted) { interrupted = true; throw new Error('interrupted') }
  }
  assert.throws(() => restorePersonalBackup(JSON.stringify(backup), 'a', local), /previous data was recovered/)
  assert.equal(local.getItem(personalStorageKey('a')), original)
  assert.equal(latestPersonalRecovery('a', local).raw, original)
})

test('a concurrent change is never overwritten during recovery', () => {
  const { local, backup } = fixture()
  const set = local.setItem
  local.setItem = (key, value) => {
    if (key === personalStorageKey('a')) { set(key, 'concurrent data'); throw new Error('interrupted') }
    set(key, value)
  }
  assert.throws(() => restorePersonalBackup(JSON.stringify(backup), 'a', local), /could not be verified/)
  assert.equal(local.getItem(personalStorageKey('a')), 'concurrent data')
  assert.ok(latestPersonalRecovery('a', local))
})

test('unlabelled legacy backups cannot restore personal data', () => {
  const { state, local } = fixture()
  const legacy = JSON.stringify({ format: 'fittrack-backup', backupVersion: 1, storageKey: 'fittrack.workouts.v1', data: state })
  assert.throws(() => parsePersonalBackup(legacy, 'a'), /no account ownership label/)
  assert.throws(() => restorePersonalBackup(legacy, 'a', local), /no account ownership label/)
})
