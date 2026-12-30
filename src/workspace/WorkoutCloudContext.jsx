import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useWorkoutCloud } from '../hooks/useWorkoutCloud'
import { useAuth } from '../auth/AuthContext'
import { useWorkspace } from './WorkspaceContext'
import { supabaseClient } from '../lib/supabase'
import { WorkoutWriteError, writeWorkoutCloud } from '../lib/workoutCloud'
import { isWorkoutTimezone } from '../lib/workspaceTimezone'

const WorkoutCloudContext = createContext(null)

export function WorkoutCloudProvider({ children, pageKey }) {
  // Mount this provider once above the workout views. Consumers share this
  // single hook instance and its workspace-scoped request lifecycle.
  const writing = useRef(false)
  const cloud = useWorkoutCloud(writing)
  const { user, loading: authLoading } = useAuth()
  const { activeWorkspaceId, loading: workspaceLoading } = useWorkspace()
  const key = !authLoading && !workspaceLoading && user?.id && activeWorkspaceId
    ? `${user.id}:${activeWorkspaceId}` : ''
  const scope = useRef({ key })
  if (scope.current.key !== key) scope.current = { key }
  const latest = useRef(null)
  latest.current = { cloud, workspaceId: activeWorkspaceId, scope: scope.current }
  const blockedScope = useRef(null)
  const previousPage = useRef({ key, pageKey })
  const [pendingScope, setPendingScope] = useState(null)
  const [writeState, setWriteState] = useState(null)
  const currentWrite = writeState?.scope === scope.current ? writeState : null

  useEffect(() => {
    if (blockedScope.current !== scope.current) blockedScope.current = null
    setWriteState(previous => previous?.scope === scope.current ? previous : null)
  }, [key])

  useEffect(() => {
    const previous = previousPage.current
    previousPage.current = { key, pageKey }
    // The hook already loads on a scope change. Route changes refresh the
    // existing provider without clearing a conflict or an uncertain result.
    if (key && previous.key === key && previous.pageKey !== pageKey) void cloud.refresh()
  }, [key, pageKey, cloud.refresh])

  useEffect(() => {
    if (currentWrite?.phase !== 'saved') return
    const timer = setTimeout(() => setWriteState(previous => previous === currentWrite ? null : previous), 4000)
    return () => clearTimeout(timer)
  }, [currentWrite])

  const refresh = useCallback(async () => {
    if (writing.current || !latest.current.scope.key) return false
    const snapshot = latest.current
    const ok = await snapshot.cloud.refresh()
    if (ok && scope.current === snapshot.scope) {
      blockedScope.current = null
      setWriteState(null)
    }
    return ok
  }, [])

  // Pass the version captured with the data or draft being edited. Never
  // substitute the latest version for an older draft.
  const saveWorkout = useCallback(async (operation, payload, expectedVersion) => {
    const snapshot = latest.current
    const { cloud: source, workspaceId, scope: writeScope } = snapshot
    if (writing.current || source.isFetching?.()) {
      throw new WorkoutWriteError('Another workout request is in progress.', 'WORKOUT_BUSY')
    }
    if (!writeScope.key || !workspaceId || source.rows?.workspace?.id !== workspaceId ||
        !source.workoutVersion || !expectedVersion) {
      throw new WorkoutWriteError('A loaded workspace and its version are required.', 'WORKOUT_VERSION_REQUIRED')
    }
    if (!source.online || (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        source.status !== 'ready' || blockedScope.current === writeScope) {
      throw new WorkoutWriteError('Refresh the workspace before saving workouts.', 'WORKOUT_NOT_READY')
    }
    if (!isWorkoutTimezone(source.timezone)) {
      throw new WorkoutWriteError('A trusted workspace timezone is required. Ask an administrator to configure it.', 'WORKOUT_TIMEZONE_REQUIRED')
    }
    const setFailure = (phase, error, blocked) => {
      if (scope.current === writeScope) {
        blockedScope.current = blocked ? writeScope : null
        const frozen = phase === 'conflict' ? {
          workoutState: source.workoutState, workoutVersion: source.workoutVersion, timezone: source.timezone,
        } : null
        setWriteState({ scope: writeScope, phase, error, frozen })
      }
    }
    if (expectedVersion !== source.workoutVersion) {
      setFailure('conflict', new WorkoutWriteError('The workout changed. Refresh and review your draft.', 'WORKOUT_CONFLICT'), true)
      return { status: 'conflict', workout_version: source.workoutVersion }
    }

    writing.current = writeScope
    setPendingScope(writeScope)
    setWriteState(null)
    try {
      const result = await writeWorkoutCloud(supabaseClient, workspaceId, expectedVersion, operation, payload)
      if (scope.current !== writeScope) {
        throw new WorkoutWriteError('The workspace changed while saving. Review it when you return.', 'WORKSPACE_CHANGED')
      }
      if (result.status === 'conflict') {
        setFailure('conflict', new WorkoutWriteError('Another change was saved. Refresh and review before saving again.', 'WORKOUT_CONFLICT'), true)
        return result
      }
      let refreshed = false
      try { refreshed = await source.refresh({ afterWrite: true }) } catch { /* A committed save still needs a refresh. */ }
      if (scope.current !== writeScope) return { ...result, refreshed: false }
      if (!refreshed) {
        setFailure('review_required', new WorkoutWriteError(
          result.status === 'saved' ? 'Changes were saved, but the latest data could not be loaded. Refresh before editing.'
            : 'The record is unavailable. Refresh before editing.', 'WORKOUT_REFRESH_REQUIRED'), true)
      } else if (result.status === 'not_found') {
        setFailure('error', new WorkoutWriteError('The requested workout record is unavailable.', 'WORKOUT_NOT_FOUND'), false)
      } else {
        setWriteState({ scope: writeScope, phase: 'saved', error: null })
      }
      return { ...result, refreshed }
    } catch (error) {
      if (scope.current === writeScope) {
        if (error.uncertain) {
          // The server may have committed. Refetch once, then require review.
          try { await source.refresh({ afterWrite: true }) } catch { /* Keep the uncertain result blocked. */ }
          setFailure('review_required', error, true)
        } else {
          setFailure('error', error, false)
        }
      }
      throw error
    } finally {
      writing.current = false
      setPendingScope(null)
      latest.current.cloud.flushDeferred?.()
    }
  }, [])

  const status = pendingScope === scope.current ? 'saving'
    : cloud.status !== 'ready' ? cloud.status : currentWrite?.phase ?? 'ready'
  const error = cloud.status === 'error' ? cloud.error : currentWrite?.error ?? cloud.error
  // Background refreshes must not replace the view being reviewed after a
  // conflict. Never expose the frozen copy if access or loading has failed.
  const frozen = ['ready', 'refreshing', 'offline'].includes(cloud.status) ? currentWrite?.frozen : null
  const displayed = frozen ?? cloud
  const value = useMemo(() => ({
    workoutState: displayed.workoutState, workoutVersion: displayed.workoutVersion, timezone: displayed.timezone,
    status, error, refresh, saveWorkout,
  }), [displayed.workoutState, displayed.workoutVersion, displayed.timezone, status, error, refresh, saveWorkout])

  return <WorkoutCloudContext.Provider value={value}>{children}</WorkoutCloudContext.Provider>
}

export function useWorkoutCloudContext() {
  const context = useContext(WorkoutCloudContext)
  if (!context) throw new Error('useWorkoutCloudContext must be used inside WorkoutCloudProvider.')
  return context
}
