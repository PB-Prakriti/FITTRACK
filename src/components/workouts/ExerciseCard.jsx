import { Check, Clock3, MoreHorizontal, Trash2 } from 'lucide-react'

export default function ExerciseCard({ exercise, checked, onToggle, editing, disabled = false, onChange, onRemove }) {
  const prescription = exercise.unit === 'reps'
    ? `${exercise.sets} sets x ${exercise.quantity} reps`
    : `${exercise.sets} x ${exercise.quantity} ${exercise.unit}`
  return <article className={`exercise-card ${checked ? 'exercise-complete' : ''}`}>
    <button type="button" className="exercise-check" aria-label={`${checked ? 'Uncheck' : 'Check'} ${exercise.name}`} role="checkbox" aria-checked={checked} onClick={onToggle} disabled={editing || disabled}>
      {checked && <Check size={16} strokeWidth={2.5} />}
    </button>
    {editing ? <div className="exercise-editor">
      <label className="exercise-name-field"><span>EXERCISE</span><input disabled={disabled} value={exercise.name} onChange={event => onChange({ name: event.target.value })} /></label>
      <label><span>SETS</span><input disabled={disabled} type="number" min="1" step="1" value={exercise.sets} onChange={event => onChange({ sets: Math.max(1, Math.trunc(Number(event.target.value))) })} /></label>
      <label><span>AMOUNT</span><input disabled={disabled} type="number" min="1" value={exercise.quantity} onChange={event => onChange({ quantity: Math.max(1, Number(event.target.value)) })} /></label>
      <label><span>UNIT</span><select disabled={disabled} value={exercise.unit} onChange={event => onChange({ unit: event.target.value })}><option value="reps">reps</option><option value="sec">sec</option><option value="min">min</option></select></label>
      <button type="button" disabled={disabled} className="remove-exercise" onClick={onRemove} aria-label={`Remove ${exercise.name}`}><Trash2 size={16} /></button>
    </div> : <div className="exercise-details"><div className="exercise-name">{exercise.name}</div><div className="exercise-prescription"><span><MoreHorizontal size={14} /> {prescription}</span>{exercise.note && <span className="exercise-note"><Clock3 size={13} /> {exercise.note}</span>}</div></div>}
    {!editing && <span className="exercise-index">{checked ? <Check size={15} /> : <span>READY</span>}</span>}
  </article>
}
