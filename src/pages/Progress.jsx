import { useState } from 'react'
import { Activity, CalendarCheck2, CalendarDays, CheckCircle2, Flame, Target, TrendingUp, Weight } from 'lucide-react'
import { PageHeading } from '../components/Layout'
import WorkoutCalendar from '../components/progress/WorkoutCalendar'
import WeightTracker from '../components/progress/WeightTracker'
import ExerciseHistory from '../components/progress/ExerciseHistory'
import { useFitState } from '../hooks/useFitState'
import { useWorkoutCloudContext } from '../workspace/WorkoutCloudContext'
import { useWorkoutToday } from '../hooks/useWorkoutToday'
import { workoutAnalytics } from '../lib/progressAnalytics'
import WorkoutCloudNotice from '../components/progress/WorkoutCloudNotice'
import { useAuth } from '../auth/AuthContext'
import { usePersonalPreferences } from '../hooks/usePersonalPreferences'

function StatCard({ icon: Icon, label, value, unit = '', footnote, accent = false }) {
  return <article className={`analytics-stat-card ${accent ? 'analytics-stat-accent' : ''}`}><div className="analytics-stat-top"><span>{label}</span><Icon size={16} /></div><div className="analytics-stat-value">{value}<small>{unit}</small></div><p>{footnote}</p></article>
}

export default function Progress() {
  const [state, setState] = useFitState()
  const { user } = useAuth()
  const { weightUnit } = usePersonalPreferences(user?.id)
  const cloud = useWorkoutCloudContext()
  const today = useWorkoutToday(cloud.timezone)
  const [selectedDate, setSelectedDate] = useState(null)
  const stats = workoutAnalytics(cloud.workoutState, today)
  function saveWeights(weights) {
    setState(previous => ({ ...previous, weights }))
  }

  return <>
    <PageHeading kicker="THE LONG VIEW" title={<>Progress, <span className="lime">in focus.</span></>}><span className="progress-live-tag"><span className="live-dot" /> PERSONAL RECORDS</span></PageHeading>
    <p className="intro-copy">Your progress is built from the workouts and measurements you actually log.</p>
    <WorkoutCloudNotice {...cloud} />
    <section className="analytics-stats-grid">
      <StatCard icon={CheckCircle2} label="Completed workout days" value={stats?.completed ?? '—'} unit="days" footnote="Finished sessions saved" accent />
      <StatCard icon={CalendarDays} label="Missed workout days" value={stats?.missed ?? '—'} unit="days" footnote="Past scheduled sessions not completed" />
      <StatCard icon={Flame} label="Current workout streak" value={stats?.streak ?? '—'} unit="days" footnote="Consecutive scheduled sessions" />
      <StatCard icon={TrendingUp} label="Longest workout streak" value={stats?.longestStreak ?? '—'} unit="days" footnote="Best run in your saved history" />
      <StatCard icon={CalendarCheck2} label="Weekly completion" value={stats?.progress ?? '—'} unit="%" footnote={stats ? stats.completedWeek + ' complete / ' + stats.dueThisWeek + ' scheduled so far' : 'Workout data unavailable'} />
      <StatCard icon={Target} label="Monthly completion" value={stats?.monthlyProgress ?? '—'} unit="%" footnote={stats ? stats.completedMonth + ' complete / ' + stats.dueThisMonth + ' scheduled so far' : 'Workout data unavailable'} />
      <StatCard icon={Activity} label="Exercises completed" value={stats?.totalExercises ?? '—'} unit="total" footnote="Individual exercise checkmarks saved" />
      <article className="analytics-note-card"><div className="analytics-note-icon"><Weight size={17} /></div><div><b>Progress is personal.</b><p>Calendar and streaks follow your saved schedule. Rest and future days stay out of missed totals.</p></div></article>
    </section>
    {stats ? <WorkoutCalendar state={cloud.workoutState} today={today} selectedDate={selectedDate || today} onSelect={setSelectedDate} /> : <p>Workout calendar unavailable until shared data is loaded.</p>}
    <WeightTracker key={weightUnit} weights={state.weights || []} onSave={saveWeights} unit={weightUnit} />
    {stats && <ExerciseHistory state={cloud.workoutState} today={today} />}
  </>
}
