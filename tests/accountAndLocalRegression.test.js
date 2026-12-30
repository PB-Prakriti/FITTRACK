import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'

let server, mocks, AuthProvider, WorkspaceProvider, PersonalDataProvider, useAuth, useWorkspace, useFitState, createRoot, document
const originals = new Map()
function globalValue(name, value) {
  originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
}
before(async () => {
  const window = new EventTarget()
  document = new EventTarget()
  const element = name => Object.assign(new EventTarget(), { nodeType: 1, nodeName: name.toUpperCase(), tagName: name.toUpperCase(),
    ownerDocument: document, style: { setProperty() {} }, childNodes: [], setAttribute() {}, removeAttribute() {},
    appendChild(node) { this.childNodes.push(node); return node },
    removeChild(node) { this.childNodes.splice(this.childNodes.indexOf(node), 1); return node }, addEventListener: EventTarget.prototype.addEventListener,
    removeEventListener: EventTarget.prototype.removeEventListener })
  Object.assign(document, { nodeType: 9, visibilityState: 'visible', defaultView: window, activeElement: null,
    createElement: element, createTextNode: text => ({ nodeType: 3, nodeValue: text, ownerDocument: document }), title: 'FITTRACK' })
  window.document = document
  window.HTMLIFrameElement = class HTMLIFrameElement {}
  window.location = { hash: '', pathname: '/', search: '' }
  window.history = { state: null, replaceState(_state, _title, url) { window.replacedUrl = url } }
  globalValue('window', window)
  globalValue('document', document)
  globalValue('IS_REACT_ACT_ENVIRONMENT', true)
  const storage = new Map()
  globalValue('localStorage', { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key), clear: () => storage.clear() })
  ;({ createRoot } = await import('react-dom/client'))
  const mockId = '\0account-regression-mocks'
  server = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [{ name: 'account-regression-mocks', enforce: 'pre',
      resolveId(source, importer) {
        if (source === 'virtual:account-mocks' ||
          ((importer?.endsWith('/src/auth/AuthContext.jsx') || importer?.endsWith('/src/workspace/WorkspaceContext.jsx')) &&
          ['../lib/supabase'].includes(source))) return mockId
      },
      load(id) {
        if (id !== mockId) return
        return `
          export const isSupabaseConfigured = true
          export let supabaseClient
          export function configure(client) { supabaseClient = client }
        `
      }
    }] })
  mocks = await server.ssrLoadModule('virtual:account-mocks')
  ;({ AuthProvider, useAuth } = await server.ssrLoadModule('/src/auth/AuthContext.jsx'))
  ;({ WorkspaceProvider, useWorkspace } = await server.ssrLoadModule('/src/workspace/WorkspaceContext.jsx'))
  ;({ useFitState } = await server.ssrLoadModule('/src/hooks/useFitState.js'))
  ;({ PersonalDataProvider } = await server.ssrLoadModule('/src/personal/PersonalDataContext.jsx'))
})
after(async () => {
  await server?.close()
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else delete globalThis[name]
  }
})

function fakeClient(initial = { user: { id: 'owner', email: 'owner@example.test', email_confirmed_at: 'confirmed' } }, initialWorkspaces) {
  let listener, session = initial
  const calls = []
  const workspaces = initialWorkspaces ?? [{ id: 'a', name: 'A', owner_id: 'owner' }, { id: 'b', name: 'B', owner_id: 'other' }]
  const client = {
    auth: {
      onAuthStateChange(fn) { listener = fn; return { data: { subscription: { unsubscribe() { listener = null } } } } },
      async getSession() { return { data: { session }, error: null } },
      async signInWithPassword(args) { calls.push(['signIn', args]); return { data: { session }, error: null } },
      async signUp(args) { calls.push(['signUp', args]); return { data: { session: null }, error: null } },
      async signOut() { calls.push(['signOut']); listener?.('SIGNED_OUT', null); return { error: null } },
    },
    from(table) {
      calls.push(['from', table])
      let selectedId
      return {
        select() { return this },
        async insert(row) { calls.push(['insert', row]); workspaces.push(row); return { error: null } },
        eq(_field, value) { selectedId = value; return this },
        async single() { return { data: structuredClone(workspaces.find(w => w.id === selectedId)), error: null } },
        async order() { return { data: structuredClone(workspaces), error: null } },
      }
    },
    async rpc(name, args) {
      calls.push(['rpc', name, args])
      return { data: name === 'create_workspace_invitation' ? { invitation_id: 'invite', invitation_token: 'a'.repeat(64) } : 'a', error: null }
    },
  }
  return { client, calls, emit(next) { session = next; listener?.('SIGNED_IN', next) } }
}

test('workspace creation leaves trusted timezone initialization to the database', async () => {
  const fake = fakeClient(undefined, [])
  const view = await accountView(fake)
  try {
    await act(async () => { await view.value.workspace.createWorkspace(' New workspace ') })
    const inserted = fake.calls.find(call => call[0] === 'insert')[1]
    assert.equal(inserted.name, 'New workspace')
    assert.equal(inserted.owner_id, 'owner')
    assert.deepEqual(Object.keys(inserted).sort(), ['id', 'name', 'owner_id'])
    assert.equal(view.value.workspace.activeWorkspaceId, inserted.id)
  } finally { await view.close() }
})
async function mount(children) {
  const container = document.createElement('div')
  const root = createRoot(container)
  await act(async () => root.render(children))
  return async () => act(async () => root.unmount())
}
function SignedInProbe({ Probe }) { return useAuth().user ? React.createElement(Probe) : null }
async function accountView(fake, path = '/') {
  mocks.configure(fake.client)
  window.location = { hash: path === '/invite' ? '#' + 'token=' + 'a'.repeat(64) : '', pathname: path, search: '' }
  let value
  function Probe() { value = { auth: useAuth(), workspace: useWorkspace() }; return null }
  const close = await mount(React.createElement(AuthProvider, null,
    React.createElement(MemoryRouter, { initialEntries: [path] }, React.createElement(WorkspaceProvider, null, React.createElement(Probe)))))
  return { get value() { return value }, close }
}

test('restores auth, switches accessible workspaces and signs out without creating anything', async () => {
  const fake = fakeClient()
  const view = await accountView(fake)
  try {
    assert.equal(view.value.auth.user.id, 'owner')
    assert.equal(view.value.workspace.activeWorkspaceId, 'a')
    await act(async () => view.value.workspace.setActiveWorkspaceId('b'))
    assert.equal(view.value.workspace.activeWorkspace.id, 'b')
    assert.ok(fake.calls.every(call => call[0] === 'from' && call[1] === 'workspaces'))
    await act(async () => view.value.auth.signOut())
    assert.equal(view.value.auth.user, null)
    assert.equal(view.value.workspace.activeWorkspaceId, '')
    assert.deepEqual(view.value.workspace.workspaces, [])
  } finally { await view.close() }
})

test('owner invitations require explicit actions and member cannot create or revoke', async () => {
  const fake = fakeClient()
  const view = await accountView(fake)
  try {
    assert.equal(fake.calls.filter(call => call[0] === 'rpc').length, 0)
    await act(async () => { await view.value.workspace.createInvitation(' MEMBER@EXAMPLE.TEST ') })
    assert.deepEqual(fake.calls.at(-1), ['rpc', 'create_workspace_invitation', {
      p_workspace_id: 'a', p_email: 'member@example.test', p_expires_in_days: 7,
    }])
    await act(async () => { await view.value.workspace.revokeInvitation('invite') })
    assert.equal(fake.calls.at(-1)[1], 'revoke_workspace_invitation')
    await act(async () => view.value.workspace.setActiveWorkspaceId('b'))
    const count = fake.calls.length
    await assert.rejects(view.value.workspace.createInvitation('x@example.test'), /Only the workspace owner/)
    await assert.rejects(view.value.workspace.revokeInvitation('invite'), /Only the workspace owner/)
    assert.equal(fake.calls.length, count)
  } finally { await view.close() }
})

test('invitation token is kept in memory and acceptance requires a confirmed account', async () => {
  const fake = fakeClient({ user: { id: 'member', email: 'member@example.test' } })
  const view = await accountView(fake, '/invite')
  try {
    assert.equal(view.value.workspace.pendingInviteToken, 'a'.repeat(64))
    assert.equal(window.replacedUrl, '/invite')
    await assert.rejects(view.value.workspace.acceptInvitation('a'.repeat(64)), /Confirm this account/)
    await act(async () => fake.emit({ user: { id: 'member', email_confirmed_at: 'confirmed' } }))
    await assert.rejects(view.value.workspace.acceptInvitation('bad'), /incomplete or invalid/)
    await act(async () => { await view.value.workspace.acceptInvitation('a'.repeat(64)) })
    assert.ok(fake.calls.some(call => call[0] === 'rpc' && call[1] === 'accept_workspace_invitation'))
    assert.equal(view.value.workspace.pendingInviteToken, '')
  } finally { await view.close() }
})

test('a rejected invitation does not grant access or clear the pending token', async () => {
  const fake = fakeClient({ user: { id: 'member', email: 'other@example.test', email_confirmed_at: 'confirmed' } })
  fake.client.rpc = async () => ({ data: null, error: new Error('Invitation does not match this account.') })
  const view = await accountView(fake, '/invite')
  try {
    await act(async () => {
      await assert.rejects(view.value.workspace.acceptInvitation('a'.repeat(64)), /does not match/)
    })
    assert.equal(view.value.workspace.pendingInviteToken, 'a'.repeat(64))
  } finally { await view.close() }
})

test('local nutrition, weight, goals and College changes persist without changing workout records', async () => {
  localStorage.clear()
  const fake = fakeClient()
  mocks.configure(fake.client)
  let fit
  function Probe() { fit = useFitState(); return null }
  const close = await mount(React.createElement(AuthProvider, null,
    React.createElement(PersonalDataProvider, null, React.createElement(SignedInProbe, { Probe }))))
  try {
    const original = structuredClone(fit[0])
    await act(async () => fit[1](old => ({ ...old, weights: [{ id: 'w', date: '2026-12-28', weight: 70, createdAt: '2026-12-28T00:00:00Z' }],
      nutrition: { ...old.nutrition, foodLogsByDate: { '2026-12-28': [{ id: 'food', calories: 200 }] } },
      goals: [{ id: 'goal', title: 'Strength' }],
      college: { ...old.college, dailySchedulesByDate: { '2026-12-28': [{ id: 'activity', title: 'Class' }] },
        mealPrepByDate: { '2026-12-28': { lunch: true } }, reminders: { ...old.college.reminders, water: true } },
    })))
    const saved = JSON.parse(localStorage.getItem('fittrack.personal.v2:owner'))
    assert.equal(localStorage.getItem('fittrack.workouts.v1'), null)
    assert.equal(saved.weights[0].weight, 70)
    assert.equal(saved.nutrition.foodLogsByDate['2026-12-28'][0].calories, 200)
    assert.equal(saved.goals[0].title, 'Strength')
    assert.equal(saved.college.dailySchedulesByDate['2026-12-28'][0].title, 'Class')
    assert.equal(saved.college.mealPrepByDate['2026-12-28'].lunch, true)
    assert.equal(saved.college.reminders.water, true)
    assert.deepEqual(saved.records, original.records)
    assert.deepEqual(saved.plans, original.plans)
    assert.deepEqual(saved.college.rescheduledWorkouts, original.college.rescheduledWorkouts)
  } finally { await close(); localStorage.clear() }
})

test('personal state clears on sign-out and switches accounts without exposing old data', async () => {
  localStorage.clear()
  const fake = fakeClient()
  mocks.configure(fake.client)
  let fit
  const seen = []
  function Probe() { fit = useFitState(); seen.push(fit[0].weights.map(row => row.id)); return null }
  function Gate() { return useAuth().user ? React.createElement(Probe) : null }
  const close = await mount(React.createElement(AuthProvider, null,
    React.createElement(PersonalDataProvider, null, React.createElement(Gate))))
  try {
    await act(async () => fit[1](old => ({ ...old, weights: [{ id: 'owner-weight', date: '2026-01-01', weight: 70 }] })))
    const staleUpdate = fit[1]
    await act(async () => fake.emit(null))
    seen.length = 0
    await act(async () => fake.emit({ user: { id: 'member' } }))
    assert.ok(seen.every(ids => !ids.includes('owner-weight')))
    await act(async () => staleUpdate(old => ({ ...old, weights: [{ id: 'stale' }] })))
    assert.equal(JSON.parse(localStorage.getItem('fittrack.personal.v2:owner')).weights[0].id, 'owner-weight')
    await act(async () => fit[1](old => ({ ...old, weights: [{ id: 'member-weight', date: '2026-01-02', weight: 80 }] })))
    await act(async () => fake.emit({ user: { id: 'owner' } }))
    assert.equal(fit[0].weights[0].id, 'owner-weight')
    assert.equal(JSON.parse(localStorage.getItem('fittrack.personal.v2:member')).weights[0].id, 'member-weight')
  } finally { await close(); localStorage.clear() }
})

test('malformed storage and failed writes cannot replace existing personal data', async () => {
  localStorage.clear()
  const fake = fakeClient()
  mocks.configure(fake.client)
  const key = 'fittrack.personal.v2:owner'
  localStorage.setItem(key, '{broken')
  let fit
  function Probe() { fit = useFitState(); return null }
  const close = await mount(React.createElement(AuthProvider, null,
    React.createElement(PersonalDataProvider, null, React.createElement(SignedInProbe, { Probe }))))
  try {
    assert.equal(fit[2].readOnly, true)
    await act(async () => fit[1](old => ({ ...old, weights: [] })))
    assert.equal(localStorage.getItem(key), '{broken')
  } finally { await close(); localStorage.clear() }
  const setItem = localStorage.setItem
  localStorage.setItem = () => { throw new Error('Quota exceeded') }
  const closeAgain = await mount(React.createElement(AuthProvider, null,
    React.createElement(PersonalDataProvider, null, React.createElement(SignedInProbe, { Probe }))))
  try {
    await act(async () => fit[1](old => ({ ...old, weights: [{ id: 'unsaved' }] })))
    assert.deepEqual(fit[0].weights, [])
    assert.match(fit[2].message, /not saved/)
    assert.equal(localStorage.getItem(key), null)
  } finally { await closeAgain(); localStorage.setItem = setItem; localStorage.clear() }
})

test('unavailable storage blocks edits until data can be reloaded', async () => {
  const fake = fakeClient()
  mocks.configure(fake.client)
  const getItem = localStorage.getItem
  localStorage.getItem = () => { throw new Error('Storage unavailable') }
  let fit
  function Probe() { fit = useFitState(); return null }
  const close = await mount(React.createElement(AuthProvider, null,
    React.createElement(PersonalDataProvider, null, React.createElement(SignedInProbe, { Probe }))))
  try {
    assert.equal(fit[2].readOnly, true)
    localStorage.getItem = getItem
    await act(async () => fit[1](old => ({ ...old, weights: [] })))
    assert.equal(localStorage.getItem('fittrack.personal.v2:owner'), null)
  } finally { await close(); localStorage.getItem = getItem; localStorage.clear() }
})
