import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { getRawWorkoutStorage, getWorkoutStorageError, personalStorageKey, readWorkoutState, writeWorkoutState } from '../data/workoutPlan'
import { PERSONAL_DATA_CHANGED } from '../lib/personalDataMigration'

const PersonalDataContext = createContext(null)

function readAccount(userId) {
  let raw
  try { raw = getRawWorkoutStorage(userId) }
  catch { return { state: readWorkoutState(userId, null), error: { message: 'Browser storage is unavailable.', raw: null, readOnly: true }, raw: null } }
  const state = readWorkoutState(userId, raw)
  const error = getWorkoutStorageError()
  if (error) return { state, error: { ...error, readOnly: true }, raw: error.raw }
  return { state, error: null, raw }
}

function AccountData({ userId, children }) {
  const [snapshot, setSnapshot] = useState(() => readAccount(userId))
  const current = useRef(snapshot)
  const active = useRef(false)
  const publish = useCallback(next => { current.current = next; setSnapshot(next) }, [])
  const reload = useCallback(() => {
    if (active.current) publish(readAccount(userId))
  }, [userId, publish])

  useLayoutEffect(() => {
    active.current = true
    const onStorage = event => {
      if (event.key === null || event.key === personalStorageKey(userId)) reload()
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener(PERSONAL_DATA_CHANGED, reload)
    return () => {
      active.current = false
      window.removeEventListener('storage', onStorage)
      window.removeEventListener(PERSONAL_DATA_CHANGED, reload)
    }
  }, [userId, reload])

  // Commit before publishing. Failed writes never appear as saved in the UI.
  const update = useCallback(updater => {
    if (!active.current || current.current.error?.readOnly) return
    const previous = current.current
    try {
      if (getRawWorkoutStorage(userId) !== previous.raw) {
        publish({ ...readAccount(userId), notice: 'Personal data changed in another tab. Review it before editing again.' })
        return
      }
      const state = typeof updater === 'function' ? updater(previous.state) : updater
      writeWorkoutState(state, userId)
      publish({ state, raw: JSON.stringify(state), error: null })
    } catch {
      publish({ ...previous, error: { message: 'Could not save personal data. Your changes were not saved.', raw: previous.raw } })
    }
  }, [userId, publish])

  const readBlocked = !!snapshot.error?.readOnly
  return <PersonalDataContext.Provider value={[snapshot.state, update, snapshot.error]}>
    {(snapshot.error || snapshot.notice) && <div className="personal-storage-notice" role="alert">
      {snapshot.error ? (readBlocked ? 'Personal data could not be read safely. Existing data has been kept.' : snapshot.error.message) : snapshot.notice}
      {' '}<button type="button" onClick={reload}>Reload personal data</button>
    </div>}
    {children}
  </PersonalDataContext.Provider>
}

export function PersonalDataProvider({ children }) {
  const { user } = useAuth()
  return user?.id ? <AccountData key={user.id} userId={user.id}>{children}</AccountData> : children
}

export function usePersonalData() {
  const value = useContext(PersonalDataContext)
  if (!value) throw new Error('Personal data requires a signed-in account.')
  return value
}
