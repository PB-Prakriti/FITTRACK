import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { useWorkspace } from '../workspace/WorkspaceContext'
import { supabaseClient } from '../lib/supabase'
import { loadWorkoutCloud } from '../lib/workoutCloud'

const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false
const empty = { key: '', data: null, status: 'idle', error: null }

// One request per workspace at a time. Event-driven and manual refreshes
// share the same promise. Writes pause background reads until their final refetch.
export function useWorkoutCloud(writeLock) {
  const { user, loading: authLoading } = useAuth()
  const { activeWorkspaceId, loading: workspaceLoading } = useWorkspace()
  const userId = user?.id
  const workspaceId = activeWorkspaceId
  const key = !authLoading && !workspaceLoading && userId && workspaceId ? userId + ':' + workspaceId : ''
  const [result, setResult] = useState(empty)
  const [online, setOnline] = useState(isOnline)
  const currentKey = useRef(key)
  const request = useRef(null)
  const deferred = useRef(null)
  currentKey.current = key

  const cancel = useCallback(() => {
    const active = request.current
    request.current = null
    active?.controller.abort()
  }, [])

  const refresh = useCallback(({ afterWrite = false } = {}) => {
    if (!key || !supabaseClient || currentKey.current !== key) return Promise.resolve(false)
    if (writeLock?.current?.key === key && !afterWrite) {
      // A post-write read already in progress covers the event.
      if (request.current?.key === key) return request.current.promise
      deferred.current = key
      return Promise.resolve(false)
    }
    if (afterWrite && deferred.current === key) deferred.current = null
    if (!isOnline()) {
      cancel()
      setResult(previous => ({ key, data: previous.key === key ? previous.data : null, status: 'offline', error: null }))
      return Promise.resolve(false)
    }
    if (request.current?.key === key) return request.current.promise
    cancel()
    const controller = new AbortController()
    const active = { key, controller, promise: null }
    request.current = active
    setResult(previous => {
      const data = previous.key === key ? previous.data : null
      return { key, data, status: data ? 'refreshing' : 'loading', error: null }
    })
    active.promise = (async () => {
      try {
        const data = await loadWorkoutCloud(supabaseClient, workspaceId, userId, { signal: controller.signal })
        if (controller.signal.aborted || currentKey.current !== key) return false
        setResult({ key, data, status: 'ready', error: null })
        return true
      } catch (error) {
        if (controller.signal.aborted || currentKey.current !== key) return false
        setResult(previous => !isOnline()
          ? { key, data: previous.key === key ? previous.data : null, status: 'offline', error: null }
          : { key, data: null, status: 'error', error })
        return false
      } finally {
        if (request.current === active) request.current = null
      }
    })()
    return active.promise
  }, [key, workspaceId, userId, writeLock, cancel])

  const flushDeferred = useCallback(() => {
    if (deferred.current !== key) return
    deferred.current = null
    void refresh()
  }, [key, refresh])

  useEffect(() => {
    const updateOnline = () => setOnline(isOnline())
    window.addEventListener('online', updateOnline)
    window.addEventListener('offline', updateOnline)
    return () => {
      window.removeEventListener('online', updateOnline)
      window.removeEventListener('offline', updateOnline)
    }
  }, [])

  useEffect(() => {
    if (!key) {
      setResult(empty)
      return undefined
    }
    void refresh()
    const onOffline = () => {
      cancel()
      if (currentKey.current === key) setResult(previous => ({
        key, data: previous.key === key ? previous.data : null, status: 'offline', error: null,
      }))
    }
    const onOnline = () => { void refresh() }
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh() }
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancel()
      if (deferred.current === key) deferred.current = null
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [key, refresh, cancel])

  const isFetching = useCallback(() => !!request.current, [])
  const visible = key && result.key === key ? result : empty
  return {
    workoutState: visible.data?.state ?? null,
    workoutVersion: visible.data?.state.workoutVersion ?? null,
    timezone: visible.data?.state.timezone ?? null,
    rows: visible.data?.rows ?? null,
    status: key && visible.status === 'idle' ? (online ? 'loading' : 'offline') : visible.status,
    error: visible.error, online, refresh, isFetching, flushDeferred,
  }
}
