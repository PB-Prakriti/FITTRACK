import { Bell, CalendarDays, ChevronRight, Clock3, Dumbbell, Flame, Sparkles, Target, TrendingUp, Waves } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import { PageHeading, SectionLink } from '../components/Layout'
import { fromDateKey, localDateKey } from '../data/workoutPlan'
import { useFitState } from '../hooks/useFitState'
import { useWorkoutCloudContext } from '../workspace/WorkoutCloudContext'
import { useWorkoutToday } from '../hooks/useWorkoutToday'
import { getDateDetails, workoutAnalytics } from '../lib/progressAnalytics'
import WorkoutCloudNotice from '../components/progress/WorkoutCloudNotice'
import { pendingReminders } from '../lib/settingsReminders'

const goalIcons = [TrendingUp, Waves, Dumbbell]
function MetricCard({ label, value, unit, caption, icon: Icon, accent = false }) {
  return <div className={`metric-card ${accent ? 'metric-accent' : ''}`}><div className="metric-top"><span>{label}</span><div className="metric-icon"><Icon size={17} /></div></div><div className="metric-value">{value}<small>{unit}</small></div><div className="metric-caption">{caption}</div></div>
}
export default function Dashboard() {
  const [fitState] = useFitState()
  const cloud = useWorkoutCloudContext()
  const workoutToday = useWorkoutToday(cloud.timezone)
  const metrics = workoutAnalytics(cloud.workoutState, workoutToday)
  const todayDetail = workoutToday && cloud.workoutState ? getDateDetails(cloud.workoutState, workoutToday, workoutToday) : null
  const sessionPlan = todayDetail?.plan
  const current = workoutToday ? fromDateKey(workoutToday) : new Date()
  const currentDate = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(current)
  const currentWeekday = new Intl.DateTimeFormat('en', { weekday: 'long' }).format(current).toUpperCase()
  const wellnessDate = localDateKey()
  const reminders = pendingReminders(fitState, wellnessDate, cloud.workoutState, workoutToday)
  const nutritionEntries = fitState.nutrition.foodLogsByDate[wellnessDate] || []
  const caloriesToday = nutritionEntries.reduce((sum, item) => sum + Number(item.calories || 0), 0)
  const proteinToday = nutritionEntries.reduce((sum, item) => sum + Number(item.protein || 0), 0)
  const waterToday = (fitState.wellness.waterByDate[wellnessDate] || []).reduce((sum, item) => sum + Number(item.ml || 0), 0)
  const sleepToday = fitState.wellness.sleepByDate[wellnessDate]
  const recoveryToday = fitState.wellness.recoveryByDate[wellnessDate]
  const measurableGoals = fitState.goals.filter(goal => Number(goal.targetValue) > 0)
  const goalProgress = measurableGoals.length ? Math.round(measurableGoals.reduce((sum, goal) => sum + Math.min(100, Number(goal.progressValue || 0) / Number(goal.targetValue) * 100), 0) / measurableGoals.length) : null
  return <>
    <PageHeading
      kicker={`${currentWeekday} / YOUR DASHBOARD`}
      title={<>Good to see you, <span className="lime">there.</span></>}
    >
      <span className="date-button" style={{ cursor: 'default' }}><CalendarDays size={16} />{currentDate}</span>
    </PageHeading>
    <WorkoutCloudNotice {...cloud} />
    {reminders.length > 0 && <section className="panel dashboard-reminders">
      <div className="panel-heading"><div><div className="eyebrow">YOUR REMINDERS</div><h3>Daily check-ins</h3></div><Bell size={17}/></div>
      <div className="dashboard-reminder-list">{reminders.map(item => <NavLink key={item.id} to={item.to}>{item.label}<ChevronRight size={14}/></NavLink>)}</div>
    </section>}
    <section className="hero-card"><div className="hero-glow" /><div className="hero-content"><div className="hero-kicker"><span className="live-dot" /> YOUR NEXT SESSION</div><h2>Make today<br />count.</h2><p>Your training plan is ready when you are.<br className="desktop-only" /> Start small. Show up. Build momentum.</p><NavLink to="/workouts" className="primary-button">Open workout planner <ChevronRight size={16} /></NavLink></div>
      <div className="hero-art"><div className="ring ring-one" /><div className="ring ring-two" /><div className="hero-number">01</div><div className="hero-art-label">THE NEXT REP<br /><b>STARTS HERE</b></div><div className="hero-spark"><Sparkles size={17} /></div></div>
      <div className="hero-foot"><span><Clock3 size={14} /> TODAY'S SESSION</span><b>{!todayDetail ? 'Workout data unavailable' : todayDetail.status === 'rest' || todayDetail.status === 'unscheduled' ? 'No scheduled workout' : sessionPlan?.title || 'Workout plan unavailable'}</b><ChevronRight size={16} /></div>
    </section>
    <div className="section-heading metrics-heading"><div><div className="eyebrow">YOUR RHYTHM</div><h2>Consistency, over time.</h2></div><span className="muted-note">Completed sessions and this week's schedule.</span></div>
    <section className="metrics-grid"><MetricCard label="Completed days" value={metrics?.completed ?? '—'} unit="days" caption="Finished workouts saved" icon={TrendingUp} /><MetricCard label="Missed days this week" value={metrics?.missedWeek ?? '—'} unit="days" caption="Past scheduled days not completed" icon={CalendarDays} /><MetricCard label="Current streak" value={metrics?.streak ?? '—'} unit="days" caption="Consecutive completed sessions" icon={Flame} /><MetricCard label="Weekly progress" value={metrics?.progress ?? '—'} unit="%" caption={metrics ? metrics.completedWeek + ' of ' + metrics.dueThisWeek + ' scheduled so far' : 'Workout data unavailable'} icon={TrendingUp} accent /></section>
    <div className="dashboard-lower">
      <section className="panel weekly-panel"><div className="panel-heading"><div><div className="eyebrow">THIS WEEK</div><h3>Your training rhythm</h3></div><span className="subtle-label">MON / SUN</span></div>
        <div className="week-chart">{metrics?.week.map(day => <div className="day-column" key={day.key}><div className="day-track"><span className={`track-empty ${day.completed ? 'is-complete' : ''} ${day.scheduled ? 'is-scheduled' : ''}`} title={`${day.day}: ${day.completed ? 'complete' : day.scheduled ? 'scheduled' : 'rest day'}`} /></div><span className="day-label">{day.day.slice(0, 1)}</span></div>)}</div>
        <div className="chart-empty"><div className="empty-line" />{!metrics ? 'Workout data unavailable.' : metrics.completedWeek ? `${metrics.completedWeek} workout${metrics.completedWeek === 1 ? '' : 's'} completed this week.` : 'No workouts completed this week yet.'}</div>
      </section>
      <section className="panel goals-panel"><div className="panel-heading"><div><div className="eyebrow">NORTH STAR</div><h3>Your goals</h3></div><SectionLink to="/goals">View all</SectionLink></div>
        <div className="goal-list">{fitState.goals.map((goal, index) => { const Icon = goalIcons[index % goalIcons.length] || Target; return <div className="goal-row" key={goal.id}><div className="goal-symbol"><Icon size={17} /></div><div className="goal-copy"><strong>{goal.title}</strong><span>{goal.description}</span></div><span className="priority-pill">EQUAL</span></div>})}</div>
        <div className="goal-note"><Target size={16} /><span>Three goals. One direction: <b>forward.</b></span></div>
      </section>
    </div>
    <section className="wellness-summary panel"><div className="panel-heading"><div><div className="eyebrow">TODAY'S WELLNESS</div><h3>Fuel, hydration & recovery</h3></div><SectionLink to="/nutrition">Open nutrition</SectionLink></div><div className="wellness-summary-grid"><div><Flame size={16}/><span>Calories</span><b>{caloriesToday} <small>/ {fitState.nutrition.targets.caloriesMax} kcal</small></b></div><div><Waves size={16}/><span>Protein</span><b>{proteinToday} <small>/ {fitState.nutrition.targets.proteinMin} g</small></b></div><div><span className="water-mini-icon">◌</span><span>Water</span><b>{(waterToday / 1000).toFixed(2)} <small>/ {fitState.nutrition.targets.waterLitres} L</small></b></div><div><Clock3 size={16}/><span>Sleep</span><b>{sleepToday?.hours || '—'} <small>/ {fitState.nutrition.targets.sleepMin} hrs</small></b></div><div><Target size={16}/><span>Recovery checks</span><b>{Object.values(recoveryToday?.checked || {}).filter(Boolean).length} <small>/ 4 done</small></b></div><div><Target size={16}/><span>Goal progress</span><b>{goalProgress === null ? 'Not set' : `${goalProgress}%`} <small>{measurableGoals.length ? `${measurableGoals.length} tracked` : 'Set a target'}</small></b></div></div></section>
    <div className="dashboard-footer"><span><span className="live-dot" /> Built around your journey</span><span>Small steps. Stronger days.</span></div>
  </>
}
