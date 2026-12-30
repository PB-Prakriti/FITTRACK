import { useEffect, useState } from 'react'
import { workoutDateKey } from '../lib/progressAnalytics'

export function useWorkoutToday(timezone) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    if (!timezone) return
    const update = () => setNow(new Date())
    update()
    const timer = window.setInterval(update, 30000)
    document.addEventListener('visibilitychange', update)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', update) }
  }, [timezone])
  return workoutDateKey(timezone, now)
}
