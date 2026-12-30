import { useState } from 'react'
import { Bell, Check, ChevronRight, Clock3, GraduationCap, Plus, Save, Trash2, Utensils, WandSparkles } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import { PageHeading } from '../components/Layout'
import { MEAL_PREP_ITEMS } from '../data/wellnessDefaults'
import { WEEKDAYS, fromDateKey, localDateKey } from '../data/workoutPlan'
import { useFitState } from '../hooks/useFitState'
import { useWorkoutToday } from '../hooks/useWorkoutToday'
import { useWorkoutCloudContext } from '../workspace/WorkoutCloudContext'
import { collegeWorkoutView } from '../lib/collegeWorkout'
import { isWorkoutEditable } from '../lib/workoutSyncState'
import CollegeWorkoutReschedule from '../components/workouts/CollegeWorkoutReschedule'
import { updateFoodLog } from '../lib/nutritionLog'

const keygen = () => globalThis.crypto?.randomUUID?.() || `college-${Date.now()}-${Math.random()}`
const mealNames = ['Breakfast planner', 'Packable college lunch', 'Portable snacks', 'Evening snack', 'Dinner planner']
function weekday(key) { return WEEKDAYS[(fromDateKey(key).getDay() + 6) % 7] }
function timeMinutes(value) { const [h, m] = (value || '00:00').split(':').map(Number); return h * 60 + m }
function formatTime(minutes) { return `${String(Math.floor(minutes / 60) % 24).padStart(2,'0')}:${String(minutes % 60).padStart(2,'0')}` }
function addMins(time, mins) { return formatTime((timeMinutes(time) + Number(mins || 0) + 1440) % 1440) }
function blockOverlap(a, b, c, d) { return timeMinutes(a) < timeMinutes(d) && timeMinutes(c) < timeMinutes(b) }
function getMealForCategory(category) { return category.toLowerCase().includes('breakfast') ? 'Breakfast' : category.toLowerCase().includes('snack') ? 'Snacks' : category.toLowerCase().includes('dinner') ? 'Dinner' : 'Lunch' }

export default function College() {
  const [state, setState] = useFitState()
  const cloud = useWorkoutCloudContext()
  const workoutToday = useWorkoutToday(cloud.timezone)
  const [selectedDate, setDate] = useState(null)
  const date = selectedDate || workoutToday || localDateKey()
  const [newBreak, setNewBreak] = useState({ label: '', startTime: '11:00', endTime: '11:15' })
  const [foodEdits, setFoodEdits] = useState({})
  const [foodErrors, setFoodErrors] = useState({})
  const college = state.college
  const day = weekday(date)
  const isCollegeDay = college.enabled && college.collegeDays[day]
  const workout = collegeWorkoutView(cloud.workoutState, date)
  const savedSession = cloud.workoutState?.records?.[date]
  const plan = savedSession ? savedSession.planSnapshot : workout?.plan
  const isScheduled = !!workout?.scheduled && (!workout.move || workout.move.targetDate === date)
  const schedule = college.dailySchedulesByDate[date] || college.dailyTemplate
  const activityDone = college.activityDoneByDate[date] || {}
  const mealsToday = state.nutrition.foodLogsByDate[date] || []
  const waterToday = state.wellness.waterByDate[date] || []
  const sleepToday = state.wellness.sleepByDate[date]
  const recoveryToday = state.wellness.recoveryByDate[date]
  const doneRecovery = Object.values(recoveryToday?.checked || {}).filter(Boolean).length
  const mealPrep = college.mealPrepByDate[date] || {}
  const scheduleList = schedule
  function updateCollege(patch) { setState(old => ({ ...old, college: { ...old.college, ...patch } })) }
  function updateTimetable(patch) {
    const timetable = { ...college.timetable, ...patch }
    const dailyTemplate = college.dailyTemplate.map(item => {
      if (item.id === 'college-hours') return { ...item, startTime: timetable.classStart, endTime: timetable.classEnd }
      if (item.id === 'commute-out') return { ...item, startTime: addMins(timetable.classStart, -Number(timetable.commuteMinutes)), endTime: timetable.classStart }
      if (item.id === 'commute-home') return { ...item, startTime: timetable.classEnd, endTime: addMins(timetable.classEnd, Number(timetable.commuteMinutes)) }
      return item
    })
    updateCollege({ timetable, dailyTemplate })
  }
  function updateDaySchedule(list) { updateCollege({ dailySchedulesByDate: { ...college.dailySchedulesByDate, [date]: list } }) }
  function updateActivity(id, patch) { updateDaySchedule(schedule.map(item => item.id === id ? { ...item, ...patch } : item)) }
  function addActivity() { updateDaySchedule([...schedule, { id: keygen(), title: 'New activity', startTime: '12:00', endTime: '12:30' }]) }
  function reorderActivity(index, direction) { const next = [...scheduleList]; const target = index + direction; if (target < 0 || target >= next.length) return; [next[index], next[target]] = [next[target], next[index]]; updateDaySchedule(next) }
  function workoutWindow() {
    const mins = Number(college.sessionMinutes || 45)
    const intervals = []
    const blocked = scheduleList.filter(item => item.id !== 'workout' && item.title && item.startTime && item.endTime)
    if (isCollegeDay) blocked.push({ startTime: college.timetable.classStart, endTime: college.timetable.classEnd })
    const start = 6 * 60, end = 23 * 60
    for (let cursor = start; cursor + mins <= end; cursor += 15) {
      const startTime = formatTime(cursor), endTime = formatTime(cursor + mins)
      if (!blocked.some(item => blockOverlap(startTime, endTime, item.startTime, item.endTime))) { intervals.push({ startTime, endTime }); if (intervals.length >= 4) break }
    }
    return intervals
  }
  function addBreak() { if (!newBreak.label.trim()) return; updateCollege({ timetable: { ...college.timetable, breaks: [...(college.timetable.breaks || []), { id: keygen(), ...newBreak }] } }); setNewBreak({ label:'', startTime:'11:00', endTime:'11:15' }) }
  function updateSuggestion(item, text) { updateCollege({ mealSuggestions: college.mealSuggestions.map(row => row.id === item.id ? { ...row, text } : row) }) }
  function addSuggestion(category) { updateCollege({ mealSuggestions: [...college.mealSuggestions, { id: keygen(), category, text: '' }] }) }
  function logSuggestion(item) {
    const values = foodEdits[item.id] || {}
    const meal = getMealForCategory(item.category)
    const result = updateFoodLog(state.nutrition.foodLogsByDate[date] || [], meal, {
      name: item.text, serving: values.serving || '', calories: values.calories ?? '', protein: values.protein ?? '',
    }, null, keygen)
    if (result.error) {
      setFoodErrors(old => ({ ...old, [item.id]: result.error }))
      return
    }
    setState(old => ({ ...old, nutrition: { ...old.nutrition, foodLogsByDate: { ...old.nutrition.foodLogsByDate, [date]: result.entries } } }))
    setFoodErrors(old => ({ ...old, [item.id]: '' }))
    setFoodEdits(old => ({ ...old, [item.id]: { ...values, logged: true } }))
  }
  const completion = [
    { label: 'College routine', done: scheduleList.length > 0 && scheduleList.every(item => activityDone[item.id]), available: isCollegeDay },
    { label: 'Meals', done: mealsToday.length > 0, available: true },
    { label: 'Workout', done: !!cloud.workoutState?.records?.[date]?.completed, available: isScheduled, unknown: !cloud.workoutState },
    { label: 'Water', done: waterToday.reduce((sum,item)=>sum+Number(item.ml||0),0) >= Number(state.nutrition.targets.waterLitres)*1000, available: true },
    { label: 'Sleep', done: Number(sleepToday?.hours || 0) >= Number(state.nutrition.targets.sleepMin), available: true },
    { label: 'Recovery', done: doneRecovery >= 4, available: true },
  ]
  const completedCount = completion.filter(item => item.done).length
  return <>
    <PageHeading kicker="SMART TIME MANAGEMENT" title={<>Make room for <span className="lime">everything.</span></>}><label className="college-toggle"><input type="checkbox" checked={college.enabled} onChange={e => updateCollege({ enabled: e.target.checked })}/><span>{college.enabled ? 'COLLEGE MODE ON' : 'COLLEGE MODE OFF'}</span></label></PageHeading>
    <div className="college-date-row"><div><div className="eyebrow">DAILY PLAN</div><b>{fromDateKey(date).toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'})}</b></div><label className="fit-field">Plan date<input type="date" value={date} onChange={e => {
      if (!e.target.value) return
      setDate(e.target.value)
      setFoodEdits({})
      setFoodErrors({})
    }}/></label></div>
    {college.enabled && <>
      <section className="panel college-timetable-panel"><div className="panel-heading"><div><div className="eyebrow">YOUR WEEK</div><h3>College timetable</h3></div><GraduationCap size={19}/></div><div className="college-day-select">{WEEKDAYS.map(item => <label className={college.collegeDays[item] ? 'chosen' : ''} key={item}><input type="checkbox" checked={!!college.collegeDays[item]} onChange={e => updateCollege({ collegeDays: { ...college.collegeDays, [item]: e.target.checked } })}/><span>{item.slice(0,3)}</span></label>)}</div>
        <div className="college-timetable-fields"><label className="fit-field">Class start<input type="time" value={college.timetable.classStart} onChange={e => updateTimetable({ classStart: e.target.value })}/></label><label className="fit-field">Class end<input type="time" value={college.timetable.classEnd} onChange={e => updateTimetable({ classEnd: e.target.value })}/></label><label className="fit-field">Commute (minutes)<input type="number" min="0" value={college.timetable.commuteMinutes} onChange={e => updateTimetable({ commuteMinutes: e.target.value })}/></label></div>
        <div className="break-editor"><b>Custom breaks and free periods</b>{college.timetable.breaks.map(item => <div className="break-row" key={item.id}><input value={item.label} onChange={e => updateCollege({ timetable: { ...college.timetable, breaks: college.timetable.breaks.map(row => row.id === item.id ? { ...row, label: e.target.value } : row) } })}/><input type="time" value={item.startTime} onChange={e => updateCollege({ timetable: { ...college.timetable, breaks: college.timetable.breaks.map(row => row.id === item.id ? { ...row, startTime: e.target.value } : row) } })}/><input type="time" value={item.endTime} onChange={e => updateCollege({ timetable: { ...college.timetable, breaks: college.timetable.breaks.map(row => row.id === item.id ? { ...row, endTime: e.target.value } : row) } })}/><button className="icon-button danger" onClick={() => updateCollege({ timetable: { ...college.timetable, breaks: college.timetable.breaks.filter(row => row.id !== item.id) } })}><Trash2 size={14}/></button></div>)}<div className="break-row"><input placeholder="Break or free period" value={newBreak.label} onChange={e => setNewBreak({ ...newBreak, label:e.target.value })}/><input type="time" value={newBreak.startTime} onChange={e => setNewBreak({ ...newBreak, startTime:e.target.value })}/><input type="time" value={newBreak.endTime} onChange={e => setNewBreak({ ...newBreak, endTime:e.target.value })}/><button className="mini-action" onClick={addBreak}><Plus size={13}/> Add</button></div></div>
      </section>
      <div className="college-main-grid"><section className="panel daily-planner-panel"><div className="panel-heading"><div><div className="eyebrow">DESIGNED AROUND YOUR DAY</div><h3>{day} daily planner</h3></div><button className="mini-action" onClick={addActivity}><Plus size={14}/> Add activity</button></div>{!isCollegeDay && <p className="college-hint">No college timetable today. Your personal schedule is still available to edit.</p>}
        <div className="daily-activity-list">{scheduleList.map((item,index) => <article className="daily-activity-row" key={item.id}><div className="activity-time-fields"><input aria-label="Activity start" type="time" value={item.startTime} onChange={e => updateActivity(item.id,{startTime:e.target.value})}/><span>to</span><input aria-label="Activity end" type="time" value={item.endTime} onChange={e => updateActivity(item.id,{endTime:e.target.value})}/></div><input className="activity-title-input" aria-label="Activity title" value={item.title} onChange={e => updateActivity(item.id,{title:e.target.value})}/><label className="activity-done"><input type="checkbox" checked={!!activityDone[item.id]} onChange={e => updateCollege({ activityDoneByDate: { ...college.activityDoneByDate, [date]: { ...activityDone, [item.id]: e.target.checked } } })}/><Check size={13}/></label><div className="activity-order"><button disabled={index===0} onClick={() => reorderActivity(index,-1)} aria-label="Move activity up">↑</button><button disabled={index===scheduleList.length-1} onClick={() => reorderActivity(index,1)} aria-label="Move activity down">↓</button></div><button className="icon-button danger" onClick={() => updateDaySchedule(schedule.filter(row => row.id!==item.id))} aria-label="Delete activity"><Trash2 size={14}/></button></article>)}</div>
      </section><section className="panel smart-workout-panel">
        <div className="panel-heading"><div><div className="eyebrow">MOVE WITH YOUR SCHEDULE</div><h3>Workout window</h3></div><WandSparkles size={18}/></div>
        <div className="workout-split-card"><span>{!workout ? 'WORKOUT DATA UNAVAILABLE' : isScheduled ? workout.day.toUpperCase() + ' SPLIT' : 'NO WORKOUT SCHEDULED'}</span>
          <b>{!workout ? 'Shared workouts unavailable' : isScheduled ? plan?.title || 'Workout plan unavailable' : workout.move ? 'Workout moved' : 'Rest or unscheduled day'}</b>
          <small>{workout?.move ? workout.day + ' · ' + workout.move.sourceDate + (workout.move.sourceDate === date ? ' → ' + workout.move.targetDate : ' · moved here') : 'Original workout plan remains saved'}</small>
        </div>
        <label className="fit-field">Session length<select disabled={!isWorkoutEditable(cloud.status)} value={college.sessionMinutes} onChange={e => updateCollege({ sessionMinutes: e.target.value })}>{[20,30,45,60,75,90].map(mins=><option value={mins} key={mins}>{mins} minutes</option>)}</select></label>
        {isScheduled && plan && <>
          <div className="suggested-window-title">Available windows</div>
          <div className="workout-window-list">{workoutWindow().map(window => <button key={window.startTime} disabled={!isWorkoutEditable(cloud.status)} onClick={() => {
            if (schedule.some(item => item.id === 'workout')) updateActivity('workout', { startTime: window.startTime, endTime: window.endTime })
            else updateDaySchedule([...schedule, { id: 'workout', title: 'Workout · ' + plan.title, ...window }])
          }}><Clock3 size={14}/>{window.startTime}–{window.endTime}</button>)}</div>
          <NavLink to="/workouts" className="text-link">Open workout checklist <ChevronRight size={14}/></NavLink>
        </>}
        <CollegeWorkoutReschedule key={date} date={date} today={workoutToday} cloud={cloud} minutes={Number(college.sessionMinutes || 45)} />
      </section></div>
      <section className="panel college-meals-panel"><div className="panel-heading"><div><div className="eyebrow">PORTABLE FUEL</div><h3>College-friendly meal planner</h3></div><Utensils size={18}/></div><p className="college-hint">Ideas stay as plans until you explicitly log one. Add calories and protein to save it to your Nutrition tracker.</p>{mealNames.map(category => <div className="suggestion-category" key={category}><div className="suggestion-category-head"><h4>{category}</h4><button className="mini-action" onClick={() => addSuggestion(category)}><Plus size={13}/> Add idea</button></div>{college.mealSuggestions.filter(item=>item.category===category).map(item=>{const edit=foodEdits[item.id]||{};return <div className="meal-suggestion-row" key={item.id}><input className="suggestion-text" value={item.text} placeholder="Edit meal suggestion" onChange={e=>updateSuggestion(item,e.target.value)}/><input type="text" placeholder="Serving" value={edit.serving||''} onChange={e=>setFoodEdits(old=>({...old,[item.id]:{...edit,serving:e.target.value}}))}/><input type="number" placeholder="kcal" value={edit.calories||''} onChange={e=>setFoodEdits(old=>({...old,[item.id]:{...edit,calories:e.target.value}}))}/><input type="number" placeholder="protein g" value={edit.protein||''} onChange={e=>setFoodEdits(old=>({...old,[item.id]:{...edit,protein:e.target.value}}))}/><button className="mini-action" disabled={edit.logged} onClick={()=>logSuggestion(item)}><Save size={13}/>{edit.logged?'Logged':'Log meal'}</button><button className="icon-button danger" onClick={()=>updateCollege({mealSuggestions:college.mealSuggestions.filter(row=>row.id!==item.id)})}><Trash2 size={14}/></button>{foodErrors[item.id] && <p role="alert">{foodErrors[item.id]}</p>}</div>})}</div>)}<div className="meal-prep-checklist"><b>Meal preparation checklist</b>{MEAL_PREP_ITEMS.map(item=><label key={item.id}><input type="checkbox" checked={!!mealPrep[item.id]} onChange={e=>updateCollege({mealPrepByDate:{...college.mealPrepByDate,[date]:{...mealPrep,[item.id]:e.target.checked}}})}/><span>{item.label}</span></label>)}</div></section>
      <div className="college-bottom-grid"><section className="panel reminders-panel"><div className="panel-heading"><div><div className="eyebrow">OPTIONAL NUDGES</div><h3>Daily reminders</h3></div><Bell size={17}/></div><p className="college-hint">Choose which reminders you want in your plan. System notifications are not sent.</p><div className="reminder-options">{[['meals','Meals'],['water','Water intake'],['workout','Workout'],['sleep','Sleep'],['collegeEssentials','Pack food and college essentials']].map(([key,label])=><label key={key}><input type="checkbox" checked={!!college.reminders[key]} onChange={e=>updateCollege({reminders:{...college.reminders,[key]:e.target.checked}})}/><span>{label}</span></label>)}</div></section><section className="panel daily-completion-panel"><div className="panel-heading"><div><div className="eyebrow">TODAY AT A GLANCE</div><h3>Daily completion</h3></div><span className="completion-number">{completedCount}/6</span></div><div className="progress-rail"><span style={{width:`${completedCount/6*100}%`}}/></div><div className="daily-completion-list">{completion.map(item=><div key={item.label} className={!item.available?'not-applicable':''}><span className={item.done?'complete':''}>{item.done?'✓':item.available?'·':'–'}</span><b>{item.label}</b><small>{item.unknown?'Unavailable':item.done?'Complete':item.available?'Pending':'Not scheduled'}</small></div>)}</div><p className="college-hint">Workout status reads saved workout completion. College tasks and wellness stay separate.</p></section></div>
    </>}
    {!college.enabled && <section className="college-enable-card"><div className="college-enable-icon"><GraduationCap size={24}/></div><div><h2>Build a routine around campus</h2><p>Turn on College Day Mode to set class days and hours, shape a daily schedule, plan portable meals, and find a workout window around class.</p></div><button className="primary-button" onClick={()=>updateCollege({enabled:true})}>Enable College Day Mode <ChevronRight size={15}/></button></section>}
  </>
}
