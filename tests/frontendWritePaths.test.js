import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? sources(path) : /\.(js|jsx)$/.test(entry.name) ? [path] : []
  })
}
const files = sources('src').map(path => [relative('.', path).replaceAll('\\', '/'), readFileSync(path, 'utf8')])

test('direct table mutations are limited to explicit workspace creation', () => {
  const mutations = files.flatMap(([path, source]) =>
    [...source.matchAll(/\.(insert|upsert|update|delete)\s*\(/g)].map(match => [path, match[1]]))
  assert.deepEqual(mutations, [['src/workspace/WorkspaceContext.jsx', 'insert']])
  const workspace = files.find(([path]) => path === 'src/workspace/WorkspaceContext.jsx')[1]
  assert.match(workspace, /\.from\('workspaces'\)\s*\.insert\(/)
})

test('RPCs remain limited to secure workout writes and explicit account-management actions', () => {
  const calls = files.flatMap(([path, source]) =>
    [...source.matchAll(/\.rpc\(\s*['"]([^'"]+)['"]/g)].map(match => [path, match[1]]))
  const names = calls.map(([, name]) => name).sort()
  assert.deepEqual(names, ['accept_workspace_invitation', 'create_workspace_invitation', 'fittrack_workout_write',
    'import_workout_backup', 'import_workout_backup', 'revoke_workspace_invitation'].sort())
  assert.equal(calls.find(([, name]) => name === 'fittrack_workout_write')[0], 'src/lib/workoutCloud.js')
  assert.ok(calls.filter(([, name]) => name === 'import_workout_backup').every(([path]) =>
    path === 'src/components/settings/DataManagement.jsx'))
  const management = files.find(([path]) => path === 'src/components/settings/DataManagement.jsx')[1]
  assert.match(management, /onClick=\{confirmWorkoutImport\}/)
  assert.match(management, /p_apply: false/)
  assert.match(management, /p_apply: true/)
})

test('browser source contains no embedded Supabase secret or JWT credentials', () => {
  for (const [path, source] of files) {
    assert.doesNotMatch(source, /sb_secret_[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}/, path)
  }
})
