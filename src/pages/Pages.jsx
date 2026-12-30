import {
  BarChart3, Bell, CalendarDays, Clock3, Droplets,
  Dumbbell, Flame, Moon, Scale, Settings, Target, TrendingUp, UserRound,
  Utensils,
} from 'lucide-react'
import { PageHeading } from '../components/Layout'

const goalNames = [
  'Weight Gain',
  'Chest Development and Wider Shoulders',
  'Strength Restoration',
]

export function Goals() {
  const icons = [TrendingUp, BarChart3, Dumbbell]
  return <>
    <PageHeading kicker="WHAT MOVES YOU" title={<>Goals with <span className="lime">purpose.</span></>}><span className="equal-priority"><Target size={15} /> EQUAL PRIORITY</span></PageHeading>
    <p className="intro-copy">Three meaningful directions to keep your training grounded. Choose your pace; we will be here for every step.</p>
    <div className="goals-page-grid">{goalNames.map((goal, index) => { const Icon = icons[index]; return <div className="goal-detail-card" key={goal}>
      <div className="goal-detail-top"><span>GOAL 0{index + 1}</span><span className="priority-pill">EQUAL PRIORITY</span></div>
      <div className="goal-detail-icon"><Icon size={22} /></div><h3>{goal}</h3>
      <p>Progress tracking will be available once your training plan is connected.</p>
      <div className="goal-progress"><div><span>PROGRESS</span><b>-</b></div><div className="progress-rail" /></div>
    </div>})}</div>
    <div className="goal-footnote"><span className="live-dot" /> Your goals are a starting point. We will shape the details together.</div>
  </>
}

function NutritionTile({ icon: Icon, label, unit }) {
  return <div className="nutrition-tile"><div className="nutrition-icon"><Icon size={19} /></div><div className="nutrition-label">{label}</div>
    <div className="nutrition-value">- <small>{unit}</small></div><div className="nutrition-edit">Target not set <button aria-label={`Edit ${label} target`}><Settings size={14} /></button></div>
  </div>
}
export function Nutrition() {
  return <>
    <PageHeading kicker="FUEL & RECOVER" title={<>Take care of <span className="lime">the whole you.</span></>}><span className="equal-priority"><span className="live-dot" /> DAILY TARGETS</span></PageHeading>
    <p className="intro-copy">Your daily targets are placeholders that can be adjusted when you are ready to make them your own.</p>
    <div className="nutrition-grid"><NutritionTile icon={Flame} label="Calories" unit="kcal" /><NutritionTile icon={Utensils} label="Protein" unit="g" /><NutritionTile icon={Droplets} label="Water" unit="L" /><NutritionTile icon={Moon} label="Sleep" unit="hrs" /></div>
    <div className="nutrition-note"><div className="nutrition-note-icon"><Scale size={19} /></div><div><b>Start with what feels sustainable.</b><p>Nutrition and recovery targets are personal. You can update these placeholders as your goals take shape.</p></div></div>
  </>
}
