// An edit belongs to one meal and one existing entry. Never replace an entry
// using a draft from a different meal.
export function updateFoodLog(entries, meal, draft, editingId, makeId) {
  const name = String(draft.name || '').trim()
  const calories = Number(draft.calories)
  const protein = Number(draft.protein)
  if (!name || draft.calories === '' || draft.protein === '' ||
      !Number.isFinite(calories) || !Number.isFinite(protein) || calories < 0 || protein < 0) {
    return { error: 'Enter a food name and valid, non-negative calories and protein.' }
  }
  const fields = { name, serving: draft.serving || '', calories: draft.calories, protein: draft.protein }
  if (editingId) {
    if (!entries.some(row => row.id === editingId && row.meal === meal)) {
      return { error: 'This food entry is no longer available. Cancel the edit and try again.' }
    }
    return { entries: entries.map(row => row.id === editingId && row.meal === meal ? { ...row, ...fields } : row) }
  }
  return { entries: [...entries, { id: makeId(), meal, ...fields }] }
}
