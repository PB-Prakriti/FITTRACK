import { useMemo, useState } from 'react'
import { Activity, CalendarDays, Pencil, Plus, Trash2 } from 'lucide-react'
import { localDateKey } from '../../data/workoutPlan'
import ConfirmDialog from '../workouts/ConfirmDialog'
import { displayWeight, storedWeight } from '../../lib/personalPreferences'

const formatDate = key => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${key}T12:00:00`))
const makeId = () => globalThis.crypto?.randomUUID?.() || `weight-${Date.now()}-${Math.random().toString(16).slice(2)}`

export default function WeightTracker({ weights, onSave, unit = 'kg' }) {
  const formattedWeight = value => displayWeight(value, unit).toFixed(1)
  const [date, setDate] = useState(localDateKey())
  const [value, setValue] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [deleteId, setDeleteId] = useState(null)
  const sorted = useMemo(() => [...weights].sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt || '').localeCompare(String(b.createdAt || ''))), [weights])
  const latest = sorted.at(-1)
  const previous = sorted.length > 1 ? sorted.at(-2) : null

  function saveEntry(event) {
    event.preventDefault()
    const amount = Number(value)
    if (!Number.isFinite(amount) || amount <= 0 || !date) return
    const previousEntry = weights.find(item => item.id === editingId)
    const weight = previousEntry && value === formattedWeight(previousEntry.weight) ? previousEntry.weight : storedWeight(amount, unit)
    const entry = { id: editingId || makeId(), date, weight, createdAt: editingId ? (previousEntry?.createdAt || new Date().toISOString()) : new Date().toISOString() }
    onSave([...weights.filter(item => item.id !== editingId), entry])
    setValue('')
    setEditingId(null)
    setDate(localDateKey())
  }
  function editEntry(entry) {
    setEditingId(entry.id)
    setDate(entry.date)
    setValue(formattedWeight(entry.weight))
  }
  function deleteEntry() {
    onSave(weights.filter(item => item.id !== deleteId))
    if (editingId === deleteId) { setEditingId(null); setValue(''); setDate(localDateKey()) }
    setDeleteId(null)
  }

  const width = 720
  const height = 230
  const pad = { top: 18, right: 24, bottom: 28, left: 48 }
  const values = sorted.map(item => displayWeight(item.weight, unit))
  const low = values.length ? Math.min(...values) : 0
  const high = values.length ? Math.max(...values) : 0
  const range = high === low ? 2 : high - low
  const min = low - (high === low ? 1 : range * 0.12)
  const max = high + (high === low ? 1 : range * 0.12)
  const points = sorted.map((item, index) => ({
    item,
    x: sorted.length === 1 ? width / 2 : pad.left + index * (width - pad.left - pad.right) / (sorted.length - 1),
    y: height - pad.bottom - ((displayWeight(item.weight, unit) - min) / (max - min)) * (height - pad.top - pad.bottom),
  }))

  return <section className="panel weight-tracker-panel">
    <div className="panel-heading"><div><div className="eyebrow">BODY COMPOSITION</div><h3>Weight tracker</h3></div><span className="weight-unit-pill">{unit.toUpperCase()}</span></div>
    <div className="weight-summary-row">
      <div className="weight-summary-card"><span>LATEST ENTRY</span><strong>{latest ? formattedWeight(latest.weight) + ' ' + unit : '--'}</strong><small>{latest ? formatDate(latest.date) : 'No weight recorded yet'}</small></div>
      <div className="weight-summary-card"><span>PREVIOUS ENTRY</span><strong>{previous ? formattedWeight(previous.weight) + ' ' + unit : '--'}</strong><small>{previous ? formatDate(previous.date) : 'Add another entry to compare'}</small></div>
    </div>
    <div className="weight-chart-wrap">
      {sorted.length ? <><svg className="weight-history-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Weight history with ${sorted.length} recorded entries`}>
        {[0, 1, 2, 3].map(step => { const y = pad.top + step * (height - pad.top - pad.bottom) / 3; const label = max - step * (max - min) / 3; return <g key={step}><line x1={pad.left} y1={y} x2={width - pad.right} y2={y} className="weight-chart-gridline" /><text x={pad.left - 9} y={y + 4} textAnchor="end" className="weight-chart-label">{label.toFixed(1)}</text></g> })}
        {points.length > 1 && <polyline className="weight-chart-line" points={points.map(point => `${point.x},${point.y}`).join(' ')} />}
        {points.map(point => <circle key={point.item.id} cx={point.x} cy={point.y} r="5" className="weight-chart-point"><title>{formatDate(point.item.date)}: {formattedWeight(point.item.weight)} {unit}</title></circle>)}
        <text x={pad.left} y={height - 7} className="weight-chart-label">{formatDate(sorted[0].date)}</text><text x={width - pad.right} y={height - 7} textAnchor="end" className="weight-chart-label">{formatDate(sorted.at(-1).date)}</text>
      </svg>{sorted.length === 1 && <div className="single-weight-note">One entry saved. Add another to draw your trend line.</div>}</> : <div className="weight-empty"><div className="empty-icon"><Activity size={20} /></div><h4>Your weight history starts here.</h4><p>Add an entry to see your recorded progress over time.</p></div>}
    </div>
    <form className="weight-entry-form" onSubmit={saveEntry}>
      <label><span>DATE</span><span className="weight-input-wrap"><CalendarDays size={14} /><input type="date" value={date} onChange={event => setDate(event.target.value)} required /></span></label>
      <label><span>BODY WEIGHT</span><span className="weight-input-wrap"><input type="number" min="0.1" step="0.1" inputMode="decimal" placeholder="e.g. 72.5" value={value} onChange={event => setValue(event.target.value)} required /><b>{unit}</b></span></label>
      <button type="submit" className="weight-save-button">{editingId ? <Pencil size={15} /> : <Plus size={15} />}{editingId ? 'Update entry' : 'Add weight'}</button>
      {editingId && <button type="button" className="weight-cancel-button" onClick={() => { setEditingId(null); setValue(''); setDate(localDateKey()) }}>Cancel edit</button>}
    </form>
    {!!sorted.length && <div className="weight-history-list"><div className="weight-history-list-head"><span>RECORDED ENTRIES</span><span>{sorted.length} TOTAL</span></div>{[...sorted].reverse().map(entry => <div className="weight-history-row" key={entry.id}><div className="weight-history-date"><span>{formatDate(entry.date)}</span>{entry.date === localDateKey() && <small>TODAY</small>}</div><strong>{formattedWeight(entry.weight)} <small>{unit}</small></strong><div className="weight-row-actions"><button type="button" aria-label={`Edit weight for ${formatDate(entry.date)}`} onClick={() => editEntry(entry)}><Pencil size={14} /></button><button type="button" aria-label={`Delete weight for ${formatDate(entry.date)}`} onClick={() => setDeleteId(entry.id)}><Trash2 size={14} /></button></div></div>)}</div>}
    {deleteId && <ConfirmDialog title="Delete this weight entry?" message="This removes the selected measurement from your weight history." confirmLabel="Delete entry" onConfirm={deleteEntry} onCancel={() => setDeleteId(null)} danger />}
  </section>
}
