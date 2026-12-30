// Accept named IANA zones, including UTC, and reject browser-local fallbacks
// and numeric offsets. PostgreSQL remains the authority for stored values.
export function isWorkoutTimezone(value) {
  if (typeof value !== 'string' || !/^(?:UTC|[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+)$/.test(value) ||
      /^(?:posix|right)\//.test(value)) return false
  try { new Intl.DateTimeFormat('en-CA', { timeZone: value }); return true } catch { return false }
}

export function workoutDateKey(timezone, now = new Date()) {
  if (!isWorkoutTimezone(timezone)) return null
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
    const part = type => parts.find(item => item.type === type)?.value
    return [part('year'), part('month'), part('day')].join('-')
  } catch { return null }
}
