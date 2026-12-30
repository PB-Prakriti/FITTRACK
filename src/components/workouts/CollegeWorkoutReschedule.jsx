import { useRef, useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { collegeMoveError, collegeMovePayload, collegeWorkoutView } from '../../lib/collegeWorkout'
import WorkoutCloudNotice from '../progress/WorkoutCloudNotice'
import { isWorkoutEditable } from '../../lib/workoutSyncState'

export default function CollegeWorkoutReschedule({ date, today, cloud, minutes }) {
  const view = collegeWorkoutView(cloud.workoutState, date)
  const [draft, setDraft] = useState(null)
  const [feedback, setFeedback] = useState(null)
  const [saving, setSaving] = useState(false)
  const lock = useRef(false)
  const blocked = saving || !isWorkoutEditable(cloud.status) || !cloud.workoutVersion || !today
  const source = draft?.source || view?.sourceDate
  const validation = draft?.target ? collegeMoveError(cloud.workoutState, source, draft.target, today) : null
  const restriction = view && (view.sourceDate < today || view.recorded)
  const canEdit = !blocked && !!view?.scheduled && !restriction

  async function submit(cancel = false) {
    if (lock.current || !canEdit) return
    const from = cancel ? view.sourceDate : draft?.source
    const target = cancel ? null : draft?.target
    const version = cancel ? cloud.workoutVersion : draft?.version
    const problem = collegeMoveError(cloud.workoutState, from, target, today)
    if (problem) { setFeedback({ kind: 'error', text: problem }); return }
    lock.current = true
    setSaving(true)
    setFeedback(null)
    try {
      const result = await cloud.saveWorkout('reschedule',
        collegeMovePayload(from, target, cancel ? null : draft.minutes), version)
      if (result.status === 'conflict') {
        setFeedback({ kind: 'conflict', text: 'Workout changes conflicted. Refresh and review before trying again.' })
      } else if (result.status === 'not_found') {
        setFeedback({ kind: 'error', text: 'That workout move is no longer available.' })
      } else if (result.status === 'saved') {
        setDraft(null)
        setFeedback({ kind: result.refreshed === false ? 'error' : 'saved',
          text: result.refreshed === false ? 'Saved. Refresh before making another change.' : cancel ? 'Workout move cancelled.' : 'Workout move saved.' })
      }
    } catch (error) {
      setFeedback({ kind: 'error', text: error.message || 'Could not save the workout move.' })
    } finally {
      lock.current = false
      setSaving(false)
    }
  }

  function changeTarget(target) {
    if (!canEdit) return
    setFeedback(null)
    setDraft(previous => previous ? { ...previous, target } : {
      source: view.sourceDate, target, version: cloud.workoutVersion,
      minutes: view.move ? view.move.sessionMinutes : minutes,
    })
  }
  async function refresh() {
    if (saving) return
    setDraft(null)
    setFeedback(null)
    const ok = await cloud.refresh()
    if (!ok) setFeedback({ kind: 'error', text: 'Could not refresh shared workouts.' })
  }

  return <>
    <WorkoutCloudNotice {...cloud} refresh={refresh} />
    {feedback && <p role={feedback.kind === 'saved' ? 'status' : 'alert'}>{feedback.text}</p>}
    {view?.scheduled && <div className="reschedule-controls">
      <label className="fit-field">Move session to<input type="date" disabled={!canEdit}
        min={view.sourceDate} value={draft?.target ?? view.move?.targetDate ?? ''}
        onChange={event => changeTarget(event.target.value)} /></label>
      <button type="button" className="mini-action" disabled={!canEdit || !draft?.target || !!validation}
        onClick={() => void submit()}><CalendarDays size={14}/>{view.move ? 'Change move' : 'Reschedule'}</button>
      {draft && <button type="button" className="text-danger" disabled={saving} onClick={() => { setDraft(null); setFeedback(null) }}>Discard edit</button>}
      {view.move && <button type="button" className="text-danger" disabled={!canEdit || !!draft} onClick={() => void submit(true)}>Undo move</button>}
      {restriction && <p className="college-hint">Past moves and moves with recorded sessions cannot be changed.</p>}
      {validation && <p role="alert">{validation}</p>}
    </div>}
  </>
}
