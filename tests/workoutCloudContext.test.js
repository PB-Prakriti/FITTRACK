import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createServer } from 'vite'

let server, mocks, provider, createRoot
const originals = new Map()

function setGlobal(name, value) {
  originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
}

// A DOM container without rendered host elements is enough to exercise React's
// effects and context subscriptions in these tests.
before(async () => {
  const window = new EventTarget()
  const document = new EventTarget()
  Object.assign(document, { nodeType: 9, visibilityState: 'visible', defaultView: window,
    activeElement: null, createElement: () => ({ style: {}, setAttribute() {} }) })
  window.document = document
  window.HTMLIFrameElement = class HTMLIFrameElement {}
  setGlobal('window', window)
  setGlobal('document', document)
  setGlobal('navigator', { onLine: true, userAgent: 'test' })
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  ;({ createRoot } = await import('react-dom/client'))

  const mockId = '\0fittrack-test-mocks'
  server = await createServer({
    configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [{
      name: 'workout-context-mocks',
      enforce: 'pre',
      resolveId(source, importer) {
        if (source === 'virtual:fittrack-test-mocks' ||
          (importer?.endsWith('/src/hooks/useWorkoutCloud.js') &&
            ['../auth/AuthContext', '../workspace/WorkspaceContext', '../lib/supabase', '../lib/workoutCloud'].includes(source)) ||
          (importer?.endsWith('/src/workspace/WorkoutCloudContext.jsx') &&
            ['../auth/AuthContext', './WorkspaceContext', '../lib/supabase'].includes(source))) return mockId
      },
      load(id) {
        if (id !== mockId) return
        return `
          let auth = {}, workspace = {}, loader, rpc
          export const supabaseClient = { rpc(...args) { return rpc(...args) } }
          export function setRpc(fn) { rpc = fn }
          export function setMocks(a, w, l) { auth = a; workspace = w; loader = l }
          export function useAuth() { return auth }
          export function useWorkspace() { return workspace }
          export function loadWorkoutCloud(...args) { return loader(...args) }
        `
      },
    }],
  })
  mocks = await server.ssrLoadModule('virtual:fittrack-test-mocks')
  provider = await server.ssrLoadModule('/src/workspace/WorkoutCloudContext.jsx')
})

after(async () => {
  await server?.close()
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else delete globalThis[name]
  }
})

const signedIn = { user: { id: 'user-a' }, loading: false }
const workspace = id => ({ activeWorkspaceId: id, loading: false })
const loaded = id => ({
  state: { plans: { Monday: { title: id } }, workoutVersion: 'version-' + id, timezone: 'Asia/Kolkata' },
  rows: { workspace: { id } },
})

async function mount(loader) {
  const container = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', ownerDocument: document })
  const root = createRoot(container)
  let values = []
  let pageKey = 'first'
  function Probe() {
    values.push(provider.useWorkoutCloudContext())
    return null
  }
  const render = async () => {
    values = []
    await act(async () => root.render(React.createElement(provider.WorkoutCloudProvider, { pageKey },
      React.createElement(Probe), React.createElement(Probe))))
  }
  mocks.setMocks(signedIn, workspace('workspace-a'), loader)
  mocks.setRpc(() => { throw new Error('Unexpected RPC') })
  await render()
  return { render, setPage: key => { pageKey = key }, get values() { return values }, get value() { return values.at(-1) },
    close: async () => act(async () => root.unmount()) }
}

test('initializes once for multiple consumers and rejects invalid operations', async () => {
  const calls = []
  const view = await mount(async (_client, id, user) => { calls.push([id, user]); return loaded(id) })
  try {
    assert.deepEqual(calls, [['workspace-a', 'user-a']])
    assert.equal(view.values[0], view.values[1])
    assert.equal(view.value.status, 'ready')
    assert.equal(view.value.workoutVersion, 'version-workspace-a')
    assert.equal(view.value.timezone, 'Asia/Kolkata')
    await act(async () => {
      await assert.rejects(view.value.saveWorkout('invalid', {}, view.value.workoutVersion), { code: 'WORKOUT_INVALID_OPERATION' })
    })
  } finally { await view.close() }
})

test('missing or invalid workspace timezone keeps workout writes blocked', async () => {
  for (const timezone of [null, 'Invalid/Zone', '+05:30']) {
    const view = await mount(async (_client, id) => {
      const result = loaded(id)
      result.state.timezone = timezone
      return result
    })
    let calls = 0
    mocks.setRpc(() => { calls++; throw new Error('Unexpected RPC') })
    try {
      await act(async () => {
        await assert.rejects(view.value.saveWorkout('session', { date: '2026-01-01' }, view.value.workoutVersion),
          { code: 'WORKOUT_TIMEZONE_REQUIRED' })
      })
      assert.equal(calls, 0)
    } finally { await view.close() }
  }
})

test('clears old data on workspace change and sign-out', async () => {
  let resolveNext
  const loader = async (_client, id) => id === 'workspace-a' ? loaded(id) : new Promise(resolve => { resolveNext = resolve })
  const view = await mount(loader)
  try {
    mocks.setMocks(signedIn, workspace('workspace-b'), loader)
    await view.render()
    assert.equal(view.value.workoutState, null)
    assert.equal(view.value.status, 'loading')
    await act(async () => resolveNext(loaded('workspace-b')))
    assert.equal(view.value.workoutVersion, 'version-workspace-b')
    mocks.setMocks({ user: null, loading: false }, workspace(''), loader)
    await view.render()
    assert.equal(view.value.workoutState, null)
    assert.equal(view.value.workoutVersion, null)
    assert.equal(view.value.status, 'idle')
  } finally { await view.close() }
})

test('refresh uses the shared hook and propagates errors', async () => {
  let calls = 0
  const failure = new Error('Network unavailable')
  const view = await mount(async (_client, id) => { if (++calls > 1) throw failure; return loaded(id) })
  try {
    await act(async () => { assert.equal(await view.value.refresh(), false) })
    assert.equal(calls, 2)
    assert.equal(view.value.status, 'error')
    assert.equal(view.value.error, failure)
    assert.equal(view.value.workoutState, null)
  } finally { await view.close() }
})

test('offline retains only the current workspace snapshot and reconnect refreshes', async () => {
  let calls = 0
  const view = await mount(async (_client, id) => { calls++; return loaded(id) })
  try {
    await act(async () => { navigator.onLine = false; window.dispatchEvent(new Event('offline')) })
    assert.equal(view.value.status, 'offline')
    assert.equal(view.value.workoutVersion, 'version-workspace-a')
    await act(async () => { navigator.onLine = true; window.dispatchEvent(new Event('online')) })
    assert.equal(view.value.status, 'ready')
    assert.equal(calls, 2)
  } finally { navigator.onLine = true; await view.close() }
})

test('saves through the RPC with the edited version and refreshes', async () => {
  let reads = 0
  const view = await mount(async (_client, id) => {
    const result = loaded(id)
    if (++reads > 1) result.state.workoutVersion = 'version-next'
    return result
  })
  const calls = []
  mocks.setRpc(async (...args) => { calls.push(args); return { data: { status: 'saved', workout_version: 'version-next' }, error: null } })
  try {
    const payload = { date: '2025-01-01', is_completed: true, exercise_ids: [] }
    let result
    await act(async () => { result = await view.value.saveWorkout('session', payload, 'version-workspace-a') })
    assert.equal(result.refreshed, true)
    assert.equal(view.value.status, 'saved')
    assert.deepEqual(calls, [['fittrack_workout_write', {
      p_workspace_id: 'workspace-a', p_expected_version: 'version-workspace-a',
      p_operation: 'session', p_payload: payload,
    }]])
    assert.equal(view.value.workoutVersion, 'version-next')
    assert.equal(reads, 2)
  } finally { await view.close() }
})

test('conflicts preserve data and require an explicit refresh', async () => {
  let reads = 0, writes = 0
  const view = await mount(async (_client, id) => {
    const result = loaded(id)
    if (++reads > 1) result.state.workoutVersion = 'newer'
    return result
  })
  mocks.setRpc(async () => { writes++; return { data: { status: 'conflict', workout_version: 'newer' } } })
  try {
    const original = view.value.workoutState
    let result
    await act(async () => { result = await view.value.saveWorkout('reset', { date: '2025-01-01' }, view.value.workoutVersion) })
    assert.equal(result.status, 'conflict')
    assert.equal(view.value.workoutState, original)
    assert.equal(view.value.status, 'conflict')
    assert.equal(reads, 1)
    await assert.rejects(view.value.saveWorkout('reset', {}, view.value.workoutVersion), { code: 'WORKOUT_NOT_READY' })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    assert.equal(view.value.workoutState, original)
    assert.equal(view.value.workoutVersion, 'version-workspace-a')
    await act(async () => { assert.equal(await view.value.refresh(), true) })
    assert.equal(view.value.status, 'ready')
    assert.equal(view.value.workoutVersion, 'newer')
    assert.equal(writes, 1)
  } finally { await view.close() }
})

test('not_found refreshes and reports the unavailable record', async () => {
  let reads = 0
  const view = await mount(async (_client, id) => { reads++; return loaded(id) })
  mocks.setRpc(async () => ({ data: { status: 'not_found' } }))
  try {
    let result
    await act(async () => { result = await view.value.saveWorkout('reset', { date: '2025-01-01' }, view.value.workoutVersion) })
    assert.equal(result.status, 'not_found')
    assert.equal(result.refreshed, true)
    assert.equal(reads, 2)
    assert.equal(view.value.error.code, 'WORKOUT_NOT_FOUND')
  } finally { await view.close() }
})

test('uncertain network failures refresh and block writes until reviewed', async () => {
  let reads = 0, writes = 0
  const view = await mount(async (_client, id) => { reads++; return loaded(id) })
  mocks.setRpc(async () => { writes++; return { error: { message: 'Failed to fetch' } } })
  try {
    await act(async () => {
      await assert.rejects(view.value.saveWorkout('plan', {}, view.value.workoutVersion),
        { code: 'WORKOUT_SAVE_UNCERTAIN', uncertain: true })
    })
    assert.equal(reads, 2)
    assert.equal(view.value.status, 'review_required')
    await assert.rejects(view.value.saveWorkout('plan', {}, view.value.workoutVersion), { code: 'WORKOUT_NOT_READY' })
    await act(async () => { await view.value.refresh() })
    assert.equal(view.value.status, 'ready')
    assert.equal(writes, 1)
  } finally { await view.close() }
})

test('serializes writes and reports SQL rejections without retrying', async () => {
  let finish, writes = 0, reads = 0
  const view = await mount(async (_client, id) => { reads++; return loaded(id) })
  mocks.setRpc(() => { writes++; return new Promise(resolve => { finish = resolve }) })
  try {
    let pending
    await act(async () => { pending = view.value.saveWorkout('schedule', {}, view.value.workoutVersion) })
    assert.equal(view.value.status, 'saving')
    await assert.rejects(view.value.saveWorkout('plan', {}, view.value.workoutVersion), { code: 'WORKOUT_BUSY' })
    await act(async () => {
      finish({ error: { code: '42501', message: 'Membership required' } })
      await assert.rejects(pending, { code: '42501', uncertain: false })
    })
    assert.equal(writes, 1)
    assert.equal(reads, 1)
    assert.match(view.value.error.message, /Membership required/)
  } finally { await view.close() }
})

test('rejects offline writes and stale draft versions without calling the RPC', async () => {
  const view = await mount(async (_client, id) => loaded(id))
  let writes = 0
  mocks.setRpc(async () => { writes++; return { data: { status: 'saved' } } })
  try {
    await act(async () => { navigator.onLine = false; window.dispatchEvent(new Event('offline')) })
    await assert.rejects(view.value.saveWorkout('reset', {}, view.value.workoutVersion), { code: 'WORKOUT_NOT_READY' })
    await act(async () => { navigator.onLine = true; window.dispatchEvent(new Event('online')) })
    await act(async () => {
      assert.equal((await view.value.saveWorkout('plan', {}, 'old-version')).status, 'conflict')
    })
    assert.equal(view.value.status, 'conflict')
    assert.equal(writes, 0)
  } finally { navigator.onLine = true; await view.close() }
})

test('a saved write with a failed refresh stays blocked until a successful refresh', async () => {
  let reads = 0, writes = 0
  const view = await mount(async (_client, id) => {
    if (++reads === 2) throw new Error('Refresh failed')
    return loaded(id)
  })
  mocks.setRpc(async () => { writes++; return { data: { status: 'saved' } } })
  try {
    let result
    await act(async () => { result = await view.value.saveWorkout('plan', {}, view.value.workoutVersion) })
    assert.equal(result.refreshed, false)
    assert.equal(view.value.status, 'error')
    await assert.rejects(view.value.saveWorkout('plan', {}, 'version-workspace-a'), { code: 'WORKOUT_VERSION_REQUIRED' })
    await act(async () => { assert.equal(await view.value.refresh(), true) })
    assert.equal(view.value.status, 'ready')
    assert.equal(writes, 1)
  } finally { await view.close() }
})

test('a write finishing after a workspace change does not refresh the new workspace', async () => {
  let finish, reads = []
  const loader = async (_client, id) => { reads.push(id); return loaded(id) }
  const view = await mount(loader)
  mocks.setRpc(() => new Promise(resolve => { finish = resolve }))
  try {
    let pending
    await act(async () => { pending = view.value.saveWorkout('plan', {}, view.value.workoutVersion) })
    mocks.setMocks(signedIn, workspace('workspace-b'), loader)
    await view.render()
    await act(async () => {
      finish({ data: { status: 'saved' } })
      await assert.rejects(pending, { code: 'WORKSPACE_CHANGED' })
    })
    assert.deepEqual(reads, ['workspace-a', 'workspace-b'])
    assert.equal(view.value.workoutVersion, 'version-workspace-b')
    assert.equal(view.value.error, null)
  } finally { await view.close() }
})

test('loading and refreshing are visible and simultaneous refresh triggers share one read', async () => {
  let finish, reads = 0
  const loader = (_client, id) => { reads++; return new Promise(resolve => { finish = () => resolve(loaded(id)) }) }
  const view = await mount(loader)
  try {
    assert.equal(view.value.status, 'loading')
    await act(async () => finish())
    assert.equal(view.value.status, 'ready')
    let first, second
    await act(async () => {
      document.visibilityState = 'hidden'
      document.dispatchEvent(new Event('visibilitychange'))
      assert.equal(reads, 1)
      document.visibilityState = 'visible'
      document.dispatchEvent(new Event('visibilitychange'))
      first = view.value.refresh()
      second = view.value.refresh()
      window.dispatchEvent(new Event('online'))
    })
    assert.equal(view.value.status, 'refreshing')
    assert.equal(reads, 2)
    await act(async () => { finish(); assert.deepEqual(await Promise.all([first, second]), [true, true]) })
    assert.equal(view.value.status, 'ready')
  } finally { document.visibilityState = 'visible'; await view.close() }
})

test('page re-entry refreshes once without clearing a conflict', async () => {
  let reads = 0, writes = 0
  const view = await mount(async (_client, id) => { reads++; return loaded(id) })
  mocks.setRpc(async () => { writes++; return { data: { status: 'conflict' } } })
  try {
    await act(async () => { await view.value.saveWorkout('plan', {}, view.value.workoutVersion) })
    view.setPage('second')
    await view.render()
    assert.equal(reads, 2)
    assert.equal(view.value.status, 'conflict')
    await view.render()
    assert.equal(reads, 2)
    assert.equal(writes, 1)
    await act(async () => { await view.value.refresh() })
    assert.equal(view.value.status, 'ready')
    assert.equal(reads, 3)
  } finally { await view.close() }
})

test('visibility and reconnect do not read during a save; final refresh runs once', async () => {
  let reads = 0, finish
  const view = await mount(async (_client, id) => { reads++; return loaded(id) })
  mocks.setRpc(() => new Promise(resolve => { finish = resolve }))
  try {
    let pending
    await act(async () => { pending = view.value.saveWorkout('plan', {}, view.value.workoutVersion) })
    assert.equal(view.value.status, 'saving')
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('online'))
      assert.equal(await view.value.refresh(), false)
    })
    assert.equal(reads, 1)
    await act(async () => { finish({ data: { status: 'saved' } }); await pending })
    assert.equal(reads, 2)
    assert.equal(view.value.status, 'saved')
  } finally { await view.close() }
})

test('uncertain save with a failed recovery stays read-only until a successful refresh', async () => {
  let reads = 0, writes = 0
  const view = await mount(async (_client, id) => {
    if (++reads === 2) throw new Error('Recovery unavailable')
    return loaded(id)
  })
  mocks.setRpc(async () => { writes++; throw new Error('Connection lost') })
  try {
    await act(async () => {
      await assert.rejects(view.value.saveWorkout('plan', {}, view.value.workoutVersion), { uncertain: true })
    })
    assert.equal(view.value.status, 'error')
    await assert.rejects(view.value.saveWorkout('plan', {}, 'version-workspace-a'))
    await act(async () => { assert.equal(await view.value.refresh(), true) })
    assert.equal(view.value.status, 'ready')
    assert.equal(writes, 1)
  } finally { await view.close() }
})

test('a deferred visibility refresh runs after a rejected save without retrying it', async () => {
  let reads = 0, writes = 0, finish
  const view = await mount(async (_client, id) => { reads++; return loaded(id) })
  mocks.setRpc(() => { writes++; return new Promise(resolve => { finish = resolve }) })
  try {
    let pending
    await act(async () => { pending = view.value.saveWorkout('plan', {}, view.value.workoutVersion) })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    assert.equal(reads, 1)
    await act(async () => {
      finish({ error: { code: '42501', message: 'Membership required' } })
      await assert.rejects(pending, { code: '42501' })
    })
    assert.equal(reads, 2)
    assert.equal(writes, 1)
    assert.equal(view.value.status, 'error')
  } finally { await view.close() }
})
