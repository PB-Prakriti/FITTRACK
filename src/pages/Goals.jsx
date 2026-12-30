import { useState } from 'react'
import { BarChart3, Dumbbell, Plus, Save, Target, Trash2, TrendingUp } from 'lucide-react'
import { PageHeading } from '../components/Layout'
import { DEFAULT_GOALS } from '../data/wellnessDefaults'
import { useFitState } from '../hooks/useFitState'

const icons = [TrendingUp, BarChart3, Dumbbell]
const uid = () => globalThis.crypto?.randomUUID?.() || `goal-${Date.now()}-${Math.random()}`
export default function Goals() {
  const [state, setState] = useFitState()
  const goals = Array.isArray(state.goals) ? state.goals : DEFAULT_GOALS
  const [noteDraft, setNoteDraft] = useState({})
  function update(id, patch) { setState(old => ({ ...old, goals: old.goals.map(goal => goal.id === id ? { ...goal, ...patch } : goal) })) }
  function addGoal() { setState(old => ({ ...old, goals: [...old.goals, { id: uid(), title: 'New personal goal', description: '', targetLabel: '', targetValue: '', targetUnit: '', progressValue: '', progressNotes: [] }] })) }
  function addNote(goal) {
    const text = (noteDraft[goal.id] || '').trim()
    if (!text) return
    update(goal.id, { progressNotes: [...(goal.progressNotes || []), { id: uid(), date: new Date().toLocaleDateString(), text }] })
    setNoteDraft(old => ({ ...old, [goal.id]: '' }))
  }
  return <>
    <PageHeading kicker="WHAT MOVES YOU" title={<>Goals with <span className="lime">purpose.</span></>}><span className="equal-priority"><Target size={15}/> EQUAL PRIORITY</span></PageHeading>
    <p className="intro-copy">Set a direction that feels right for you. Targets stay blank until you choose them.</p>
    <div className="goals-page-grid">{goals.map((goal, index) => { const Icon = icons[index % icons.length]; return <article className="goal-detail-card editable-goal" key={goal.id}>
      <div className="goal-detail-top"><span>GOAL {String(index + 1).padStart(2, '0')}</span><span className="priority-pill">EQUAL PRIORITY</span></div><div className="goal-detail-icon"><Icon size={22}/></div>
      <label className="fit-field">Goal name<input value={goal.title} onChange={e => update(goal.id, { title: e.target.value })}/></label>
      <label className="fit-field">Description<textarea rows="2" value={goal.description || ''} onChange={e => update(goal.id, { description: e.target.value })}/></label>
      <div className="goal-target-fields"><label className="fit-field">Measure<input placeholder="Optional measure" value={goal.targetLabel || ''} onChange={e => update(goal.id, { targetLabel: e.target.value })}/></label><label className="fit-field">Target value<input type="number" placeholder="Set your own" value={goal.targetValue ?? ''} onChange={e => update(goal.id, { targetValue: e.target.value })}/></label><label className="fit-field">Unit<input placeholder="e.g. kg, reps" value={goal.targetUnit || ''} onChange={e => update(goal.id, { targetUnit: e.target.value })}/></label></div>
      {goal.targetValue !== '' && <label className="fit-field">Current progress<input type="number" value={goal.progressValue ?? ''} onChange={e => update(goal.id, { progressValue: e.target.value })}/></label>}
      {goal.targetValue !== '' && Number(goal.targetValue) > 0 && <div className="goal-progress"><div><span>{goal.targetLabel || 'PROGRESS'}</span><b>{Math.min(100, Math.round((Number(goal.progressValue || 0) / Number(goal.targetValue)) * 100))}%</b></div><div className="progress-rail"><span style={{ width: `${Math.min(100, Number(goal.progressValue || 0) / Number(goal.targetValue) * 100)}%` }}/></div></div>}
      <div className="goal-note-editor"><input aria-label="Progress note" placeholder="Add a progress note" value={noteDraft[goal.id] || ''} onChange={e => setNoteDraft(old => ({ ...old, [goal.id]: e.target.value }))}/><button className="mini-action" onClick={() => addNote(goal)}><Save size={14}/> Note</button></div>
      {!!goal.progressNotes?.length && <div className="goal-notes">{goal.progressNotes.map(note => <p key={note.id}><b>{note.date}</b> {note.text}</p>)}</div>}
      {index >= 3 && <button className="text-danger" onClick={() => setState(old => ({ ...old, goals: old.goals.filter(item => item.id !== goal.id) }))}><Trash2 size={14}/> Remove goal</button>}
    </article>})}</div>
    <button className="secondary-button goal-add" onClick={addGoal}><Plus size={16}/> Add a personal goal</button>
  </>
}
