import { useState } from 'react'
import { useWorkoutCloudContext } from '../../workspace/WorkoutCloudContext'
import { useWorkoutToday } from '../../hooks/useWorkoutToday'
import { isWorkoutEditable } from '../../lib/workoutSyncState'
import { WEEKDAYS } from '../../data/workoutPlan'

function scheduleOn(state, day, date) {
  const events = (state.scheduleHistory?.[day] || []).filter(event => event.date <= date)
    .sort((a, b) => a.date.localeCompare(b.date))
  return events.length ? !!events.at(-1).scheduled : !!(state.scheduleBaseline?.[day] ?? state.plans?.[day]?.scheduled)
}

export default function WorkoutPreferences() {
  const cloud = useWorkoutCloudContext()
  const today = useWorkoutToday(cloud.timezone)
  const [draft, setDraft] = useState(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const state = cloud.workoutState
  const editable = isWorkoutEditable(cloud.status) && !!cloud.workoutVersion && !!today && !busy

  function start(day) {
    const date = today
    setDraft({ day, date, scheduled: scheduleOn(state, day, date), version: cloud.workoutVersion })
    setMessage('')
  }
  async function save(event) {
    event.preventDefault()
    if (!editable || !draft || draft.version !== cloud.workoutVersion) return
    setBusy(true)
    try {
      const result = await cloud.saveWorkout('schedule', {
        date: draft.date, day_of_week: WEEKDAYS.indexOf(draft.day) + 1, scheduled: draft.scheduled,
      }, draft.version)
      if (result.status === 'saved') {
        setDraft(null)
        setMessage(result.refreshed === false ? 'Saved. Refresh workouts before editing again.' : 'Workout schedule saved.')
      } else setMessage('The schedule changed or is unavailable. Refresh and review before saving.')
    } catch (error) {
      setMessage(error.message || 'Could not save the schedule.')
    } finally { setBusy(false) }
  }

  const statusText = {
    loading: 'Loading shared workouts…', refreshing: 'Refreshing shared workouts…',
    saving: 'Saving schedule…', offline: 'Offline. Schedule changes are unavailable.',
    conflict: 'The schedule changed. Refresh and review before editing.',
    review_required: 'Refresh and review the latest schedule before editing.',
    error: cloud.error?.message || 'Workout data could not be loaded.',
    idle: 'Waiting for workspace data.',
  }
  return <div className="settings-panel">
    <p>Choose which days are workout days. Changes apply from the date you select and keep past sessions intact.</p>
    {statusText[cloud.status] && <p role="status">{statusText[cloud.status]}</p>}
    {message && <p role="status">{message}</p>}
    {!state || !today ? <p>Schedule data is not available yet.</p> : <>
      <div className="settings-schedule-list">
        {WEEKDAYS.filter(day => state.plans?.[day]).map(day => <div className="settings-schedule-row" key={day}>
          <span><strong>{day}</strong><small>{scheduleOn(state, day, today) ? 'Workout day' : 'Rest day'}</small></span>
          <button type="button" className="secondary-button" disabled={!editable || !!draft} onClick={() => start(day)}>Edit</button>
        </div>)}
        {!Object.keys(state.plans || {}).length && <p>No workout plans are available in this workspace.</p>}
      </div>
      {draft && <form className="settings-form" onSubmit={save}>
        <h3>Edit {draft.day}</h3>
        <label className="settings-field">Effective from
          <input type="date" required min={today} value={draft.date} disabled={!editable} onChange={e => {
            const date = e.target.value
            setDraft({ ...draft, date, scheduled: draft.changed || !date ? draft.scheduled : scheduleOn(state, draft.day, date) })
          }}/>
        </label>
        <label className="settings-check"><input type="checkbox" checked={draft.scheduled} disabled={!editable} onChange={e => setDraft({ ...draft, scheduled: e.target.checked, changed: true })}/> Workout day</label>
        {draft.version !== cloud.workoutVersion && <p role="alert">This draft is based on an older schedule. Cancel and review the latest schedule before editing again.</p>}
        <div className="settings-actions">
          <button className="primary-button" disabled={!editable || draft.version !== cloud.workoutVersion}>Save schedule</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
        </div>
      </form>}
    </>}
    <button type="button" className="secondary-button" disabled={['loading','refreshing','saving','offline'].includes(cloud.status)} onClick={() => cloud.refresh()}>Refresh schedule</button>
  </div>
}
