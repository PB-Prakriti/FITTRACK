import { useMemo, useState } from 'react'
import { Activity, Clock3 } from 'lucide-react'
import { getExerciseHistory } from '../../lib/progressAnalytics'

const prettyDate = key => new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${key}T12:00:00`))

export default function ExerciseHistory({ state, today }) {
  const [filter, setFilter] = useState('')
  const entries = useMemo(() => getExerciseHistory(state, today), [state, today])
  const exerciseNames = [...new Set(entries.map(entry => entry.name))].sort((a, b) => a.localeCompare(b))
  const visible = filter ? entries.filter(entry => entry.name === filter) : entries
  return <section className="panel exercise-history-panel">
    <div className="panel-heading"><div><div className="eyebrow">YOUR TRAINING LOG</div><h3>Exercise history</h3></div><div className="history-count"><Activity size={14} />{entries.length} completed {entries.length === 1 ? 'exercise' : 'exercises'}</div></div>
    <div className="exercise-history-intro"><p>Exercise details come from the saved completion records.</p><label className="exercise-filter"><span className="sr-only">Filter exercise history</span><select value={filter} onChange={event => setFilter(event.target.value)}><option value="">All exercises</option>{exerciseNames.map(name => <option value={name} key={name}>{name}</option>)}</select></label></div>
    {visible.length ? <div className="exercise-history-list">{visible.map(entry => <article className="exercise-history-row" key={entry.id}><div className="history-date-mark"><Clock3 size={14} /></div><div className="history-exercise-main"><strong>{entry.name}</strong><span>{prettyDate(entry.date)}{entry.day ? ` / ${entry.day}` : ''}</span>{entry.note && <span>{entry.note}</span>}<span>{entry.completedAt || 'Completion time not recorded'}</span></div><div className="history-prescription"><b>{entry.sets ?? '—'} x {entry.quantity ?? '—'} {entry.unit}</b><small>completed</small></div></article>)}</div> : <div className="exercise-history-empty"><div className="empty-icon"><Activity size={19} /></div><h4>{filter ? 'No completed entries for this exercise yet.' : 'No completed exercises recorded yet.'}</h4><p>Check off exercises in the workout planner to build your history.</p></div>}
  </section>
}
