const DEFAULTS = Object.freeze({ displayName: '', weightUnit: 'kg' })
const EVENT = 'fittrack-profile-preferences'
const keyFor = id => 'fittrack.profile.v1:' + id

export function readPersonalPreferences(userId) {
  if (!userId) return DEFAULTS
  try {
    const value = JSON.parse(localStorage.getItem(keyFor(userId)) || '{}')
    return { displayName: typeof value.displayName === 'string' ? value.displayName : '',
      weightUnit: value.weightUnit === 'lb' ? 'lb' : 'kg' }
  } catch { return DEFAULTS }
}

export function savePersonalPreferences(userId, preferences) {
  if (!userId) throw new Error('Sign in to save your preferences.')
  const existing = localStorage.getItem(keyFor(userId))
  if (existing !== null) {
    const parsed = JSON.parse(existing)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Existing preferences could not be read safely.')
  }
  const value = { displayName: String(preferences.displayName || '').trim().slice(0, 60),
    weightUnit: preferences.weightUnit === 'lb' ? 'lb' : 'kg' }
  localStorage.setItem(keyFor(userId), JSON.stringify(value))
  window.dispatchEvent(new Event(EVENT))
  return value
}

export function subscribePersonalPreferences(listener) {
  window.addEventListener('storage', listener)
  window.addEventListener(EVENT, listener)
  return () => { window.removeEventListener('storage', listener); window.removeEventListener(EVENT, listener) }
}

export const displayWeight = (kg, unit) => unit === 'lb' ? Number(kg) * 2.2046226218 : Number(kg)
export const storedWeight = (amount, unit) => unit === 'lb' ? Number((Number(amount) / 2.2046226218).toFixed(3)) : Number(amount)
