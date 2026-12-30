import { useState } from 'react'
import { ArrowLeft, Bell, ChevronRight, Database, Dumbbell, ShieldCheck, UserRound, UsersRound } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { PageHeading } from '../components/Layout'
import DataManagement from '../components/settings/DataManagement'
import WorkoutPreferences from '../components/settings/WorkoutPreferences'
import { WorkspaceOverview } from './Workspace'
import { useAuth } from '../auth/AuthContext'
import { useWorkspace } from '../workspace/WorkspaceContext'
import { useFitState } from '../hooks/useFitState'
import { usePersonalPreferences } from '../hooks/usePersonalPreferences'
import { savePersonalPreferences } from '../lib/personalPreferences'
import { supabaseClient } from '../lib/supabase'
import '../settings.css'

const sections = [
  { id: 'profile', title: 'My Profile', description: 'Your name and personal preferences.', icon: UserRound },
  { id: 'workouts', title: 'Workout Preferences', description: 'Set your workout days and schedule.', icon: Dumbbell },
  { id: 'notifications', title: 'Notifications', description: 'Choose the reminders you want to see.', icon: Bell },
  { id: 'account', title: 'Account & Privacy', description: 'Manage your sign-in and account security.', icon: ShieldCheck },
  { id: 'workspace', title: 'Shared Workspace', description: 'View members and manage invitations.', icon: UsersRound },
  { id: 'advanced', title: 'Advanced & Data Management', description: 'Back up or restore this browser’s fitness data.', icon: Database },
]

const reminders = [
  ['meals', 'Meals', 'Remember to log your meals.'],
  ['water', 'Water', 'Keep track of your hydration.'],
  ['workout', 'Workouts', 'See when a workout is still pending.'],
  ['sleep', 'Sleep', 'Remember to log your sleep.'],
  ['collegeEssentials', 'College essentials', 'Remember your college day checklist.'],
]

function ProfilePanel() {
  const { user } = useAuth()
  const preferences = usePersonalPreferences(user?.id)
  const [name, setName] = useState(preferences.displayName)
  const [unit, setUnit] = useState(preferences.weightUnit)
  const [feedback, setFeedback] = useState(null)
  function save(event) {
    event.preventDefault()
    try {
      savePersonalPreferences(user?.id, { displayName: name, weightUnit: unit })
      setFeedback({ ok: true, text: 'Profile preferences saved on this browser.' })
    } catch { setFeedback({ ok: false, text: 'Could not save preferences on this browser.' }) }
  }
  return <form className="settings-panel settings-form" onSubmit={save}>
    <p>Personalize how FITTRACK looks for you on this browser.</p>
    <label className="settings-field">Display name
      <input value={name} maxLength={60} placeholder="Your name" onChange={e => setName(e.target.value)}/>
    </label>
    <label className="settings-field">Weight unit
      <select value={unit} onChange={e => setUnit(e.target.value)}><option value="kg">Kilograms (kg)</option><option value="lb">Pounds (lb)</option></select>
    </label>
    <div className="settings-actions"><button className="primary-button" type="submit">Save profile</button></div>
    {feedback && <p role={feedback.ok ? 'status' : 'alert'}>{feedback.text}</p>}
  </form>
}

function NotificationsPanel() {
  const [state, setState, storageError] = useFitState()
  return <div className="settings-panel">
    <p>Choose in-app reminders for this browser. They appear on your dashboard while FITTRACK is open. Email and device notifications are not sent.</p>
    {storageError && <p role="alert">Local data could not be read safely. Reminders cannot be saved.</p>}
    {reminders.map(([key, title, description]) => <label className="settings-option" key={key}>
      <span><strong>{title}</strong><small>{description}</small></span>
      <input type="checkbox" checked={!!state.college?.reminders?.[key]} disabled={!!storageError}
        onChange={e => { const checked = e.target.checked; setState(old => ({ ...old, college: { ...old.college, reminders: { ...old.college?.reminders, [key]: checked } } })) }}/>
    </label>)}
  </div>
}

function AccountPanel() {
  const { user, signOut } = useAuth()
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [feedback, setFeedback] = useState(null)
  const [busy, setBusy] = useState(false)
  async function changePassword(event) {
    event.preventDefault()
    if (password !== confirmation) { setFeedback({ ok: false, text: 'Passwords do not match.' }); return }
    if (!supabaseClient) { setFeedback({ ok: false, text: 'Account service is unavailable.' }); return }
    setBusy(true)
    setFeedback(null)
    try {
      const { error } = await supabaseClient.auth.updateUser({ password })
      if (error) throw error
      setPassword(''); setConfirmation('')
      setFeedback({ ok: true, text: 'Password updated.' })
    } catch { setFeedback({ ok: false, text: 'Could not update your password. You may need to sign in again.' }) }
    finally { setBusy(false) }
  }
  async function logout() {
    setBusy(true)
    try { await signOut() } catch { setFeedback({ ok: false, text: 'Could not sign out. Please try again.' }) }
    finally { setBusy(false) }
  }
  return <div className="settings-panel">
    <div className="settings-option"><span><strong>Signed-in email</strong><small>{user?.email || 'Unavailable'}</small></span></div>
    <p>Your shared workout data is available to workspace members. Personal preferences and wellness logs are stored in this browser.</p>
    <form className="settings-form" onSubmit={changePassword}>
      <h3>Change password</h3>
      <label className="settings-field">New password<input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)}/></label>
      <label className="settings-field">Confirm new password<input type="password" autoComplete="new-password" minLength={8} required value={confirmation} onChange={e => setConfirmation(e.target.value)}/></label>
      <div className="settings-actions"><button type="submit" className="primary-button" disabled={busy || !password || !confirmation}>Update password</button></div>
    </form>
    <div className="settings-actions"><button type="button" className="secondary-button" disabled={busy} onClick={logout}>Sign out</button></div>
    {feedback && <p role={feedback.ok ? 'status' : 'alert'}>{feedback.text}</p>}
  </div>
}

export default function SettingsPage() {
  const [params] = useSearchParams()
  const section = sections.find(item => item.id === params.get('section'))
  const { user } = useAuth()
  const { activeWorkspaceId } = useWorkspace()
  return <div className="settings-hub">
    <PageHeading kicker="YOUR ACCOUNT" title={<>Settings<span className="lime">.</span></>}/>
    {!section ? <>
      <p className="settings-intro">Manage your profile, training and account in one place.</p>
      <div className="settings-list">
        {sections.filter(item => item.id !== 'advanced').map(({ id, title, description, icon: Icon }) => <Link key={id} className="settings-row" to={'/settings?section=' + id}>
          <span className="settings-icon"><Icon size={21}/></span><span className="settings-copy"><strong>{title}</strong><small>{description}</small></span><ChevronRight className="settings-chevron" size={19}/>
        </Link>)}
      </div>
      <div className="settings-advanced"><Link className="settings-row" to="/settings?section=advanced">
        <span className="settings-icon"><Database size={19}/></span><span className="settings-copy"><strong>Advanced & Data Management</strong><small>Back up or restore this browser’s data.</small></span><ChevronRight className="settings-chevron" size={18}/>
      </Link></div>
    </> : <>
      <Link className="settings-back" to="/settings"><ArrowLeft size={16}/> All settings</Link>
      <h2 className="settings-section-title">{section.title}</h2>
      {section.id === 'profile' && <ProfilePanel key={user?.id}/>}
      {section.id === 'workouts' && <WorkoutPreferences/>}
      {section.id === 'notifications' && <NotificationsPanel/>}
      {section.id === 'account' && <AccountPanel/>}
      {section.id === 'workspace' && <WorkspaceOverview key={activeWorkspaceId} embedded/>}
      {section.id === 'advanced' && <DataManagement/>}
    </>}
  </div>
}
