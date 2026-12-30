import { useMemo, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Droplets, Flame, Moon, Plus, Save, Trash2, Utensils } from 'lucide-react'
import { PageHeading } from '../components/Layout'
import { MEALS, RECOVERY_ITEMS } from '../data/wellnessDefaults'
import { addDays, fromDateKey, localDateKey, weekDates } from '../data/workoutPlan'
import { useFitState } from '../hooks/useFitState'
import { updateFoodLog } from '../lib/nutritionLog'

const foodIdeas = ['Eggs', 'Chicken', 'Fish', 'Lean meat', 'Milk', 'Curd', 'Paneer', 'Dal', 'Soy products']
const blankFood = { name: '', serving: '', calories: '', protein: '' }
function labelDate(key) { return fromDateKey(key).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }) }
export default function Nutrition() {
  const [state, setState] = useFitState()
  const [date, setDate] = useState(localDateKey())
  const [drafts, setDrafts] = useState({})
  const [editing, setEditing] = useState(null)
  const [foodError, setFoodError] = useState(null)
  const nutrition = state.nutrition
  const targets = nutrition.targets
  const entries = nutrition.foodLogsByDate[date] || []
  const totalCalories = entries.reduce((sum, item) => sum + Number(item.calories || 0), 0)
  const totalProtein = entries.reduce((sum, item) => sum + Number(item.protein || 0), 0)
  const water = state.wellness.waterByDate[date] || []
  const waterMl = water.reduce((sum, item) => sum + Number(item.ml || 0), 0)
  const sleep = state.wellness.sleepByDate[date] || { hours: '', quality: '', notes: '' }
  const recovery = state.wellness.recoveryByDate[date] || { checked: {}, notes: '' }
  const week = useMemo(() => weekDates(fromDateKey(date)), [date])
  const setTargets = patch => setState(old => ({ ...old, nutrition: { ...old.nutrition, targets: { ...old.nutrition.targets, ...patch } } }))
  const setFoods = list => setState(old => ({ ...old, nutrition: { ...old.nutrition, foodLogsByDate: { ...old.nutrition.foodLogsByDate, [date]: list } } }))
  const setWellness = (field, value) => setState(old => ({ ...old, wellness: { ...old.wellness, [field]: { ...old.wellness[field], [date]: value } } }))
  function saveFood(meal) {
    const item = drafts[meal] || blankFood
    const editId = editing?.meal === meal ? editing.id : null
    const result = updateFoodLog(entries, meal, item, editId, () => globalThis.crypto?.randomUUID?.() || `food-${Date.now()}-${Math.random()}`)
    if (result.error) { setFoodError({ meal, message: result.error }); return }
    setFoods(result.entries)
    setDrafts(old => ({ ...old, [meal]: blankFood }))
    if (editId) setEditing(null)
    setFoodError(null)
  }
  function cancelEdit() {
    if (editing) setDrafts(old => ({ ...old, [editing.meal]: blankFood }))
    setEditing(null)
    setFoodError(null)
  }
  function changeDate(next) {
    if (!next) return
    if (next !== date) { cancelEdit(); setDate(next) }
  }
  function editFood(item) {
    setEditing({ id: item.id, meal: item.meal })
    setFoodError(null)
    setDrafts(old => ({ ...old, ...(editing && editing.meal !== item.meal ? { [editing.meal]: blankFood } : {}),
      [item.meal]: { name: item.name, serving: item.serving || '', calories: item.calories, protein: item.protein } }))
  }
  function addWater() { const ml = Number(document.getElementById('water-amount')?.value || 0); if (ml > 0) setWellness('waterByDate', [...water, { id: `water-${Date.now()}`, ml, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }]) }
  const waterPct = Math.min(100, Math.round(waterMl / (Number(targets.waterLitres) * 1000 || 1) * 100))
  const mealTotals = meal => entries.filter(item => item.meal === meal).reduce((totals, item) => ({ calories: totals.calories + Number(item.calories || 0), protein: totals.protein + Number(item.protein || 0) }), { calories: 0, protein: 0 })
  return <>
    <PageHeading kicker="FUEL & RECOVER" title={<>Take care of <span className="lime">the whole you.</span></>}><span className="equal-priority"><CalendarDays size={15}/> DAILY LOG</span></PageHeading>
    <div className="nutrition-date-row"><button className="icon-button" onClick={() => changeDate(localDateKey(addDays(fromDateKey(date), -1)))} aria-label="Previous day"><ChevronLeft size={17}/></button><b>{labelDate(date)}</b><button className="icon-button" onClick={() => changeDate(localDateKey(addDays(fromDateKey(date), 1)))} aria-label="Next day"><ChevronRight size={17}/></button><button className="secondary-button compact" onClick={() => changeDate(localDateKey())}>Today</button><input aria-label="Choose date" type="date" value={date} onChange={event => changeDate(event.target.value)} /></div>
    <section className="nutrition-grid target-grid">
      <article className="nutrition-tile"><div className="nutrition-icon"><Flame size={19}/></div><div className="nutrition-label">CALORIES</div><div className="nutrition-value">{totalCalories}<small> / {targets.caloriesMin}-{targets.caloriesMax} kcal</small></div><div className="progress-rail"><span style={{ width: `${Math.min(100, totalCalories / (targets.caloriesMax || 1) * 100)}%` }}/></div><p className="target-remaining">{Math.max(0, Number(targets.caloriesMin) - totalCalories)} kcal to lower target</p></article>
      <article className="nutrition-tile"><div className="nutrition-icon"><Utensils size={19}/></div><div className="nutrition-label">PROTEIN</div><div className="nutrition-value">{totalProtein}<small> / {targets.proteinMin}-{targets.proteinMax} g</small></div><div className="progress-rail"><span style={{ width: `${Math.min(100, totalProtein / (targets.proteinMax || 1) * 100)}%` }}/></div><p className="target-remaining">{Math.max(0, Number(targets.proteinMin) - totalProtein)} g to lower target</p></article>
      <article className="nutrition-tile"><div className="nutrition-icon"><Droplets size={19}/></div><div className="nutrition-label">WATER</div><div className="nutrition-value">{(waterMl / 1000).toFixed(2)}<small> / {targets.waterLitres} L</small></div><div className="progress-rail"><span style={{ width: `${waterPct}%` }}/></div><p className="target-remaining">{waterPct}% of target</p></article>
      <article className="nutrition-tile"><div className="nutrition-icon"><Moon size={19}/></div><div className="nutrition-label">SLEEP</div><div className="nutrition-value">{sleep.hours || '—'}<small> / {targets.sleepMin}-{targets.sleepMax} hrs</small></div><p className="target-remaining">{sleep.quality || 'Quality not logged'}</p></article>
    </section>
    <div className="nutrition-columns"><section className="panel nutrition-log-panel"><div className="panel-heading"><div><div className="eyebrow">WHAT YOU ATE</div><h3>Food log</h3></div><span className="subtle-label">SAVED ENTRIES ONLY</span></div>
      <div className="food-idea-row"><span>Quick name suggestions</span>{foodIdeas.map(food => <button key={food} onClick={() => setDrafts(old => ({ ...old, Breakfast: { ...(old.Breakfast || blankFood), name: food } }))}>{food}</button>)}</div>
      {MEALS.map(meal => { const total = mealTotals(meal); const draft = drafts[meal] || blankFood; return <div className="meal-section" key={meal}><div className="meal-heading"><h4>{meal}</h4><span>{total.calories} kcal · {total.protein} g protein</span></div>
        {entries.filter(row => row.meal === meal).map(item => <div className="food-log-row" key={item.id}><div><b>{item.name}</b><small>{item.serving || 'Serving not specified'} · {item.calories} kcal · {item.protein} g protein</small></div><button className="icon-button" aria-label={`Edit ${item.name}`} onClick={() => editFood(item)}><Save size={14}/></button><button className="icon-button danger" aria-label={`Delete ${item.name}`} onClick={() => { if (editing?.id === item.id) cancelEdit(); setFoods(entries.filter(row => row.id !== item.id)) }}><Trash2 size={14}/></button></div>)}
        <div className="food-entry-form"><input aria-label={meal + ' food name'} placeholder="Food name" value={draft.name} onChange={e => setDrafts(old => ({ ...old, [meal]: { ...draft, name: e.target.value } }))}/><input aria-label={meal + ' serving'} placeholder="Serving" value={draft.serving} onChange={e => setDrafts(old => ({ ...old, [meal]: { ...draft, serving: e.target.value } }))}/><input type="number" min="0" aria-label={meal + ' calories'} placeholder="Calories" value={draft.calories} onChange={e => setDrafts(old => ({ ...old, [meal]: { ...draft, calories: e.target.value } }))}/><input type="number" min="0" step="any" aria-label={meal + ' protein'} placeholder="Protein (g)" value={draft.protein} onChange={e => setDrafts(old => ({ ...old, [meal]: { ...draft, protein: e.target.value } }))}/><button className="mini-action" onClick={() => saveFood(meal)}><Plus size={14}/>{editing?.meal === meal ? 'Save edit' : 'Add food'}</button></div>
        {editing?.meal === meal && <button type="button" className="text-button" onClick={cancelEdit}>Cancel edit</button>}
        {foodError?.meal === meal && <p role="alert">{foodError.message}</p>}
      </div>})}
    </section><aside className="nutrition-side-stack"><section className="panel target-editor"><div className="panel-heading"><div><div className="eyebrow">PERSONALIZE</div><h3>Daily targets</h3></div></div><div className="target-form-grid">{[['caloriesMin','Calories min (kcal)'],['caloriesMax','Calories max (kcal)'],['proteinMin','Protein min (g)'],['proteinMax','Protein max (g)'],['waterLitres','Water (litres)'],['sleepMin','Sleep min (hrs)'],['sleepMax','Sleep max (hrs)']].map(([key,label])=><label className="fit-field" key={key}>{label}<input type="number" min="0" value={targets[key]} onChange={e => setTargets({ [key]: e.target.value })}/></label>)}</div></section>
      <section className="panel water-panel"><div className="panel-heading"><div><div className="eyebrow">HYDRATION</div><h3>Water check-ins</h3></div><Droplets size={17}/></div><div className="water-entry-form"><input id="water-amount" type="number" min="1" defaultValue="250" aria-label="Water amount in millilitres"/><span>ml</span><button className="mini-action" onClick={addWater}><Plus size={14}/> Add water</button></div>{water.map(item => <div className="water-log-row" key={item.id}><span><Droplets size={13}/> {item.ml} ml <small>{item.at}</small></span><button className="icon-button danger" onClick={() => setWellness('waterByDate', water.filter(row => row.id !== item.id))} aria-label="Remove water entry"><Trash2 size={14}/></button></div>)}</section>
      <section className="panel recovery-panel"><div className="panel-heading"><div><div className="eyebrow">REST & RESET</div><h3>Sleep and recovery</h3></div><Moon size={17}/></div><div className="sleep-fields"><label className="fit-field">Sleep duration (hours)<input type="number" min="0" max="24" step="0.25" value={sleep.hours} onChange={e => setWellness('sleepByDate', { ...sleep, hours: e.target.value })}/></label><label className="fit-field">Sleep quality<select value={sleep.quality} onChange={e => setWellness('sleepByDate', { ...sleep, quality: e.target.value })}><option value="">Select quality</option><option>Restful</option><option>Okay</option><option>Restless</option></select></label></div><label className="fit-field">Recovery notes<textarea rows="2" placeholder="How are you feeling?" value={sleep.notes} onChange={e => setWellness('sleepByDate', { ...sleep, notes: e.target.value })}/></label><div className="recovery-checklist">{RECOVERY_ITEMS.map(item => <label key={item.id}><input type="checkbox" checked={!!recovery.checked?.[item.id]} onChange={e => setWellness('recoveryByDate', { ...recovery, checked: { ...(recovery.checked || {}), [item.id]: e.target.checked } })}/><span>{item.label}</span></label>)}</div><label className="fit-field">Daily recovery notes<textarea rows="2" value={recovery.notes || ''} onChange={e => setWellness('recoveryByDate', { ...recovery, notes: e.target.value })}/></label></section></aside></div>
    <section className="panel nutrition-history"><div className="panel-heading"><div><div className="eyebrow">RECENT INTAKE</div><h3>Weekly nutrition history</h3></div><span className="subtle-label">RECORDED DATA ONLY</span></div><div className="nutrition-week-grid">{week.map(item => { const list = nutrition.foodLogsByDate[item.key] || []; const kcal = list.reduce((n, row) => n + Number(row.calories || 0), 0); const protein = list.reduce((n, row) => n + Number(row.protein || 0), 0); return <button className={`nutrition-week-day ${date === item.key ? 'selected' : ''}`} key={item.key} onClick={() => changeDate(item.key)}><span>{item.day.slice(0,3)}</span><b>{kcal || '—'}</b><small>kcal · {protein || 0}g protein</small></button> })}</div></section>
  </>
}
