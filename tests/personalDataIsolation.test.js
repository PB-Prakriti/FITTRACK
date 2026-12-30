import test from 'node:test'
import assert from 'node:assert/strict'
import { claimLegacyPersonalData, legacyClaimAvailable } from '../src/lib/personalDataMigration.js'
import { personalStorageKey, STORAGE_KEY } from '../src/data/workoutPlan.js'
import { makeWorkoutBackup, parseWorkoutBackup } from '../src/lib/workoutBackup.js'

function storage(initial = {}) {
  const values = new Map(Object.entries(initial))
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) }
}
const locks = { request: async (_name, callback) => callback() }
const legacy = JSON.stringify({ plans: {}, records: {}, weights: [{ id: 'old', date: '2026-01-01', weight: 70 }], goals: [] })

test('legacy data is copied only after confirmation and a verified backup; original remains', async () => {
  const local = storage({ [STORAGE_KEY]: legacy })
  assert.equal(legacyClaimAvailable('a', local), true)
  await assert.rejects(claimLegacyPersonalData('a', false, { storage: local, locks }), /Confirm/)
  assert.equal(local.values.size, 1)
  await claimLegacyPersonalData('a', true, { storage: local, locks })
  assert.equal(local.getItem(STORAGE_KEY), legacy)
  assert.equal(local.getItem('fittrack.legacy-backup.v1:a'), legacy)
  assert.equal(local.getItem(personalStorageKey('a')), legacy)
  assert.equal(legacyClaimAvailable('b', local), false)
  await assert.rejects(claimLegacyPersonalData('b', true, { storage: local, locks }), /another account/)
  assert.equal(local.getItem(personalStorageKey('b')), null)
})

test('migration refuses existing accounts, malformed data and unavailable locking', async () => {
  const local = storage({ [STORAGE_KEY]: legacy, [personalStorageKey('a')]: 'existing' })
  await assert.rejects(claimLegacyPersonalData('a', true, { storage: local, locks }), /already has/)
  assert.equal(local.getItem(personalStorageKey('a')), 'existing')
  const broken = storage({ [STORAGE_KEY]: '{broken' })
  await assert.rejects(claimLegacyPersonalData('a', true, { storage: broken, locks }))
  assert.equal(broken.values.size, 1)
  await assert.rejects(claimLegacyPersonalData('a', true, { storage: broken, locks: {} }), /unavailable/)
})

test('a failed migration keeps the original and backup and reserves the same account for retry', async () => {
  const local = storage({ [STORAGE_KEY]: legacy })
  const set = local.setItem
  local.setItem = (key, value) => { if (key === personalStorageKey('a')) throw new Error('quota'); set(key, value) }
  await assert.rejects(claimLegacyPersonalData('a', true, { storage: local, locks }), /quota/)
  assert.equal(local.getItem(STORAGE_KEY), legacy)
  assert.equal(local.getItem('fittrack.legacy-backup.v1:a'), legacy)
  await assert.rejects(claimLegacyPersonalData('b', true, { storage: local, locks }), /another account/)
  local.setItem = set
  await claimLegacyPersonalData('a', true, { storage: local, locks })
  assert.equal(local.getItem(personalStorageKey('a')), legacy)
})

test('backups identify their account and cannot be restored into another account', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage({ [personalStorageKey('a')]: legacy }) })
  try {
    const backup = JSON.stringify(makeWorkoutBackup('a'))
    assert.equal(parseWorkoutBackup(backup, 'a').ownerUserId, 'a')
    assert.throws(() => parseWorkoutBackup(backup, 'b'), /different account/)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  }
})

test('invalid nested records and explicitly mismatched legacy ownership are rejected', async () => {
  const broken = JSON.stringify({ plans: {}, records: {}, nutrition: { foodLogsByDate: { '2026-01-01': 'invalid' } } })
  const local = storage({ [STORAGE_KEY]: broken })
  await assert.rejects(claimLegacyPersonalData('a', true, { storage: local, locks }), /food log/)
  assert.equal(local.values.size, 1)
  const labelled = storage({ [STORAGE_KEY]: JSON.stringify({ ...JSON.parse(legacy), ownerUserId: 'b' }) })
  await assert.rejects(claimLegacyPersonalData('a', true, { storage: labelled, locks }), /different account/)
  assert.equal(labelled.values.size, 1)
})
