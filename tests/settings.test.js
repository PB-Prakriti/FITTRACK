import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'
import { displayWeight, storedWeight, readPersonalPreferences, savePersonalPreferences } from '../src/lib/personalPreferences.js'

let server, mocks, Settings, DataManagement, createRoot, document
const originals = new Map()
function globalValue(name, value) {
  originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
}
class Element extends EventTarget {
  constructor(name, doc, type = 1, value = '') {
    super()
    Object.assign(this, { nodeName: name.toUpperCase(), tagName: name.toUpperCase(), localName: name,
      nodeType: type, nodeValue: value, ownerDocument: doc, childNodes: [], parentNode: null,
      namespaceURI: 'http://www.w3.org/1999/xhtml', attributes: {}, style: { setProperty() {} } })
  }
  appendChild(node) { return this.insertBefore(node, null) }
  insertBefore(node, before) {
    if (node.parentNode) node.parentNode.removeChild(node)
    const index = before ? this.childNodes.indexOf(before) : -1
    this.childNodes.splice(index < 0 ? this.childNodes.length : index, 0, node)
    node.parentNode = this
    return node
  }
  removeChild(node) { this.childNodes.splice(this.childNodes.indexOf(node), 1); node.parentNode = null; return node }
  setAttribute(key, value) { this.attributes[key] = String(value) }
  removeAttribute(key) { delete this.attributes[key] }
  setAttributeNS(_ns, key, value) { this.setAttribute(key, value) }
  getAttribute(key) { return this.attributes[key] ?? null }
  get firstChild() { return this.childNodes[0] || null }
  get options() { return this.childNodes.filter(node => node.nodeName === 'OPTION') }
  get nextSibling() { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] || null }
  get textContent() { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map(n => n.textContent).join('') }
  set textContent(value) { this.childNodes = []; if (value !== '') this.appendChild(this.ownerDocument.createTextNode(String(value))) }
}
function props(node) {
  const key = Object.keys(node).find(k => k.startsWith('__reactProps$'))
  return key ? node[key] : null
}
function walk(node) { return [node, ...node.childNodes.flatMap(walk)] }
function find(node, predicate) {
  const match = walk(node).find(n => props(n) && predicate(props(n), n))
  assert.ok(match, 'Expected control not found')
  return match
}
async function change(node, value) { await act(async () => props(node).onChange({ target: { value, checked: value } })) }
async function submit(node) { await act(async () => props(node).onSubmit({ preventDefault() {} })) }

before(async () => {
  const window = new EventTarget()
  document = new EventTarget()
  Object.assign(document, { nodeType: 9, visibilityState: 'visible', defaultView: window, activeElement: null,
    createElement: name => new Element(name, document),
    createElementNS: (ns, name) => Object.assign(new Element(name, document), { namespaceURI: ns }),
    createTextNode: value => new Element('#text', document, 3, value) })
  document.documentElement = document.createElement('html')
  document.body = document.createElement('body')
  window.document = document
  window.HTMLIFrameElement = class HTMLIFrameElement {}
  globalValue('window', window)
  globalValue('document', document)
  globalValue('IS_REACT_ACT_ENVIRONMENT', true)
  const storage = new Map()
  globalValue('localStorage', { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), clear: () => storage.clear() })
  ;({ createRoot } = await import('react-dom/client'))
  const mockId = '\0settings-mocks'
  const workspaceId = '\0settings-workspace'
  server = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [{ name: 'settings-mocks', enforce: 'pre',
      resolveId(source, importer) {
        if (source === 'virtual:settings-mocks') return mockId
        if (importer?.endsWith('/src/pages/Settings.jsx') && source === './Workspace') return workspaceId
        if (importer?.includes('/src/') && ['../auth/AuthContext', '../../auth/AuthContext', '../workspace/WorkspaceContext', '../../workspace/WorkspaceContext', '../hooks/useFitState', '../../hooks/useFitState', '../workspace/WorkoutCloudContext', '../../workspace/WorkoutCloudContext', '../../hooks/useWorkoutToday', '../lib/supabase', '../../lib/supabase', '../components/Layout'].includes(source)) return mockId
      },
      load(id) {
        if (id === workspaceId) return "import React from 'react'; export function WorkspaceOverview(){ return React.createElement('div', null, 'Workspace members') }"
        if (id !== mockId) return
        return `
          import React from 'react'
          let auth = { user: { id: 'owner', email: 'owner@example.test' }, signOut: async () => {} }
          let workspace = { activeWorkspaceId: 'a', activeWorkspace: { id: 'a', name: 'A', owner_id: 'owner' } }
          let local = { college: { reminders: {} } }, cloud
          export function configure(values) { if (values.auth) auth = values.auth; if (values.workspace) workspace = values.workspace; if (values.local) local = values.local; if (values.cloud) cloud = values.cloud }
          export function useAuth() { return auth }
          export function useWorkspace() { return workspace }
          export function useFitState() { const [state, setState] = React.useState(local); return [state, updater => setState(old => { const next = typeof updater === 'function' ? updater(old) : updater; local = next; return next })] }
          export function getLocal() { return local }
          export function useWorkoutCloudContext() { return cloud }
          export function useWorkoutToday() { return '2026-12-30' }
          export function PageHeading({title}) { return React.createElement('header', null, title) }
          export const supabaseClient = { auth: { updateUser: async () => ({ error: null }) } }
        `
      }
    }] })
  mocks = await server.ssrLoadModule('virtual:settings-mocks')
  Settings = (await server.ssrLoadModule('/src/pages/Settings.jsx')).default
  DataManagement = (await server.ssrLoadModule('/src/components/settings/DataManagement.jsx')).default
})
after(async () => {
  await server?.close()
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else delete globalThis[name]
  }
})
function element(path) { return React.createElement(MemoryRouter, { initialEntries: [path] }, React.createElement(Settings)) }
function html(path) { return renderToStaticMarkup(element(path)) }
async function mount(path) {
  const container = document.createElement('div'), root = createRoot(container)
  await act(async () => root.render(element(path)))
  return { container, close: async () => act(async () => root.unmount()) }
}

test('settings home links to five sections and a separate advanced area', () => {
  const markup = html('/settings')
  for (const id of ['profile', 'workouts', 'notifications', 'account', 'workspace', 'advanced']) assert.match(markup, new RegExp('section=' + id))
  assert.doesNotMatch(markup, /Confirm workout import|Download JSON backup/)
})

test('profile preferences are per account and weight conversion preserves canonical units', () => {
  savePersonalPreferences('owner', { displayName: '  Alex  ', weightUnit: 'lb' })
  assert.deepEqual(readPersonalPreferences('owner'), { displayName: 'Alex', weightUnit: 'lb' })
  assert.deepEqual(readPersonalPreferences('member'), { displayName: '', weightUnit: 'kg' })
  assert.equal(storedWeight(220.5, 'lb'), 100.017)
  assert.ok(Math.abs(displayWeight(100, 'lb') - 220.46226218) < 0.00001)
  localStorage.clear()
})

test('profile form saves preferences without touching fitness storage', async () => {
  const view = await mount('/settings?section=profile')
  try {
    await change(find(view.container, (_p, n) => n.nodeName === 'INPUT'), 'Taylor')
    await change(find(view.container, (_p, n) => n.nodeName === 'SELECT'), 'lb')
    await submit(find(view.container, (_p, n) => n.nodeName === 'FORM'))
    assert.deepEqual(readPersonalPreferences('owner'), { displayName: 'Taylor', weightUnit: 'lb' })
    assert.match(view.container.textContent, /Profile preferences saved/)
  } finally { await view.close(); localStorage.clear() }
})

test('reminders update only their local settings and preserve other data', async () => {
  const initial = { college: { reminders: { water: false }, timetable: { classStart: '09:00' } }, weights: [72], goals: ['goal'] }
  mocks.configure({ local: structuredClone(initial) })
  const view = await mount('/settings?section=notifications')
  try {
    await change(find(view.container, (_p, n) => n.nodeName === 'INPUT' && n.parentNode.textContent.includes('Water')), true)
    assert.deepEqual(mocks.getLocal(), { ...initial, college: { ...initial.college, reminders: { water: true } } })
  } finally { await view.close() }
})

test('advanced import is visible only to the workspace owner', () => {
  const owner = { activeWorkspaceId: 'a', activeWorkspace: { id: 'a', name: 'A', owner_id: 'owner' } }
  mocks.configure({ workspace: owner })
  assert.match(renderToStaticMarkup(React.createElement(DataManagement)), /Import workout data/)
  mocks.configure({ workspace: { ...owner, activeWorkspace: { ...owner.activeWorkspace, owner_id: 'other' } } })
  const member = renderToStaticMarkup(React.createElement(DataManagement))
  assert.match(member, /Download personal backup/)
  assert.match(member, /Shared cloud workouts and profile preferences are excluded/)
  assert.doesNotMatch(member, /Import workout data|Choose workout backup/)
  mocks.configure({ workspace: owner })
})

test('schedule saves through the versioned RPC and keeps drafts on conflict', async () => {
  const calls = []
  const cloud = { status: 'ready', workoutVersion: 'v1', timezone: 'Asia/Kolkata',
    workoutState: { plans: { Wednesday: { scheduled: true } }, scheduleBaseline: { Wednesday: true }, scheduleHistory: {} },
    saveWorkout: async (...args) => { calls.push(args); return { status: 'conflict' } }, refresh: async () => true }
  mocks.configure({ cloud })
  const view = await mount('/settings?section=workouts')
  try {
    const edit = find(view.container, (_p, n) => n.nodeName === 'BUTTON' && n.textContent === 'Edit')
    await act(async () => props(edit).onClick())
    await submit(find(view.container, (_p, n) => n.nodeName === 'FORM'))
    assert.deepEqual(calls, [['schedule', { date: '2026-12-30', day_of_week: 3, scheduled: true }, 'v1']])
    assert.match(view.container.textContent, /Refresh and review/)
    assert.match(view.container.textContent, /Edit Wednesday/)
  } finally { await view.close() }
})

test('offline schedule cannot be edited and account panel has working sign-in controls', () => {
  mocks.configure({ cloud: { status: 'offline', workoutVersion: 'v1', timezone: 'Asia/Kolkata',
    workoutState: { plans: { Wednesday: { scheduled: true } }, scheduleBaseline: { Wednesday: true } } } })
  assert.match(html('/settings?section=workouts'), /disabled=""/)
  assert.match(html('/settings?section=workouts'), /Offline/)
  const account = html('/settings?section=account')
  assert.match(account, /owner@example.test/)
  assert.match(account, /Update password/)
  assert.match(account, /Sign out/)
})

test('account panel validates password confirmation before updating', async () => {
  const view = await mount('/settings?section=account')
  try {
    const inputs = walk(view.container).filter(n => n.nodeName === 'INPUT')
    await change(inputs[0], 'strong-password')
    await change(inputs[1], 'different-password')
    await submit(find(view.container, (_p, n) => n.nodeName === 'FORM'))
    assert.match(view.container.textContent, /Passwords do not match/)
    await change(inputs[1], 'strong-password')
    await submit(find(view.container, (_p, n) => n.nodeName === 'FORM'))
    assert.match(view.container.textContent, /Password updated/)
  } finally { await view.close() }
})

test('daily reminders respect completed logs, workspace workouts and college days', async () => {
  const { pendingReminders } = await server.ssrLoadModule('/src/lib/settingsReminders.js')
  const state = { college: { enabled: true, collegeDays: { Wednesday: true },
    reminders: { meals: true, water: true, sleep: true, workout: true, collegeEssentials: true }, mealPrepByDate: {} },
    nutrition: { foodLogsByDate: {}, targets: { waterLitres: 2, sleepMin: 7 } },
    wellness: { waterByDate: {}, sleepByDate: {} } }
  const cloud = { plans: { Wednesday: { scheduled: true } }, scheduleBaseline: { Wednesday: true },
    scheduleHistory: {}, records: {}, college: { rescheduledWorkouts: {} }, trackingStartDate: '2026-12-01' }
  assert.deepEqual(pendingReminders(state, '2026-12-30', cloud, '2026-12-30').map(x => x.id),
    ['meals', 'water', 'sleep', 'workout', 'collegeEssentials'])
  state.nutrition.foodLogsByDate['2026-12-30'] = [{}]
  state.wellness.waterByDate['2026-12-30'] = [{ ml: 2000 }]
  state.wellness.sleepByDate['2026-12-30'] = { hours: 8 }
  state.college.mealPrepByDate['2026-12-30'] = { essentials: true }
  cloud.records['2026-12-30'] = { completed: true }
  assert.deepEqual(pendingReminders(state, '2026-12-30', cloud, '2026-12-30'), [])
})
