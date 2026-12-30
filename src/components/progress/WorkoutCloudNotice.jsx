import { workoutDateKey } from '../../lib/progressAnalytics'

export default function WorkoutCloudNotice({ status, error, timezone, refresh }) {
  const messages = {
    idle: 'Select a workspace to view shared workouts.',
    loading: 'Loading shared workouts…',
    refreshing: 'Refreshing shared workouts…',
    saving: 'Saving workout changes…',
    saved: 'Workout changes saved and synced.',
    offline: 'Offline. Showing the last available workout data, if any.',
    conflict: 'Workouts changed. Refresh to review the latest data.',
    review_required: 'Refresh and review the latest workout data.',
    error: 'Shared workouts could not be loaded.',
  }
  const message = ['ready', 'saved'].includes(status) && !workoutDateKey(timezone)
    ? 'Workout editing is unavailable until a trusted workspace timezone is configured.' : messages[status]
  if (!message) return null
  return <div className="workout-storage-note" role="status" aria-live="polite">
    <span>{message} {status === 'error' || status === 'conflict' || status === 'review_required' ? error?.message : ''}</span>
    {refresh && !['idle', 'loading', 'refreshing', 'saving', 'offline'].includes(status) &&
      <button type="button" className="secondary-button" onClick={() => void refresh()}>Refresh workouts</button>}
  </div>
}
