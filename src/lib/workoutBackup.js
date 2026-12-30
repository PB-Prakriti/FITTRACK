import { BACKUP_FORMAT_VERSION, STORAGE_KEY, getRawWorkoutStorage, getWorkoutStorageError, personalStorageKey, readWorkoutState } from '../data/workoutPlan.js'
import { validateBackupData } from './backupValidation.js'

const forbiddenKey = /^(access[_-]?token|refresh[_-]?token|id[_-]?token|password|api[_-]?key|authorization|session)$/i
export const MAX_BACKUP_BYTES = 10 * 1024 * 1024
function parseJson(text) {
  if (typeof text !== 'string' || text.length > MAX_BACKUP_BYTES) throw new Error('This backup is too large or unreadable.')
  try { return JSON.parse(text) } catch { throw new Error('This file is not valid JSON.') }
}
function removeCredentials(value) {
  if (Array.isArray(value)) return value.map(removeCredentials)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => !forbiddenKey.test(key)).map(([key, item]) => [key, removeCredentials(item)]))
}

export function makeWorkoutBackup(userId) {
  const raw = getRawWorkoutStorage(userId)
  const data = raw === null ? readWorkoutState(userId) : JSON.parse(raw)
  const clean = removeCredentials(data)
  validateBackupData(clean)
  return { format: 'fittrack-backup', backupVersion: BACKUP_FORMAT_VERSION, exportedAt: new Date().toISOString(), storageKey: STORAGE_KEY, ownerUserId: userId, data: clean }
}

export function parseWorkoutBackup(text, userId) {
  const backup = parseJson(text)
  if (!backup || backup.format !== 'fittrack-backup' || backup.backupVersion !== BACKUP_FORMAT_VERSION || backup.storageKey !== STORAGE_KEY || !backup.data || typeof backup.data !== 'object' || Array.isArray(backup.data)) throw new Error('This is not a supported FITTRACK backup file.')
  if (userId && backup.ownerUserId && backup.ownerUserId !== userId) throw new Error('This backup belongs to a different account.')
  const data = validateBackupData(backup.data)
  if (backup.exportedAt !== undefined && (typeof backup.exportedAt !== 'string' || !Number.isFinite(Date.parse(backup.exportedAt)))) throw new Error('Invalid backup export date.')
  return { data, exportedAt: backup.exportedAt || null, ownerUserId: backup.ownerUserId || null }
}

const PERSONAL_FORMAT = 'fittrack-personal-backup'
const PERSONAL_VERSION = 2
const collegeFields = ['enabled', 'collegeDays', 'timetable', 'dailyTemplate', 'dailySchedulesByDate', 'activityDoneByDate', 'mealSuggestions', 'mealPrepByDate', 'reminders', 'sessionMinutes']
function personalFields(state) {
  const college = Object.fromEntries(collegeFields.filter(key => state.college?.[key] !== undefined).map(key => [key, state.college[key]]))
  return { weights: state.weights, nutrition: state.nutrition, wellness: state.wellness, goals: state.goals, college }
}
function requireUser(userId) { personalStorageKey(userId) }
function backupFromState(state, userId) {
  requireUser(userId)
  const data = personalFields(state)
  validateBackupData(data, { personalOnly: true, complete: true })
  return { format: PERSONAL_FORMAT, backupVersion: PERSONAL_VERSION, scope: 'browser-personal', ownerUserId: userId, exportedAt: new Date().toISOString(), data }
}
export function makePersonalBackup(userId) {
  requireUser(userId)
  const raw = getRawWorkoutStorage(userId)
  const state = readWorkoutState(userId, raw)
  if (getWorkoutStorageError()) throw new Error('Existing data could not be read safely. Download its raw recovery copy first.')
  return backupFromState(state, userId)
}

export function parsePersonalBackup(text, userId) {
  requireUser(userId)
  const backup = parseJson(text)
  if (backup?.format === 'fittrack-backup' && backup.backupVersion === BACKUP_FORMAT_VERSION) {
    const legacy = parseWorkoutBackup(text, userId)
    if (!legacy.ownerUserId) throw new Error('This older backup has no account ownership label. Personal restore cannot verify its owner.')
    const data = personalFields(legacy.data)
    validateBackupData(data, { personalOnly: true, complete: true })
    return { data, ownerUserId: userId, exportedAt: legacy.exportedAt }
  }
  if (!backup || backup.format !== PERSONAL_FORMAT || backup.backupVersion !== PERSONAL_VERSION || backup.scope !== 'browser-personal') throw new Error('This is not a supported personal backup.')
  if (backup.ownerUserId !== userId) throw new Error('This backup belongs to a different account or has no account label.')
  if (typeof backup.exportedAt !== 'string' || !Number.isFinite(Date.parse(backup.exportedAt))) throw new Error('Invalid backup export date.')
  validateBackupData(backup.data, { personalOnly: true, complete: true })
  if (Object.keys(backup.data.college).some(key => !collegeFields.includes(key))) throw new Error('The backup contains unsupported college fields.')
  return { data: personalFields(backup.data), ownerUserId: userId, exportedAt: backup.exportedAt }
}

const recoveryPrefix = id => `fittrack.personal-recovery.v1:${encodeURIComponent(id)}:`
export function restorePersonalBackup(text, userId, storage = globalThis.localStorage) {
  const { data } = parsePersonalBackup(text, userId)
  const key = personalStorageKey(userId)
  const raw = storage.getItem(key)
  const current = readWorkoutState(userId, raw)
  if (getWorkoutStorageError()) throw new Error('Current data could not be read safely. Download the raw data before repairing it.')
  // Keep all local legacy workout fields, including reschedules, unchanged.
  const original = raw === null ? current : JSON.parse(raw)
  const next = { ...original, ...data, nutrition: { ...original.nutrition, ...data.nutrition },
    wellness: { ...original.wellness, ...data.wellness }, college: { ...original.college, ...data.college } }
  const nextRaw = JSON.stringify(next)
  let recoveryKey = recoveryPrefix(userId) + (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`)
  if (storage.getItem(recoveryKey) !== null) throw new Error('Could not create a unique recovery copy.')
  let personalBackup = null
  try { personalBackup = backupFromState(current, userId) } catch { /* raw copy still preserves the original */ }
  const recovery = JSON.stringify({ format: 'fittrack-personal-recovery', ownerUserId: userId, createdAt: new Date().toISOString(), raw, personalBackup })
  try {
    storage.setItem(recoveryKey, recovery)
    if (storage.getItem(recoveryKey) !== recovery) throw new Error('Recovery verification failed.')
  } catch { throw new Error('Could not create and verify a recovery copy. Nothing was restored.') }
  if (storage.getItem(key) !== raw) throw new Error('Personal data changed during restore. Nothing was replaced. Try again.')
  try {
    storage.setItem(key, nextRaw)
    if (storage.getItem(key) !== nextRaw) throw new Error('Verification failed')
  } catch {
    // Roll back only our own complete write. Never overwrite a concurrent change.
    try {
      if (raw !== null && storage.getItem(key) === nextRaw) {
        storage.setItem(key, raw)
        if (storage.getItem(key) === raw) throw new Error('RESTORE_ROLLED_BACK')
      }
    } catch (error) {
      if (error.message === 'RESTORE_ROLLED_BACK') throw new Error('Restore failed. Your previous data was recovered.')
    }
    throw new Error('Restore could not be verified. A recovery copy was kept; reload before making changes.')
  }
  return recoveryKey
}

export function latestPersonalRecovery(userId, storage = globalThis.localStorage) {
  requireUser(userId)
  let latest = null
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i)
    if (!key?.startsWith(recoveryPrefix(userId))) continue
    try {
      const value = JSON.parse(storage.getItem(key))
      if (value.format === 'fittrack-personal-recovery' && value.ownerUserId === userId &&
          (!latest || value.createdAt > latest.createdAt)) latest = value
    } catch { /* retain damaged copies without exposing them */ }
  }
  return latest
}

export function backupSummary(data) {
  return {
    workoutDays: Object.keys(data.plans || {}).length,
    workoutDates: Object.keys(data.records || {}).length,
    weights: data.weights?.length || 0,
    foods: Object.values(data.nutrition?.foodLogsByDate || {}).reduce((total, rows) => total + (Array.isArray(rows) ? rows.length : 0), 0),
    goals: data.goals?.length || 0,
  }
}
