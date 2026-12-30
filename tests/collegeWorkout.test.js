import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createServer } from 'vite'

let server, mocks, Component, College, createRoot, document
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
  const mockId = '\0college-mocks'
  server = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [{ name: 'college-mocks', enforce: 'pre',
      resolveId(source, importer) {
        if (source === 'virtual:college-mocks' || (importer?.endsWith('/src/pages/College.jsx') &&
          ['../components/Layout', '../hooks/useFitState', '../hooks/useWorkoutToday', '../workspace/WorkoutCloudContext'].includes(source))) return mockId
      },
      load(id) {
        if (id !== mockId) return
        return `
          import React from 'react'
          let cloud, local, setter
          export function setMocks(c, l, s) { cloud = c; local = l; setter = s }
          export function useWorkoutCloudContext() { return cloud }
          export function useWorkoutToday() { return '2026-12-28' }
          export function useFitState() { return [local, setter] }
          export function PageHeading({title, children}) { return React.createElement('header', null, title, children) }
        `
      }
    }] })
  mocks = await server.ssrLoadModule('virtual:college-mocks')
  Component = (await server.ssrLoadModule('/src/components/workouts/CollegeWorkoutReschedule.jsx')).default
  College = (await server.ssrLoadModule('/src/pages/College.jsx')).default
})
after(async () => {
  await server?.close()
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else delete globalThis[name]
  }
})

const date = '2026-12-28', target = '2027-01-03', next = '2027-01-10'
function fixture() {
  const days = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']
  const state = { plans: Object.fromEntries(days.map(day => [day, { title: day + ' plan', scheduled: day !== 'Sunday', exercises: [] }])),
    scheduleBaseline: Object.fromEntries(days.map(day => [day, day !== 'Sunday'])), scheduleHistory: {}, records: {},
    college: { rescheduledWorkouts: {} } }
  const calls = []
  const cloud = { workoutState: state, workoutVersion: 'v1', timezone: 'Asia/Kolkata', status: 'ready',
    refresh: async () => true, saveWorkout: async (...args) => { calls.push(args); return { status: 'saved', refreshed: true } } }
  return { cloud, state, calls }
}
async function mount(element) {
  const container = document.createElement('div')
  const root = createRoot(container)
  const render = async () => act(async () => root.render(element()))
  await render()
  return { container, render, close: async () => act(async () => root.unmount()) }
}
async function changeDate(root, value) {
  const input = find(root, (p, n) => n.nodeName === 'INPUT' && p.type === 'date')
  assert.ok(!props(input).disabled)
  await act(async () => props(input).onChange({ target: { value } }))
}
function moveProps(state) {
  return { date, today: date, cloud: state, minutes: 45 }
}
function installMove(state) {
  state.college.rescheduledWorkouts[date] = { sourceDate: date, targetDate: target, planDay: 'Monday', sessionMinutes: 30 }
}

test('creates, changes and cancels using the original date and version', async () => {
  const { cloud, state, calls } = fixture()
  const view = await mount(() => React.createElement(Component, moveProps(cloud)))
  try {
    await changeDate(view.container, target)
    await click(button(view.container, 'Reschedule'))
    assert.deepEqual(calls[0], ['reschedule', { date, target_date: target, session_minutes: 45 }, 'v1'])
    installMove(state)
    cloud.workoutVersion = 'v2'
    await view.render()
    await changeDate(view.container, next)
    await click(button(view.container, 'Change move'))
    assert.deepEqual(calls[1], ['reschedule', { date, target_date: next, session_minutes: 30 }, 'v2'])
    await view.render()
    await click(button(view.container, 'Undo move'))
    assert.deepEqual(calls[2], ['reschedule', { date, target_date: null }, 'v2'])
  } finally { await view.close() }
})

test('editing a move from the target keeps the source date and original plan day', async () => {
  const { cloud, state, calls } = fixture()
  installMove(state)
  const view = await mount(() => React.createElement(Component, { ...moveProps(cloud), date: target }))
  try {
    await changeDate(view.container, next)
    await click(button(view.container, 'Change move'))
    assert.equal(calls[0][1].date, date)
  } finally { await view.close() }
})

test('conflicts keep the draft and never retry with a newer version', async () => {
  const { cloud, calls } = fixture()
  cloud.saveWorkout = async (...args) => { calls.push(args); return { status: 'conflict' } }
  const view = await mount(() => React.createElement(Component, moveProps(cloud)))
  try {
    await changeDate(view.container, target)
    cloud.workoutVersion = 'v2'
    await view.render()
    await click(button(view.container, 'Reschedule'))
    assert.equal(calls.length, 1)
    assert.equal(calls[0][2], 'v1')
    assert.match(view.container.textContent, /conflicted/)
    assert.equal(props(find(view.container, (p, n) => n.nodeName === 'INPUT' && p.type === 'date')).value, target)
  } finally { await view.close() }
})

test('offline and recorded sessions disable rescheduling', async () => {
  const { cloud, state, calls } = fixture()
  cloud.status = 'offline'
  const view = await mount(() => React.createElement(Component, moveProps(cloud)))
  try {
    assert.ok(props(button(view.container, 'Reschedule')).disabled)
    assert.match(view.container.textContent, /Offline/)
    cloud.status = 'ready'
    state.records[date] = { completed: false, scheduledSnapshot: true }
    await view.render()
    assert.ok(props(button(view.container, 'Reschedule')).disabled)
    assert.match(view.container.textContent, /recorded sessions/)
    assert.equal(calls.length, 0)
  } finally { await view.close() }
})

test('College local activities remain separate from cloud reschedule writes', async () => {
  const { cloud, calls } = fixture()
  const defaults = (await server.ssrLoadModule('/src/data/wellnessDefaults.js')).DEFAULT_COLLEGE
  const local = { college: { ...structuredClone(defaults), enabled: true }, plans: { Monday: { title: 'Local plan' } },
    records: {}, nutrition: { foodLogsByDate: {}, targets: { waterLitres: 2, sleepMin: 8 } },
    wellness: { waterByDate: {}, sleepByDate: {}, recoveryByDate: {} } }
  const updates = []
  const snapshot = structuredClone(local)
  mocks.setMocks(cloud, local, update => updates.push(update))
  const { MemoryRouter } = await import('react-router-dom')
  const view = await mount(() => React.createElement(MemoryRouter, null, React.createElement(College)))
  try {
    const dateInputs = walk(view.container).filter(n => props(n)?.type === 'date')
    // College's selected date is initially browser-local; select the fixture date.
    await act(async () => props(dateInputs[0]).onChange({ target: { value: date } }))
    const moveInput = walk(view.container).filter(n => props(n)?.type === 'date')[1]
    await act(async () => props(moveInput).onChange({ target: { value: target } }))
    await click(button(view.container, 'Reschedule'))
    assert.equal(calls.length, 1)
    assert.equal(updates.length, 0)
    assert.deepEqual(local, snapshot)
    await click(button(view.container, 'Add activity'))
    assert.equal(updates.length, 1)
    const changed = updates[0](local)
    assert.notDeepEqual(changed.college.dailySchedulesByDate, local.college.dailySchedulesByDate)
    assert.deepEqual(changed.nutrition, snapshot.nutrition)
    assert.deepEqual(changed.college.rescheduledWorkouts, snapshot.college.rescheduledWorkouts)
  } finally { await view.close() }
})

test('College keeps a valid date and resets meal drafts when the date changes', async () => {
  const { cloud } = fixture()
  const defaults = (await server.ssrLoadModule('/src/data/wellnessDefaults.js')).DEFAULT_COLLEGE
  const local = { college: { ...structuredClone(defaults), enabled: true },
    nutrition: { foodLogsByDate: {}, targets: { waterLitres: 2, sleepMin: 8 } },
    wellness: { waterByDate: {}, sleepByDate: {}, recoveryByDate: {} } }
  const updates = []
  mocks.setMocks(cloud, local, update => updates.push(update))
  const { MemoryRouter } = await import('react-router-dom')
  const view = await mount(() => React.createElement(MemoryRouter, null, React.createElement(College)))
  try {
    const dateInput = () => find(view.container, (p, n) => n.nodeName === 'INPUT' && p.type === 'date')
    const initialDate = props(dateInput()).value
    await act(async () => props(dateInput()).onChange({ target: { value: '' } }))
    assert.equal(props(dateInput()).value, initialDate)
    const input = placeholder => find(view.container, p => p.placeholder === placeholder)
    await act(async () => props(input('kcal')).onChange({ target: { value: '100' } }))
    await act(async () => props(input('protein g')).onChange({ target: { value: '5' } }))
    await click(button(view.container, 'Log meal'))
    assert.equal(updates.length, 1)
    assert.ok(button(view.container, 'Logged'))
    const otherDate = initialDate === date ? target : date
    await act(async () => props(dateInput()).onChange({ target: { value: otherDate } }))
    assert.equal(props(dateInput()).value, otherDate)
    assert.equal(walk(view.container).filter(n => props(n) && n.nodeName === 'BUTTON' && n.textContent === 'Logged').length, 0)
    await click(button(view.container, 'Log meal'))
    assert.match(view.container.textContent, /Enter a food name and valid/)
    assert.equal(updates.length, 1)
  } finally { await view.close() }
})

test('rejects past, occupied, overlapping and scheduled targets before writing', async () => {
  const { collegeMoveError } = await server.ssrLoadModule('/src/lib/collegeWorkout.js')
  const { state } = fixture()
  assert.match(collegeMoveError(state, date, target, '2026-12-29'), /Past/)
  assert.match(collegeMoveError(state, date, '2026-12-29', date), /rest or unscheduled/)
  assert.match(collegeMoveError(state, date, '2026-02-30', date), /after/)
  state.records[target] = { completed: false }
  assert.match(collegeMoveError(state, date, target, date), /recorded/)
  delete state.records[target]
  state.college.rescheduledWorkouts['2026-12-29'] = { sourceDate: '2026-12-29', targetDate: target, planDay: 'Tuesday' }
  assert.match(collegeMoveError(state, date, target, date), /overlaps/)
})

test('loading, refreshing, saving and an in-flight request prevent duplicate writes', async () => {
  const { cloud, calls } = fixture()
  let resolve
  cloud.saveWorkout = (...args) => { calls.push(args); return new Promise(done => { resolve = done }) }
  const view = await mount(() => React.createElement(Component, moveProps(cloud)))
  try {
    for (const status of ['loading', 'refreshing', 'saving']) {
      cloud.status = status
      await view.render()
      assert.ok(props(button(view.container, 'Reschedule')).disabled)
    }
    cloud.status = 'ready'
    await view.render()
    await changeDate(view.container, target)
    await click(button(view.container, 'Reschedule'))
    assert.ok(props(button(view.container, 'Reschedule')).disabled)
    await act(async () => resolve({ status: 'saved', refreshed: true }))
    assert.equal(calls.length, 1)
  } finally { await view.close() }
})
