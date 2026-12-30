import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createServer } from 'vite'

let server, mocks, Workouts, createRoot, document
const originals = new Map()
function globalValue(name, value) {
  originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
}

// Render the actual planner with a minimal DOM and invoke React's attached
// handlers. No Supabase client or browser storage is available in these tests.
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
  set textContent(value) {
    this.childNodes = []
    if (value !== '') this.appendChild(this.ownerDocument.createTextNode(String(value)))
  }
}
function props(node) {
  const key = Object.keys(node).find(k => k.startsWith('__reactProps$'))
  return key ? node[key] : null
}
function walk(node) { return [node, ...node.childNodes.flatMap(walk)] }
function find(root, predicate) {
  const match = walk(root).find(node => props(node) && predicate(props(node), node))
  assert.ok(match, 'Expected rendered control was not found')
  return match
}
function button(root, text) { return find(root, (_p, n) => n.nodeName === 'BUTTON' && n.textContent.includes(text)) }
async function click(node) {
  assert.ok(!props(node).disabled, 'Control is disabled')
  await act(async () => { props(node).onClick?.({ target: node, currentTarget: node }) })
}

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
  globalValue('navigator', { onLine: true, userAgent: 'test' })
  globalValue('IS_REACT_ACT_ENVIRONMENT', true)
  ;({ createRoot } = await import('react-dom/client'))
  const mockId = '\0planner-mocks'
  server = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [{ name: 'planner-mocks', enforce: 'pre',
      resolveId(source, importer) {
        if (source === 'virtual:planner-mocks' || (importer?.endsWith('/src/pages/Workouts.jsx') &&
          ['../components/Layout', '../auth/AuthContext', '../workspace/WorkspaceContext', '../workspace/WorkoutCloudContext'].includes(source))) return mockId
      },
      load(id) {
        if (id !== mockId) return
        return `
          import React from 'react'
          let cloud
          export function setCloud(value) { cloud = value }
          export function useWorkoutCloudContext() { return cloud }
          export function WorkoutCloudProvider({children}) { return children }
          export function useAuth() { return {user: {id: 'user'}} }
          export function useWorkspace() { return {activeWorkspaceId: 'workspace'} }
          export function PageHeading({title, children}) { return React.createElement('header', null, title, children) }
        `
      }
    }] })
  mocks = await server.ssrLoadModule('virtual:planner-mocks')
  Workouts = (await server.ssrLoadModule('/src/pages/Workouts.jsx')).default
})
after(async () => {
  await server?.close()
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else delete globalThis[name]
  }
})

function fixture() {
  const exercise = { id: 'old', name: 'Historical push-up', sets: 2, quantity: 5, unit: 'reps', note: '' }
  const plan = { id: 'plan', title: 'Current plan', scheduled: true, restNote: '', exercises: [{ ...exercise, id: 'new', name: 'New exercise' }] }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const part = type => today.find(p => p.type === type).value
  const date = [part('year'), part('month'), part('day')].join('-')
  const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(date + 'T12:00:00').getDay()]
  const state = { plans: Object.fromEntries(['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map(d => [d, plan])),
    scheduleBaseline: Object.fromEntries(['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map(d => [d, true])),
    scheduleHistory: {}, college: { rescheduledWorkouts: {} },
    records: { [date]: { day: weekday, scheduledSnapshot: true, planSnapshot: { ...plan, title: 'Historical plan', exercises: [exercise] },
      completedExerciseIds: ['old'], completedExerciseSnapshots: [{ ...exercise, completedAt: null }], completed: false } } }
  const calls = []
  const cloud = { workoutState: state, workoutVersion: 'v1', timezone: 'Asia/Kolkata', status: 'ready',
    refresh: async () => true, saveWorkout: async (...args) => { calls.push(args); return { status: 'saved', refreshed: true } } }
  return { cloud, calls, state, date }
}
async function mount(cloud) {
  mocks.setCloud(cloud)
  const container = document.createElement('div')
  const root = createRoot(container)
  const render = async () => { mocks.setCloud(cloud); await act(async () => root.render(React.createElement(Workouts))) }
  await render()
  return { container, render, close: async () => act(async () => root.unmount()) }
}

test('renders saved snapshots and saves checkbox changes with the displayed version', async () => {
  const { cloud, calls, state, date } = fixture()
  const original = structuredClone(state.records)
  const view = await mount(cloud)
  try {
    assert.match(view.container.textContent, /Historical plan/)
    assert.match(view.container.textContent, /Historical push-up/)
    assert.doesNotMatch(view.container.textContent, /New exercise/)
    await click(find(view.container, p => p.role === 'checkbox'))
    assert.deepEqual(calls, [['session', { date, is_completed: false, exercise_ids: [] }, 'v1']])
    assert.deepEqual(state.records, original)
    assert.match(view.container.textContent, /Workout changes saved/)
  } finally { await view.close() }
})

test('customization uses an explicit save and retains its original version through a conflict', async () => {
  const { cloud, calls } = fixture()
  cloud.saveWorkout = async (...args) => { calls.push(args); return { status: 'conflict' } }
  const view = await mount(cloud)
  try {
    await click(button(view.container, 'Customize'))
    assert.equal(calls.length, 0)
    await click(button(view.container, 'Save Changes'))
    assert.equal(calls.length, 1)
    assert.equal(calls[0][0], 'plan')
    assert.equal(calls[0][2], 'v1')
    assert.match(view.container.textContent, /Another member changed/)
  } finally { await view.close() }
})

test('refresh preserves a conflicted draft and requires explicit review of a newer version', async () => {
  const { cloud, calls } = fixture()
  cloud.saveWorkout = async (...args) => { calls.push(args); return { status: 'conflict' } }
  const view = await mount(cloud)
  try {
    await click(button(view.container, 'Customize'))
    const title = find(view.container, (p, n) => n.nodeName === 'INPUT' && p.value === 'Current plan')
    await act(async () => props(title).onChange({ target: { value: 'My draft' } }))
    await click(button(view.container, 'Save Changes'))
    cloud.workoutVersion = 'v2'
    cloud.refresh = async () => { cloud.status = 'ready'; return true }
    await click(button(view.container, 'Refresh workouts'))
    assert.ok(find(view.container, (p, n) => n.nodeName === 'INPUT' && p.value === 'My draft'))
    assert.ok(props(button(view.container, 'Save Changes')).disabled)
    assert.equal(calls.length, 1)
    await click(button(view.container, 'Keep my draft against this version'))
    await click(button(view.container, 'Save Changes'))
    assert.equal(calls[1][2], 'v2')
    assert.equal(calls[1][1].title, 'My draft')
  } finally { await view.close() }
})

test('offline disables workout mutations and retains historical data', async () => {
  const { cloud, calls } = fixture()
  cloud.status = 'offline'
  const view = await mount(cloud)
  try {
    assert.ok(props(button(view.container, 'Customize')).disabled)
    assert.ok(props(find(view.container, p => p.role === 'checkbox')).disabled)
    assert.ok(props(button(view.container, 'Finish workout')).disabled)
    assert.match(view.container.textContent, /Offline/)
    assert.equal(calls.length, 0)
  } finally { await view.close() }
})

test('finish and reset use explicit confirmation and versioned session operations', async () => {
  const { cloud, calls, date } = fixture()
  const view = await mount(cloud)
  try {
    await click(button(view.container, 'Finish workout'))
    await click(find(view.container, (p, n) => n.nodeName === 'BUTTON' && n.textContent === 'Finish workout' && p.className?.includes('primary-button')))
    assert.deepEqual(calls[0], ['session', { date, is_completed: true, exercise_ids: ['old'] }, 'v1'])
    await click(button(view.container, 'Reset checklist'))
    await click(find(view.container, (p, n) => n.nodeName === 'BUTTON' && n.textContent === 'Reset checklist' && p.className?.includes('primary-button')))
    assert.deepEqual(calls[1], ['reset', { date }, 'v1'])
  } finally { await view.close() }
})

test('completed sessions cannot be reset or edited', async () => {
  const { cloud, calls, state, date } = fixture()
  state.records[date].completed = true
  const original = structuredClone(state.records[date])
  const view = await mount(cloud)
  try {
    assert.ok(props(button(view.container, 'Reset checklist')).disabled)
    assert.ok(props(find(view.container, p => p.role === 'checkbox')).disabled)
    assert.match(view.container.textContent, /Completed workouts are read-only/)
    assert.deepEqual(state.records[date], original)
    assert.equal(calls.length, 0)
  } finally { await view.close() }
})

test('past incomplete sessions cannot be reset, edited or finished', async () => {
  const { cloud, calls, state, date } = fixture()
  const previous = new Date(date + 'T12:00:00Z')
  previous.setUTCDate(previous.getUTCDate() - 1)
  const past = previous.toISOString().slice(0, 10)
  state.records[past] = { ...state.records[date], date: past }
  const view = await mount(cloud)
  try {
    const picker = find(view.container, (p, n) => n.nodeName === 'INPUT' && p['aria-label'] === 'Choose a workout date')
    await act(async () => props(picker).onChange({ target: { value: past } }))
    assert.ok(props(button(view.container, 'Reset checklist')).disabled)
    assert.ok(props(button(view.container, 'Finish workout')).disabled)
    assert.ok(props(find(view.container, p => p.role === 'checkbox')).disabled)
    assert.equal(calls.length, 0)
  } finally { await view.close() }
})

test('plan edits stay local until Save Changes and use the captured version', async () => {
  const { cloud, calls, state, date } = fixture()
  const original = structuredClone(state)
  const view = await mount(cloud)
  try {
    await click(button(view.container, 'Customize'))
    const title = find(view.container, (p, n) => n.nodeName === 'INPUT' && p.value === 'Current plan')
    await act(async () => props(title).onChange({ target: { value: 'Updated plan' } }))
    assert.equal(calls.length, 0)
    await click(button(view.container, 'Save Changes'))
    assert.equal(calls[0][0], 'plan')
    assert.equal(calls[0][1].title, 'Updated plan')
    assert.equal(calls[0][1].day_of_week, ((new Date(date + 'T12:00:00').getDay() + 6) % 7) + 1)
    assert.equal(calls[0][2], 'v1')
    assert.deepEqual(state, original)
  } finally { await view.close() }
})

test('schedule and move operations use the workspace version', async () => {
  const { cloud, calls, state, date } = fixture()
  delete state.records[date]
  const view = await mount(cloud)
  try {
    await click(button(view.container, 'Scheduled'))
    assert.deepEqual(calls[0], ['schedule', { date, day_of_week: ((new Date(date + 'T12:00:00').getDay() + 6) % 7) + 1, scheduled: false }, 'v1'])
    await click(button(view.container, 'Move workout'))
    const input = find(view.container, (p, n) => n.nodeName === 'INPUT' && p.type === 'date' && p.onChange && !p['aria-label'])
    await act(async () => props(input).onChange({ target: { value: '2099-01-01' } }))
    await click(button(view.container, 'Save move'))
    assert.deepEqual(calls[1], ['reschedule', { date, target_date: '2099-01-01' }, 'v1'])
  } finally { await view.close() }
})

test('controls remain disabled while a save is in flight', async () => {
  const { cloud, calls } = fixture()
  let resolve
  cloud.saveWorkout = (...args) => { calls.push(args); return new Promise(done => { resolve = done }) }
  const view = await mount(cloud)
  try {
    await click(find(view.container, p => p.role === 'checkbox'))
    assert.ok(props(find(view.container, p => p.role === 'checkbox')).disabled)
    assert.ok(props(button(view.container, 'Customize')).disabled)
    assert.match(view.container.textContent, /Saving workout/)
    await act(async () => resolve({ status: 'saved', refreshed: true }))
    assert.equal(calls.length, 1)
  } finally { await view.close() }
})
