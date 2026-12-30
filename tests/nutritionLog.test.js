import test from 'node:test'
import assert from 'node:assert/strict'
import { updateFoodLog } from '../src/lib/nutritionLog.js'

const entries = [
  { id: 'a', meal: 'Breakfast', name: 'Eggs', calories: '100', protein: '8' },
  { id: 'b', meal: 'Lunch', name: 'Dal', calories: '200', protein: '12' },
]
const draft = { name: 'Curd', serving: '1 bowl', calories: '90', protein: '4.5' }

test('editing changes only the selected entry in its meal', () => {
  const result = updateFoodLog(entries, 'Lunch', draft, 'b', () => 'new')
  assert.equal(result.entries[0], entries[0])
  assert.equal(result.entries[1].name, 'Curd')
  assert.equal(result.entries[1].meal, 'Lunch')
  assert.equal(entries[1].name, 'Dal')
})

test('a mismatched or missing edit cannot replace another entry', () => {
  assert.ok(updateFoodLog(entries, 'Breakfast', draft, 'b', () => 'new').error)
  assert.ok(updateFoodLog(entries, 'Lunch', draft, 'missing', () => 'new').error)
})

test('adding a different meal leaves existing entries intact', () => {
  const result = updateFoodLog(entries, 'Dinner', draft, null, () => 'new')
  assert.deepEqual(result.entries.slice(0, 2), entries)
  assert.equal(result.entries[2].meal, 'Dinner')
})

test('invalid values are rejected and zero is allowed', () => {
  for (const patch of [{ name: ' ' }, { calories: '' }, { protein: '-1' }, { calories: 'Infinity' }]) {
    assert.ok(updateFoodLog(entries, 'Dinner', { ...draft, ...patch }, null, () => 'new').error)
  }
  assert.equal(updateFoodLog(entries, 'Dinner', { ...draft, calories: '0', protein: '0' }, null, () => 'new').entries.length, 3)
})
