import { personalStorageKey, STORAGE_KEY } from '../data/workoutPlan.js'
import { parseWorkoutBackup } from './workoutBackup.js'

const CLAIM_KEY = 'fittrack.legacy-claim.v1'
const backupKey = id => `fittrack.legacy-backup.v1:${encodeURIComponent(id)}`
export const PERSONAL_DATA_CHANGED = 'fittrack-personal-data-changed'

export function legacyClaimAvailable(userId, storage) {
  try {
    storage ??= globalThis.localStorage
    if (!userId || !storage) return false
    const owner = storage.getItem(CLAIM_KEY)
    return (!owner || owner === userId) && storage.getItem(STORAGE_KEY) !== null &&
      storage.getItem(personalStorageKey(userId)) === null
  } catch { return false }
}

// Legacy records have no account ID. Never assign them automatically. The user
// must explicitly attest ownership, and the original key is always retained.
export async function claimLegacyPersonalData(userId, confirmed, options = {}) {
  const destination = personalStorageKey(userId)
  if (!confirmed) throw new Error('Confirm that the original browser data belongs to you first.')
  const storage = options.storage ?? globalThis.localStorage
  const locks = options.locks ?? globalThis.navigator?.locks
  if (!storage || !locks?.request) throw new Error('Safe migration is unavailable in this browser. Keep the original data and use a verified backup.')
  return locks.request('fittrack-legacy-personal-claim', async () => {
    const owner = storage.getItem(CLAIM_KEY)
    if (owner && owner !== userId) throw new Error('The legacy data has already been assigned to another account.')
    const raw = storage.getItem(STORAGE_KEY)
    if (raw === null) throw new Error('No legacy browser data was found.')
    if (storage.getItem(destination) !== null) throw new Error('This account already has personal data. Nothing was replaced.')
    const original = JSON.parse(raw)
    if (original?.ownerUserId && original.ownerUserId !== userId) throw new Error('The original record belongs to a different account.')
    parseWorkoutBackup(JSON.stringify({ format: 'fittrack-backup', backupVersion: 1, storageKey: STORAGE_KEY, data: original }))
    const backup = storage.getItem(backupKey(userId))
    if (backup !== null && backup !== raw) throw new Error('The legacy data changed after the backup. Nothing was replaced.')
    if (backup === null) storage.setItem(backupKey(userId), raw)
    if (storage.getItem(backupKey(userId)) !== raw) throw new Error('Could not verify the recovery backup.')
    // Reserve ownership before copying. A failed copy can be retried by this
    // account, while another account cannot claim the same original.
    if (!owner) storage.setItem(CLAIM_KEY, userId)
    storage.setItem(destination, raw)
    if (storage.getItem(destination) !== raw) throw new Error('Could not verify the migrated record. The original and backup remain intact.')
    return true
  })
}
