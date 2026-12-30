import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { supabaseClient } from '../lib/supabase'
import { useAuth } from '../auth/AuthContext'

const WorkspaceContext = createContext(null)

export function WorkspaceProvider({ children }) {
  const { configured, loading: authLoading, user } = useAuth()
  const location = useLocation()
  const [workspaces, setWorkspaces] = useState([])
  const [activeWorkspaceId, setActiveWorkspaceId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [pendingInviteToken, setPendingInviteToken] = useState('')
  const requestId = useRef(0)

  useEffect(() => {
    if (location.pathname !== '/invite') return
    const fragment = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : ''
    const params = new URLSearchParams(fragment)
    const token = params.get('token') || ''
    if (!token) return

    // Keep the one-time credential in React memory only. Replace the URL before
    // rendering the invite screen so it is not left in browser history/address.
    setPendingInviteToken(token)
    window.history.replaceState(window.history.state, document.title, `${window.location.pathname}${window.location.search}`)
  }, [location.pathname])

  useEffect(() => {
    // Keep an invitation only while handling the invite or passing through auth.
    // Email-confirmation callbacks and ordinary workspace routes are separate.
    if (!['/invite', '/login', '/register'].includes(location.pathname)) setPendingInviteToken('')
  }, [location.pathname])

  const refreshWorkspaces = useCallback(async () => {
    const currentRequest = ++requestId.current
    if (!supabaseClient || !configured || !user) {
      setWorkspaces([])
      setActiveWorkspaceId('')
      setLoading(false)
      setError('')
      return []
    }

    setLoading(true)
    setError('')
    try {
      const { data, error: queryError } = await supabaseClient
        .from('workspaces')
        .select('id,name,owner_id,created_at')
        .order('created_at', { ascending: true })

      if (currentRequest !== requestId.current) return []
      if (queryError) throw queryError

      const nextWorkspaces = data || []
      setWorkspaces(nextWorkspaces)
      setActiveWorkspaceId(current => nextWorkspaces.some(workspace => workspace.id === current)
        ? current
        : (nextWorkspaces[0]?.id || ''))
      setLoading(false)
      return nextWorkspaces
    } catch (queryError) {
      if (currentRequest !== requestId.current) return []
      setError('We could not load your shared workspace. Check your connection and try again.')
      setLoading(false)
      throw queryError
    }
  }, [configured, user?.id])

  useEffect(() => {
    if (authLoading) return
    if (!configured || !user) {
      requestId.current += 1
      setWorkspaces([])
      setActiveWorkspaceId('')
      setLoading(false)
      setError('')
      return
    }
    refreshWorkspaces().catch(() => {})
  }, [authLoading, configured, user?.id, refreshWorkspaces])

  const activeWorkspace = useMemo(
    () => workspaces.find(workspace => workspace.id === activeWorkspaceId) || null,
    [workspaces, activeWorkspaceId],
  )

  const createWorkspace = useCallback(async name => {
    if (!user || !supabaseClient) throw new Error('Sign in before creating a workspace.')
    if (workspaces.length) throw new Error('You already have access to a workspace. Select it below.')
    const cleanName = String(name || '').trim()
    if (!cleanName) throw new Error('Enter a name for your workspace.')

    const ownerId = user.id
    const workspaceId = crypto.randomUUID()

    const { error: insertError } = await supabaseClient
      .from('workspaces')
      .insert({ id: workspaceId, name: cleanName, owner_id: ownerId })
    if (insertError) throw insertError

    // The insert request completes only after its AFTER INSERT trigger has run.
    const { data, error: queryError } = await supabaseClient
      .from('workspaces')
      .select('id,name,owner_id,created_at')
      .eq('id', workspaceId)
      .single()
    if (queryError) throw queryError

    setWorkspaces([data])
    setActiveWorkspaceId(data.id)
    setError('')
    return data
  }, [user?.id, workspaces.length])

  const createInvitation = useCallback(async (email, expiresInDays = 7) => {
    if (!user || !activeWorkspace || activeWorkspace.owner_id !== user.id || !supabaseClient) {
      throw new Error('Only the workspace owner can invite a member.')
    }
    const { data, error: rpcError } = await supabaseClient.rpc('create_workspace_invitation', {
      p_workspace_id: activeWorkspace.id,
      p_email: String(email || '').trim().toLowerCase(),
      p_expires_in_days: expiresInDays,
    })
    if (rpcError) throw rpcError
    const invitation = Array.isArray(data) ? data[0] : data
    if (!invitation?.invitation_token || !invitation?.invitation_id) {
      throw new Error('The invitation was created, but its one-time link was not returned. Refresh invitations before trying again.')
    }
    return invitation
  }, [user?.id, activeWorkspace])

  const revokeInvitation = useCallback(async invitationId => {
    if (!user || !activeWorkspace || activeWorkspace.owner_id !== user.id || !supabaseClient) {
      throw new Error('Only the workspace owner can revoke an invitation.')
    }
    const { error: rpcError } = await supabaseClient.rpc('revoke_workspace_invitation', {
      p_invitation_id: invitationId,
    })
    if (rpcError) throw rpcError
  }, [user?.id, activeWorkspace])

  const acceptInvitation = useCallback(async token => {
    if (!user || !supabaseClient) throw new Error('Sign in with the invited account before accepting.')
    if (!user.email_confirmed_at && !user.confirmed_at) {
      throw new Error('Confirm this account’s email address before accepting the invitation.')
    }
    if (!/^[0-9a-f]{64}$/.test(token || '')) {
      throw new Error('This invitation link is incomplete or invalid. Ask the owner for a new link.')
    }
    const { data, error: rpcError } = await supabaseClient.rpc('accept_workspace_invitation', {
      p_invitation_token: token,
    })
    if (rpcError) throw rpcError
    setPendingInviteToken('')
    let workspaceRefreshFailed = false
    try {
      await refreshWorkspaces()
    } catch {
      // The acceptance RPC has already committed. A follow-up list failure must
      // not turn a successful membership change into an acceptance failure.
      workspaceRefreshFailed = true
    }
    return { workspaceId: data, workspaceRefreshFailed }
  }, [user?.id, user?.email_confirmed_at, user?.confirmed_at, refreshWorkspaces])

  const value = {
    workspaces,
    activeWorkspace,
    activeWorkspaceId,
    setActiveWorkspaceId,
    loading: authLoading || loading,
    error,
    refreshWorkspaces,
    createWorkspace,
    createInvitation,
    revokeInvitation,
    acceptInvitation,
    pendingInviteToken,
    clearPendingInvite: () => setPendingInviteToken(''),
  }

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext)
  if (!context) throw new Error('useWorkspace must be used inside WorkspaceProvider.')
  return context
}
