import { useRef, useState } from 'react'
import { CalendarDays, Check, ChevronLeft, ChevronRight, CircleCheck, CirclePause, Clock3, Dumbbell, Plus, RotateCcw, Settings2, Sparkles } from 'lucide-react'
import { PageHeading } from '../components/Layout'
import ExerciseCard from '../components/workouts/ExerciseCard'
import ConfirmDialog from '../components/workouts/ConfirmDialog'
import { addDays, fromDateKey, localDateKey, newExercise, weekDates, WEEKDAYS } from '../data/workoutPlan'
import { planPayload, plannerDay, sessionPayload, workspaceToday } from '../lib/workoutPlanner'
import { isWorkoutEditable } from '../lib/workoutSyncState'
import { useWorkoutCloudContext } from '../workspace/WorkoutCloudContext'

const dateLabel = date => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(date)
const fullDateLabel = date => new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(date)
const weekdayFor = key => WEEKDAYS[(fromDateKey(key).getDay() + 6) % 7]

export default function Workouts() {
  const { workoutState: state, workoutVersion: version, timezone, status, error, refresh, saveWorkout } = useWorkoutCloudContext()
  const [selectedKey, setSelectedDate] = useState(null)
  const [draft, setDraft] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [move, setMove] = useState(null)
  const [feedback, setFeedback] = useState(null)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  let today = null
  try { if (timezone) today = workspaceToday(timezone) } catch { /* Invalid timezone keeps writes disabled. */ }
  const selectedDate = selectedKey || today || localDateKey()
  const days = weekDates(fromDateKey(selectedDate))
  const weekday = weekdayFor(selectedDate)
  const view = state?.plans?.[weekday] ? plannerDay(state, selectedDate, weekday) : null
  const { record, planDay, plan, display, scheduled, movedFrom, movedTo } = view || {}
  const exercises = Array.isArray(display?.exercises) ? display.exercises : []
  const checkedIds = record?.completedExerciseIds || []
  const checkedCount = exercises.filter(item => checkedIds.includes(item.id)).length
  const completed = !!record?.completed
  const future = !!today && selectedDate > today
  const sessionReadOnly = !today || selectedDate !== today || completed
  const blocked = busy || !isWorkoutEditable(status) || !version || !today
  const draftChanged = !!draft && draft.version !== version
  const progress = completed ? 100 : exercises.length ? Math.round(checkedCount / exercises.length * 100) : 0
  const allChecked = exercises.length > 0 && checkedCount === exercises.length

  function changeDate(key) {
    if (draft || move || busy) return
    setSelectedDate(key)
    setConfirm(null)
    setFeedback(null)
  }
  function shiftWeek(direction) {
    changeDate(localDateKey(addDays(fromDateKey(selectedDate), direction * 7)))
  }
  async function submit(operation, payload, editVersion) {
    if (lock.current || blocked) return false
    lock.current = true
    setBusy(true)
    setFeedback(null)
    try {
      const result = await saveWorkout(operation, payload, editVersion)
      if (result.status === 'conflict') {
        setFeedback({ kind: 'conflict', text: 'Another member changed the workouts. Refresh and review before saving again.' })
        return false
      }
      if (result.status === 'not_found') {
        setFeedback({ kind: 'error', text: 'That workout record is no longer available.' })
        return false
      }
      if (result.status === 'saved') {
        setFeedback({ kind: result.refreshed === false ? 'error' : 'saved',
          text: result.refreshed === false ? 'Saved. Refresh before editing again.' : 'Workout changes saved.' })
        return true
      }
      return false
    } catch (failure) {
      setFeedback({ kind: 'error', text: failure.message || 'Could not save workout changes.' })
      return false
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  async function reload() {
    if (lock.current) return
    setMove(null)
    setConfirm(null)
    setFeedback(null)
    const ok = await refresh()
    if (!ok) setFeedback({ kind: 'error', text: 'Could not refresh workouts. Check your connection and try again.' })
  }
  function toggleExercise(id) {
    if (blocked || draft || sessionReadOnly || !scheduled) return
    const ids = checkedIds.includes(id) ? checkedIds.filter(item => item !== id) : [...checkedIds, id]
    void submit('session', sessionPayload(selectedDate, ids), version)
  }
  function startDraft() {
    if (!blocked && plan) setDraft({ day: planDay, plan: structuredClone(plan), version })
  }
  function updateDraft(updater) {
    if (blocked) return
    setDraft(previous => previous ? { ...previous, plan: updater(previous.plan) } : previous)
  }
  function updateExercise(id, patch) {
    updateDraft(current => ({ ...current, exercises: current.exercises.map(item => item.id === id ? { ...item, ...patch } : item) }))
  }
  async function saveDraft() {
    if (!draft) return
    if (await submit('plan', planPayload(draft.day, draft.plan), draft.version)) setDraft(null)
  }
  function ask(type) {
    if (!blocked) setConfirm({ type, version, date: selectedDate, ids: [...checkedIds] })
  }
  async function confirmAction() {
    if (!confirm) return
    const action = confirm
    setConfirm(null)
    if (action.type === 'finish') await submit('session', sessionPayload(action.date, action.ids, true), action.version)
    if (action.type === 'reset') await submit('reset', { date: action.date }, action.version)
    if (action.type === 'cancelMove') await submit('reschedule', { date: action.date, target_date: null }, action.version)
  }
  function toggleSchedule() {
    if (blocked || draft || movedFrom || movedTo || selectedDate < today) return
    void submit('schedule', { date: selectedDate, day_of_week: WEEKDAYS.indexOf(weekday) + 1, scheduled: !scheduled }, version)
  }
  function startMove() {
    if (!blocked) setMove({ date: selectedDate, target: '', version })
  }
  async function saveMove() {
    if (!move?.target) return
    if (await submit('reschedule', { date: move.date, target_date: move.target }, move.version)) setMove(null)
  }

  return <>
    <PageHeading kicker="PLAN YOUR WEEK" title={<>Workout <span className="lime">planner.</span></>}>
      <div className="planner-date-controls">
        <button type="button" className="date-step" aria-label="Previous week" disabled={!!draft || !!move || busy} onClick={() => shiftWeek(-1)}><ChevronLeft size={17} /></button>
        <label className="date-button planner-date-picker"><CalendarDays size={16} /><span>{dateLabel(fromDateKey(days[0].key))} - {dateLabel(fromDateKey(days[6].key))}</span><input aria-label="Choose a workout date" type="date" disabled={!!draft || !!move || busy} value={selectedDate} onChange={event => { if (event.target.value) changeDate(event.target.value) }} /></label>
        <button type="button" className="date-step" aria-label="Next week" disabled={!!draft || !!move || busy} onClick={() => shiftWeek(1)}><ChevronRight size={17} /></button>
      </div>
    </PageHeading>
    <div role="status" aria-live="polite" className="workout-storage-note">
      {status === 'saving' || busy ? 'Saving workout…' : status === 'offline' ? 'Offline. Workouts are read-only until you reconnect.'
        : status === 'loading' || status === 'idle' ? 'Loading shared workouts…' : status === 'refreshing' ? 'Refreshing shared workouts…'
        : status === 'saved' ? 'Workout changes saved and synced.'
        : status === 'conflict' ? 'Workout conflict. Refresh and review before editing.'
        : status === 'review_required' || status === 'error' ? error?.message || 'Refresh and review your workouts.'
        : 'Shared workspace workouts'}
    </div>
    {feedback && <p role={feedback.kind === 'saved' ? 'status' : 'alert'}>{feedback.text}</p>}
    <button type="button" className="secondary-button" disabled={busy || status === 'refreshing' || status === 'loading' || status === 'offline'} onClick={reload}>Refresh workouts</button>
    {!view ? <p>{status === 'ready' ? 'No workout plans are available in this workspace.' : 'Workout data will appear when the workspace is available.'}</p> : <>
    <div className="workout-week-tabs" role="tablist" aria-label="Workout days">
      {days.map(({ day, key, date }) => {
        const dayView = plannerDay(state, key, day)
        return <button type="button" role="tab" aria-selected={selectedDate === key} key={key} disabled={!!draft || !!move || busy} onClick={() => changeDate(key)} className={'workout-week-tab ' + (selectedDate === key ? 'selected' : '') + (!dayView.scheduled ? ' rest-tab' : '')}>
          <span className="workout-tab-name">{day.slice(0, 3)}</span><b>{date.getDate()}</b>
          <span className="workout-tab-mark">{dayView.record?.completed ? <Check size={13} /> : dayView.movedFrom ? 'MOVED' : dayView.scheduled ? <i /> : 'OFF'}</span>
        </button>
      })}
    </div>
    <section className="workout-session-card">
      <div className="workout-session-heading">
        <div className="workout-session-title">
          <div className="eyebrow">{fullDateLabel(fromDateKey(selectedDate)).toUpperCase()}</div>
          {draft ? <label className="workout-title-edit"><span className="sr-only">Workout title</span><input disabled={blocked} value={draft.plan.title} onChange={event => updateDraft(p => ({ ...p, title: event.target.value }))} /></label> : <h2>{display?.title || 'Workout snapshot unavailable'}</h2>}
          <p>{scheduled ? exercises.length + ' exercises in this session' : display?.restNote || 'Rest day / complete muscle recovery'}</p>
        </div>
        <div className="workout-heading-actions">
          {!draft && !movedFrom && !movedTo && <button type="button" disabled={blocked || !!move || selectedDate < today} className={'schedule-toggle ' + (scheduled ? 'is-scheduled' : '')} aria-pressed={!!scheduled} onClick={toggleSchedule}>
            {scheduled ? <CircleCheck size={15} /> : <CirclePause size={15} />}{scheduled ? 'Scheduled' : 'Rest day'}
          </button>}
          {!draft && <button type="button" disabled={blocked || !!move} className="edit-plan-button" onClick={startDraft}><Settings2 size={15} /> Customize</button>}
        </div>
      </div>
      {draft ? <>
        <p className="edit-hint">Editing the {draft.day} plan. Saved session snapshots stay unchanged.</p>
        {draftChanged && <div className="edit-hint" role="alert">
          <p>The workspace changed while you were editing. Your draft is still here. Review the latest plan before keeping your changes.</p>
          <details><summary>Review latest {draft.day} plan</summary>
            <strong>{state?.plans?.[draft.day]?.title || 'Plan unavailable'}</strong>
            <ul>{(state?.plans?.[draft.day]?.exercises || []).map(item => <li key={item.id}>{item.name} · {item.sets} × {item.quantity} {item.unit}</li>)}</ul>
          </details>
          <button type="button" className="secondary-button" disabled={blocked || !state?.plans?.[draft.day]}
            onClick={() => setDraft(previous => ({ ...previous, version }))}>Keep my draft against this version</button>
          <p>Saving afterward will replace the latest plan with your draft.</p>
        </div>}
        {draft.plan.exercises.map(item => <ExerciseCard key={item.id} exercise={item} editing disabled={blocked}
          onChange={patch => updateExercise(item.id, patch)} onRemove={() => updateDraft(p => ({ ...p, exercises: p.exercises.filter(e => e.id !== item.id) }))} />)}
        <button type="button" className="add-exercise-button" disabled={blocked} onClick={() => updateDraft(p => ({ ...p, exercises: [...p.exercises, newExercise()] }))}><Plus size={16} /> Add exercise</button>
        <div className="confirm-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
          <button type="button" className="primary-button" disabled={blocked || draftChanged} onClick={saveDraft}>Save Changes</button>
        </div>
      </> : movedFrom && !record ? <div className="rest-day-panel"><Sparkles size={20} /><div><h3>This workout was moved.</h3><p>Planned for {movedFrom.targetDate}.</p></div>
        <button type="button" className="secondary-button" onClick={() => changeDate(movedFrom.targetDate)}>View rescheduled workout</button>
        <button type="button" disabled={blocked || selectedDate < today} className="secondary-button" onClick={() => ask('cancelMove')}>Cancel move</button>
      </div> : <>
        {!scheduled && !record ? <div className="rest-day-panel"><Sparkles size={20} /><div><h3>Recovery is part of the plan.</h3><p>Rest day / complete muscle recovery.</p></div></div> : <>
          {future && <div className="edit-hint"><Clock3 size={14} /> Future sessions stay pending until their scheduled date.</div>}
          {exercises.length ? <div className="exercise-list">{exercises.map((item, index) => <div className="exercise-row-wrap" key={item.id}>
            <span className="exercise-number">{String(index + 1).padStart(2, '0')}</span>
            <ExerciseCard exercise={item} checked={checkedIds.includes(item.id)} onToggle={() => toggleExercise(item.id)} disabled={blocked || sessionReadOnly || !scheduled || !!move} />
          </div>)}</div> : <div className="exercise-empty"><Dumbbell size={20} /><h3>No exercises in this session.</h3></div>}
          {!!record?.completedExerciseSnapshots?.length && <details className="edit-hint"><summary>Recorded exercise details</summary>
            <ul>{record.completedExerciseSnapshots.map(item => <li key={item.id}>{item.name} · {item.sets ?? '—'} sets · {item.quantity ?? '—'} {item.unit}
              {item.note && ' · ' + item.note}{' · '}{item.completedAt || 'Completion time not recorded'}</li>)}</ul>
          </details>}
          <div className="workout-progress-block">
            <div className="workout-progress-heading"><div><span className="eyebrow">SESSION PROGRESS</span><strong>{checkedCount} <small>of {exercises.length} exercises</small></strong></div><b>{progress}%</b></div>
            <div className="workout-progress-track" role="progressbar" aria-label="Workout completion" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: progress + '%' }} /></div>
            <div className="workout-progress-bottom">{completed ? 'Workout completed and saved' : allChecked ? 'All exercises checked.' : 'Progress is shared with your workspace.'}</div>
          </div>
          <div className="workout-actions"><div className="workout-action-note"><Clock3 size={15} /> {completed ? 'Completed workouts are read-only.' : future ? 'Future workouts cannot be completed early.' : sessionReadOnly ? 'Past workouts are read-only.' : 'Check exercises to save progress.'}</div>
            <div className="workout-action-buttons">
              {record && <button type="button" disabled={blocked || sessionReadOnly || !!move} className="reset-checklist-button" onClick={() => ask('reset')}><RotateCcw size={15} /> Reset checklist</button>}
              <button type="button" className="finish-workout-button" disabled={blocked || sessionReadOnly || !scheduled || !!move} onClick={() => ask('finish')}>{completed ? <><Check size={16} /> Workout complete</> : <>Finish workout <ChevronRight size={16} /></>}</button>
            </div>
          </div>
        </>}
        {!record && scheduled && !movedTo && selectedDate >= today && !move && <button type="button" disabled={blocked} className="secondary-button" onClick={startMove}>Move workout</button>}
        {movedTo && <button type="button" disabled={blocked || movedTo.sourceDate < today} className="secondary-button" onClick={() => setConfirm({ type: 'cancelMove', date: movedTo.sourceDate, version })}>Cancel move</button>}
        {move && <div className="confirm-actions"><label>Move to <input type="date" disabled={blocked} min={localDateKey(addDays(fromDateKey(move.date), 1))} value={move.target} onChange={event => setMove({ ...move, target: event.target.value })} /></label>
          <button type="button" disabled={busy} className="secondary-button" onClick={() => setMove(null)}>Cancel</button>
          <button type="button" disabled={blocked || !move.target || move.target <= move.date} className="primary-button" onClick={saveMove}>Save move</button></div>}
      </>}
    </section>
    </>}
    {confirm?.type === 'finish' && <ConfirmDialog title="Finish this workout?" message={'You have checked ' + checkedCount + ' of ' + exercises.length + ' exercises. Confirm to mark this session complete.'} confirmLabel="Finish workout" onConfirm={confirmAction} onCancel={() => setConfirm(null)} />}
    {confirm?.type === 'reset' && <ConfirmDialog title="Reset this checklist?" message="This removes the saved session and its checkmarks for this date. Your plan stays unchanged." confirmLabel="Reset checklist" onConfirm={confirmAction} onCancel={() => setConfirm(null)} danger />}
    {confirm?.type === 'cancelMove' && <ConfirmDialog title="Cancel this move?" message="The workout will return to its original date." confirmLabel="Cancel move" onConfirm={confirmAction} onCancel={() => setConfirm(null)} />}
  </>
}
