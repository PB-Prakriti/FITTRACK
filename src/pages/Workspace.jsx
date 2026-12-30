import { useEffect, useState } from 'react'
import { ArrowRight, Check, Copy, Crown, Link2, LoaderCircle, LockKeyhole, RefreshCw, ShieldCheck, UserRound, UsersRound, X } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { supabaseClient } from '../lib/supabase'
import { useWorkspace } from '../workspace/WorkspaceContext'
import { PageHeading } from '../components/Layout'

function invitationErrorText(error) {
  const text = `${error?.code || ''} ${error?.message || ''}`.toLowerCase()
  if (text.includes('23505') || /active invitation already exists|duplicate key/.test(text)) {
    return 'An active invitation already exists for this email. Use the link copied when it was created. FITTRACK cannot recover its raw one-time token after that display is lost; if no copy remains, the owner must explicitly revoke this invitation and issue a replacement.'
  }
  if (/already a workspace member/.test(text)) return 'This account is already a member of this workspace.'
  if (/only this workspace owner|only the workspace owner/.test(text)) return 'Only the workspace owner can do that.'
  if (/confirmed|email|42501/.test(text)) return 'This account cannot accept that invitation. Sign in with the invited, confirmed email address.'
  if (/expired|revoked|already used|invalid/.test(text)) return 'This invitation is invalid, expired, revoked, or already used. Ask the owner for a new invitation.'
  return 'We could not complete that request. Check your connection and try again.'
}

function workspaceSetupErrorText(error) {
  const text = `${error?.code || ''} ${error?.message || ''}`.toLowerCase()
  if (text.includes('23505')) return 'A workspace could not be created because a conflicting record already exists. Refresh workspace access and try again.'
  if (text.includes('42501') || /row-level security|permission denied/.test(text)) {
    return 'Workspace creation was rejected by the database access policy. Sign out and back in to FITTRACK-TEST, then try again. If it continues, check that this account is signed in to the test project.'
  }
  return 'We could not create the workspace. Check your connection and try again.'
}

function WorkspaceSetup() {
  const { user } = useAuth()
  const { createWorkspace } = useWorkspace()
  const [name, setName] = useState('FITTRACK shared space')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await createWorkspace(name)
    } catch (createError) {
      setError(workspaceSetupErrorText(createError))
    } finally {
      setBusy(false)
    }
  }

  return <>
    <PageHeading kicker="SET UP YOUR SHARED SPACE" title={<>Start your <span className="lime">workspace.</span></>} />
    <div className="workspace-setup-grid">
      <section className="workspace-panel workspace-setup-panel">
        <div className="workspace-icon"><UsersRound size={21}/></div>
        <div className="eyebrow">ONE SPACE, TWO ACCOUNTS</div>
        <h2>Create your shared FITTRACK space</h2>
        <p>Your account becomes the owner. You can invite the second person by their email after the workspace is created.</p>
        <form className="workspace-form" onSubmit={submit}>
          <label htmlFor="workspace-name">Workspace name</label>
          <input id="workspace-name" value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder="FITTRACK shared space" required/>
          <div className="workspace-account-note"><UserRound size={15}/><span>Creating as <b>{user?.email}</b></span></div>
          {error && <div className="workspace-feedback workspace-feedback-error" role="alert">{error}</div>}
          <button className="primary-button workspace-submit" type="submit" disabled={busy}>{busy ? <><LoaderCircle className="workspace-spin" size={15}/> Creating workspace…</> : <>Create workspace <ArrowRight size={15}/></>}</button>
        </form>
      </section>
      <aside className="workspace-panel workspace-setup-aside">
        <div className="workspace-setup-aside-mark"><ShieldCheck size={18}/></div>
        <h3>Shared access, with clear roles</h3>
        <p>The creator is the owner. The invited account joins as a member after accepting a one-time invitation while signed in with its confirmed email.</p>
        <div className="workspace-security-note"><LockKeyhole size={14}/> Protected by your workspace access policies</div>
      </aside>
    </div>
  </>
}

function MembershipCard({ membership, workspace, user }) {
  const isOwner = membership.user_id === workspace.owner_id
  const isSelf = membership.user_id === user?.id
  const displayName = isSelf
    ? (user.email || 'Your account')
    : isOwner ? 'Workspace owner' : 'Workspace member'
  return <div className="workspace-member-row">
    <div className={`workspace-member-avatar ${isOwner ? 'workspace-owner-avatar' : ''}`}>{isOwner ? <Crown size={16}/> : <UserRound size={16}/>}</div>
    <div className="workspace-member-copy"><strong>{displayName}</strong><span>{isSelf ? 'Signed in account' : membership.joined_at ? 'Joined ' + new Date(membership.joined_at).toLocaleDateString() : 'Workspace access'}</span></div>
    <span className={`workspace-role ${isOwner ? 'workspace-role-owner' : ''}`}>{isOwner ? 'OWNER' : 'MEMBER'}</span>
  </div>
}

function InvitationRow({ invitation, onRevoke, busyId }) {
  const isAccepted = Boolean(invitation.accepted_at)
  const isRevoked = Boolean(invitation.revoked_at)
  const isExpired = !isAccepted && !isRevoked && new Date(invitation.expires_at).getTime() <= Date.now()
  const pending = !isAccepted && !isRevoked && !isExpired
  const status = isAccepted ? 'Accepted' : isRevoked ? 'Revoked' : isExpired ? 'Expired' : 'Pending'
  return <div className="workspace-invitation-row">
    <div className="workspace-invitation-copy"><strong>{invitation.intended_email}</strong><span>Expires {new Date(invitation.expires_at).toLocaleDateString()}</span></div>
    <span className={`workspace-invite-status ${pending ? 'is-pending' : ''}`}>{status}</span>
    {pending && <button className="workspace-icon-action" disabled={busyId === invitation.id} onClick={() => onRevoke(invitation.id)} aria-label={`Revoke invitation for ${invitation.intended_email}`} title="Revoke invitation">{busyId === invitation.id ? <LoaderCircle className="workspace-spin" size={15}/> : <X size={15}/>}</button>}
  </div>
}

export function WorkspaceOverview({ embedded = false }) {
  const { user } = useAuth()
  const { workspaces, activeWorkspace, activeWorkspaceId, setActiveWorkspaceId, refreshWorkspaces, createInvitation, revokeInvitation } = useWorkspace()
  const [members, setMembers] = useState([])
  const [invitations, setInvitations] = useState([])
  const [detailLoading, setDetailLoading] = useState(true)
  const [detailError, setDetailError] = useState('')
  const [email, setEmail] = useState('')
  const [inviteBusy, setInviteBusy] = useState(false)
  const [revokeBusyId, setRevokeBusyId] = useState('')
  const [actionError, setActionError] = useState('')
  const [inviteLink, setInviteLink] = useState('')
  const [copied, setCopied] = useState(false)

  const owner = activeWorkspace?.owner_id === user?.id

  async function loadDetails() {
    if (!activeWorkspace || !supabaseClient) return
    setDetailLoading(true)
    setDetailError('')
    try {
      const memberRequest = supabaseClient
        .from('workspace_members')
        .select('workspace_id,user_id,role,created_by,joined_at')
        .eq('workspace_id', activeWorkspace.id)
        .order('joined_at', { ascending: true })
      const invitationRequest = owner
        ? supabaseClient.from('workspace_invitations')
          .select('id,intended_email,role,created_at,expires_at,accepted_at,accepted_by,revoked_at')
          .eq('workspace_id', activeWorkspace.id)
          .order('created_at', { ascending: false })
        : Promise.resolve({ data: [], error: null })
      const [memberResult, invitationResult] = await Promise.all([memberRequest, invitationRequest])
      if (memberResult.error || invitationResult.error) throw memberResult.error || invitationResult.error
      setMembers(memberResult.data || [])
      setInvitations(invitationResult.data || [])
    } catch {
      setDetailError('Workspace details are unavailable. Your account may not have permission to view this workspace.')
      setMembers([])
      setInvitations([])
    } finally {
      setDetailLoading(false)
    }
  }

  useEffect(() => { loadDetails() }, [activeWorkspaceId, owner])

  async function handleInvite(event) {
    event.preventDefault()
    setActionError('')
    setCopied(false)
    setInviteBusy(true)
    try {
      const invitation = await createInvitation(email, 7)
      const link = `${window.location.origin}/invite#token=${encodeURIComponent(invitation.invitation_token)}`
      setInviteLink(link)
      setEmail('')
      await loadDetails()
    } catch (error) {
      setActionError(invitationErrorText(error))
    } finally {
      setInviteBusy(false)
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(inviteLink)
      setCopied(true)
    } catch {
      setActionError('Clipboard access was blocked. Select and copy the one-time link from the field.')
    }
  }

  async function handleRevoke(invitationId) {
    setActionError('')
    setRevokeBusyId(invitationId)
    try {
      await revokeInvitation(invitationId)
      setInviteLink('')
      await loadDetails()
    } catch (error) {
      setActionError(invitationErrorText(error))
    } finally {
      setRevokeBusyId('')
    }
  }

  if (!activeWorkspace) return <WorkspaceSetup/>

  return <>
    {embedded ? workspaces.length > 1 && <label className="workspace-picker-label">Workspace<select value={activeWorkspaceId} onChange={event => setActiveWorkspaceId(event.target.value)}>{workspaces.map(workspace => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></label> :
    <PageHeading kicker="YOUR SHARED SPACE" title={<>Workspace <span className="lime">members.</span></>}>
      {workspaces.length > 1 && <label className="workspace-picker-label">Workspace<select value={activeWorkspaceId} onChange={event => setActiveWorkspaceId(event.target.value)}>{workspaces.map(workspace => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></label>}
    </PageHeading>}
    <section className="workspace-hero workspace-panel">
      <div className="workspace-hero-icon"><UsersRound size={20}/></div>
      <div className="workspace-hero-copy"><span className="eyebrow">SHARED FITTRACK SPACE</span><h2>{activeWorkspace.name}</h2><p>Manage the people who share this workspace.</p></div>
      <button className="workspace-refresh" onClick={() => { refreshWorkspaces().then(loadDetails).catch(() => {}) }}><RefreshCw size={14}/> Refresh</button>
    </section>

    <div className="workspace-content-grid">
      <section className="workspace-panel">
        <div className="workspace-section-heading"><div><span className="eyebrow">PEOPLE WITH ACCESS</span><h2>Members <span>{members.length}</span></h2></div><ShieldCheck size={18}/></div>
        {detailLoading ? <div className="workspace-inline-loading"><LoaderCircle className="workspace-spin" size={17}/> Loading members…</div> : detailError ? <div className="workspace-feedback workspace-feedback-error" role="alert">{detailError}<button className="text-button" onClick={loadDetails}>Retry</button></div> : members.length ? <div className="workspace-member-list">{members.map(member => <MembershipCard key={`${member.workspace_id}-${member.user_id}`} membership={member} workspace={activeWorkspace} user={user}/>)}</div> : <div className="workspace-empty">No membership records were returned for this workspace.</div>}
        <p className="workspace-panel-foot">Members can access this workspace. Only the owner can issue or revoke invitations.</p>
      </section>

      <section className="workspace-panel workspace-invite-panel">
        <div className="workspace-section-heading"><div><span className="eyebrow">GROW YOUR SPACE</span><h2>Invite a member</h2></div><Link2 size={18}/></div>
        {owner ? <>
          <p className="workspace-section-copy">Send a seven-day, single-use invitation to the exact email address the other person will confirm in their FITTRACK account.</p>
          <form className="workspace-form workspace-invite-form" onSubmit={handleInvite}>
            <label htmlFor="invite-email">Email address</label>
            <input id="invite-email" type="email" inputMode="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="person@example.com" required/>
            {actionError && <div className="workspace-feedback workspace-feedback-error" role="alert">{actionError}</div>}
            <button className="primary-button workspace-submit" disabled={inviteBusy}>{inviteBusy ? <><LoaderCircle className="workspace-spin" size={15}/> Creating invite…</> : <>Create invitation <ArrowRight size={15}/></>}</button>
          </form>
          {inviteLink && <div className="workspace-link-card"><div className="workspace-link-top"><span><ShieldCheck size={14}/> ONE-TIME INVITATION LINK</span><span>Shown only in this session</span></div><input aria-label="One-time invitation link" readOnly value={inviteLink} onFocus={event => event.target.select()}/><button className="workspace-copy-button" onClick={handleCopy}>{copied ? <Check size={14}/> : <Copy size={14}/>} {copied ? 'Copied' : 'Copy link'}</button><p>Share this link privately and keep a copy until it is accepted. The raw token is not saved to FITTRACK storage and cannot be recovered after this display is lost.</p></div>}
          <div className="workspace-invitation-list"><div className="workspace-list-heading">Invitations <span>{invitations.length}</span></div>{detailLoading ? <div className="workspace-inline-loading"><LoaderCircle className="workspace-spin" size={15}/> Loading invitations…</div> : invitations.length ? invitations.map(invitation => <InvitationRow key={invitation.id} invitation={invitation} onRevoke={handleRevoke} busyId={revokeBusyId}/>) : <div className="workspace-empty workspace-empty-compact">No invitations yet.</div>}</div>
        </> : <div className="workspace-member-note"><LockKeyhole size={16}/><p>Invitation controls are available to the workspace owner.</p></div>}
      </section>
    </div>
  </>
}

export default function WorkspacePage() {
  const { loading, error, workspaces, activeWorkspaceId, refreshWorkspaces } = useWorkspace()
  const { user } = useAuth()
  if (loading) return <main className="workspace-loading"><LoaderCircle className="workspace-spin" size={20}/> Loading workspace access…</main>
  if (error && !workspaces.length) return <div className="workspace-route-error"><div className="workspace-feedback workspace-feedback-error" role="alert">{error}</div><button className="secondary-button" onClick={() => refreshWorkspaces().catch(() => {})}><RefreshCw size={14}/> Try again</button></div>
  // Drop pending detail requests and invitation UI when the workspace changes.
  return <WorkspaceOverview key={`${user?.id || ''}:${activeWorkspaceId || ''}`}/>
}

export function InvitationAcceptancePage() {
  const { user, configured, signOut } = useAuth()
  const { pendingInviteToken, acceptInvitation, clearPendingInvite } = useWorkspace()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [complete, setComplete] = useState(false)
  const [workspaceRefreshFailed, setWorkspaceRefreshFailed] = useState(false)
  const confirmedEmail = Boolean(user?.email_confirmed_at || user?.confirmed_at)

  async function handleAccept() {
    setError('')
    setBusy(true)
    try {
      const result = await acceptInvitation(pendingInviteToken)
      setWorkspaceRefreshFailed(result.workspaceRefreshFailed)
      setComplete(true)
      window.setTimeout(() => navigate('/workspace', { replace: true }), 800)
    } catch (acceptError) {
      setError(invitationErrorText(acceptError))
    } finally {
      setBusy(false)
    }
  }

  async function handleSignOut() {
    try { await signOut() } catch { setError('Could not sign out. Please try again.') }
  }

  return <main className="workspace-invite-screen"><section className="workspace-panel workspace-invite-card">
    <div className="workspace-icon"><Link2 size={20}/></div>
    <div className="eyebrow">FITTRACK WORKSPACE INVITATION</div>
    <h1>{complete ? <>You’re <span className="lime">in.</span></> : <>Join a shared <span className="lime">space.</span></>}</h1>
    <p>{complete ? 'Your membership is active. Opening your workspace…' : 'Accept this one-time invitation with the account that owns the invited, confirmed email address.'}</p>
    {!configured && <div className="workspace-feedback workspace-feedback-error" role="alert">Supabase is not configured. Set the testing project in `.env.development.local` and restart Vite.</div>}
    {configured && !user && <div className="workspace-auth-actions"><Link className="primary-button" to="/login" state={{ from: { pathname: '/invite' } }}>Sign in to accept <ArrowRight size={15}/></Link><Link className="secondary-button" to="/register" state={{ from: { pathname: '/invite' } }}>Create invited account</Link></div>}
    {configured && user && !pendingInviteToken && !complete && <div className="workspace-feedback workspace-feedback-error" role="alert">This invitation link has no token. FITTRACK stores only a token hash and cannot recover the raw one-time link after it is lost. Ask the owner for the original copied link; if no copy remains, the owner must explicitly revoke the pending invitation and issue a replacement.</div>}
    {configured && user && pendingInviteToken && !complete && <>
      <div className="workspace-account-note"><UserRound size={15}/><span>Signed in as <b>{user.email}</b></span></div>
      {!confirmedEmail && <div className="workspace-feedback workspace-feedback-error" role="alert">Confirm this account’s email address before accepting the invitation.</div>}
      {error && <div className="workspace-feedback workspace-feedback-error" role="alert">{error}</div>}
      <div className="workspace-auth-actions"><button className="primary-button" disabled={busy || !confirmedEmail} onClick={handleAccept}>{busy ? <><LoaderCircle className="workspace-spin" size={15}/> Checking invitation…</> : <>Accept invitation <ArrowRight size={15}/></>}</button><button className="secondary-button" onClick={handleSignOut}>Sign out and use another account</button></div>
    </>}
    {complete && <div className="workspace-success"><Check size={15}/> Membership accepted{workspaceRefreshFailed ? '. Workspace access was saved, but the member list could not refresh yet; retry from the Workspace page.' : ''}</div>}
    {pendingInviteToken && <button className="workspace-cancel-invite" onClick={() => { clearPendingInvite(); navigate('/', { replace: true }) }}>Discard this invitation</button>}
  </section></main>
}
