import { useSyncExternalStore } from 'react'
import { readPersonalPreferences, subscribePersonalPreferences } from '../lib/personalPreferences'

// A stable string snapshot keeps React subscriptions consistent across components.
export function usePersonalPreferences(userId) {
  const raw = useSyncExternalStore(subscribePersonalPreferences,
    () => JSON.stringify(readPersonalPreferences(userId)), () => '{"displayName":"","weightUnit":"kg"}')
  return JSON.parse(raw)
}
