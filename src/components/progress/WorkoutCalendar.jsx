import { useEffect, useMemo, useState } from 'react'
import { CalendarDays, Check, ChevronLeft, ChevronRight, CircleHelp, CirclePause, Dumbbell } from 'lucide-react'
import { fromDateKey, localDateKey } from '../../data/workoutPlan'
import { getCalendarDates, getDateDetails, getDateStatus } from '../../lib/progressAnalytics'

const weekdayLabels = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']
const statusLabels = { completed: 'Completed', missed: 'Missed', pending: 'Pending', rest: 'Rest day', unscheduled: 'Unscheduled', moved: 'Moved' }
const dateText = date => new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(date)

export default function WorkoutCalendar({ state, today, selectedDate, onSelect }) {
  const [month, setMonth] = useState(() => { const date = fromDateKey(today); return new Date(date.getFullYear(), date.getMonth(), 1, 12) })
  useEffect(() => {
    const selected = fromDateKey(selectedDate)
    setMonth(previous => previous.getFullYear() === selected.getFullYear() && previous.getMonth() === selected.getMonth()
      ? previous : new Date(selected.getFullYear(), selected.getMonth(), 1, 12))
  }, [selectedDate])
  const dates = useMemo(() => getCalendarDates(month.getFullYear(), month.getMonth()), [month])
  const monthTitle = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(month)
  function shiftMonth(amount) {
    const next = new Date(month.getFullYear(), month.getMonth() + amount, 1, 12)
    setMonth(next)
    const chosen = fromDateKey(selectedDate)
    if (chosen.getFullYear() !== next.getFullYear() || chosen.getMonth() !== next.getMonth()) onSelect(localDateKey(next))
  }
  const monthCounts = dates.filter(Boolean).reduce((counts, item) => {
    const status = getDateStatus(state, item.key, today)
    counts[status] += 1
    return counts
  }, { completed: 0, missed: 0, pending: 0, rest: 0, unscheduled: 0, moved: 0 })
  const detail = getDateDetails(state, selectedDate, today)
  const checked = new Set(detail.record?.completedExerciseIds || [])

  return <section className="panel progress-calendar-panel">
    <div className="panel-heading progress-calendar-heading"><div><div className="eyebrow">CONSISTENCY, AT A GLANCE</div><h3>Workout calendar</h3></div><div className="calendar-month-controls"><button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)}><ChevronLeft size={16} /></button><strong>{monthTitle}</strong><button type="button" aria-label="Next month" onClick={() => shiftMonth(1)}><ChevronRight size={16} /></button></div></div>
    <div className="calendar-layout">
      <div className="calendar-main"><div className="calendar-weekday-row">{weekdayLabels.map(day => <span key={day}>{day}</span>)}</div>
        <div className="calendar-grid">{dates.map((item, index) => item ? (() => {
          const status = getDateStatus(state, item.key, today)
          const selected = item.key === selectedDate
          const isToday = item.key === today
          return <button key={item.key} type="button" className={`calendar-day status-${status} ${selected ? 'is-selected' : ''} ${isToday ? 'is-today' : ''}`} aria-label={`${dateText(item.date)}: ${statusLabels[status]}`} aria-pressed={selected} onClick={() => onSelect(item.key)}>
            <span className="calendar-day-number">{item.date.getDate()}</span><span className="calendar-day-status">{status === 'completed' ? <Check size={12} /> : status === 'rest' ? <CirclePause size={11} /> : status === 'missed' ? 'MISS' : status === 'moved' ? 'MOVED' : status === 'pending' ? <i /> : null}</span>
          </button>
        })() : <span key={`blank-${index}`} className="calendar-blank" />)}</div>
        <div className="calendar-legend"><span><i className="legend-dot completed" />Completed</span><span><i className="legend-dot missed" />Missed</span><span><i className="legend-dot pending" />Pending</span><span><i className="legend-dot rest" />Rest</span><span><i className="legend-dot unscheduled" />Unscheduled</span></div>
        <div className="calendar-month-summary"><span>{monthCounts.completed} complete</span><span>{monthCounts.missed} missed</span><span>{monthCounts.pending} pending</span></div>
      </div>
      <aside className="calendar-detail-card"><div className="calendar-detail-head"><div className={`calendar-detail-icon status-${detail.status}`}>{detail.status === 'completed' ? <Check size={17} /> : detail.status === 'rest' ? <CirclePause size={17} /> : detail.status === 'unscheduled' ? <CircleHelp size={17} /> : <CalendarDays size={17} />}</div><span className={`calendar-status-pill status-${detail.status}`}>{statusLabels[detail.status]}</span></div>
        <div className="eyebrow">{detail.day.toUpperCase()}</div><h4>{dateText(detail.date)}</h4><h3>{detail.plan?.title || 'Workout plan unavailable'}</h3>
        {detail.status === 'moved' ? <p className="calendar-detail-copy">Workout moved to {detail.movedFrom?.targetDate}.</p> : detail.status === 'rest' ? <p className="calendar-detail-copy">{detail.plan?.restNote || 'Rest and recovery day.'}</p> : detail.status === 'unscheduled' ? <p className="calendar-detail-copy">No workout was scheduled for this date.</p> : <>
          <p className="calendar-detail-copy">{detail.status === 'completed' ? 'Workout completed.' : detail.status === 'missed' ? 'This scheduled workout was not completed.' : detail.record ? 'Saved workout in progress.' : selectedDate > today ? 'Upcoming scheduled workout.' : 'Scheduled workout, not started yet.'}</p>
          <div className="calendar-detail-exercises">{(detail.plan?.exercises || []).map(exercise => <div key={exercise.id} className="calendar-detail-exercise"><span className={checked.has(exercise.id) ? 'detail-check checked' : 'detail-check'}>{checked.has(exercise.id) && <Check size={10} />}</span><span>{exercise.name}</span><small>{exercise.sets ?? '—'} x {exercise.quantity ?? '—'} {exercise.unit}</small></div>)}</div>
          {detail.plan && !detail.plan.exercises?.length && <div className="calendar-empty-detail"><Dumbbell size={17} /> No exercises in this plan.</div>}
        </>}
      </aside>
    </div>
  </section>
}
