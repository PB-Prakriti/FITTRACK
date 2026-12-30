import { useRef, useState } from 'react'
import { CloudUpload, Download, FileUp, LoaderCircle, ShieldCheck } from 'lucide-react'
import { getRawWorkoutStorage } from '../../data/workoutPlan'
import { backupSummary, latestPersonalRecovery, makePersonalBackup, makeWorkoutBackup, MAX_BACKUP_BYTES, parsePersonalBackup, parseWorkoutBackup, restorePersonalBackup } from '../../lib/workoutBackup'
import { buildWorkoutImportPayload, verifyWorkoutImport } from '../../lib/workoutImport'
import { useFitState } from '../../hooks/useFitState'
import { useAuth } from '../../auth/AuthContext'
import { supabaseClient } from '../../lib/supabase'
import { useWorkspace } from '../../workspace/WorkspaceContext'
import { claimLegacyPersonalData, legacyClaimAvailable, PERSONAL_DATA_CHANGED } from '../../lib/personalDataMigration'

function downloadText(filename, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function workoutImportError(error) {
  const text = `${error?.code || ''} ${error?.message || ''}`.toLowerCase()
  if (text.includes('pgrst202') || text.includes('could not find the function') || text.includes('function public.import_workout_backup')) {
    return 'The Stage 7B database migration is not installed in this Supabase project yet. Review and apply the new migration manually, then try again.'
  }
  if (text.includes('42501') || text.includes('workspace owner')) return 'The database allows only the selected workspace owner to perform the initial workout import.'
  return error?.message || 'The workout import request could not be completed.'
}

export default function DataManagement() {
  const [, , storageError] = useFitState()
  const { user } = useAuth()
  const { activeWorkspace } = useWorkspace()
  const inputRef = useRef(null)
  const selectionRef = useRef(0)
  const importInputRef = useRef(null)
  const [status, setStatus] = useState('')
  const [preview, setPreview] = useState(null)
  const [importDraft, setImportDraft] = useState(null)
  const [importResult, setImportResult] = useState(null)
  const [importBusy, setImportBusy] = useState(false)
  const [confirmWorkspaceName, setConfirmWorkspaceName] = useState('')
  const [legacyConfirmed, setLegacyConfirmed] = useState(false)
  const [claimBusy, setClaimBusy] = useState(false)
  const isWorkspaceOwner = Boolean(activeWorkspace && user?.id === activeWorkspace.owner_id)

  function exportBackup() {
    if (storageError) { setStatus('Download the raw stored value first. FITTRACK will not export replacement defaults for a damaged record.'); return }
    try {
      downloadText(`fittrack-personal-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(makePersonalBackup(user?.id), null, 2))
      setStatus('Your personal data backup was downloaded.')
    } catch (error) { setStatus(error.message || 'The record could not be exported.') }
  }

  async function chooseBackup(event) {
    const selection = ++selectionRef.current
    setStatus('')
    setPreview(null)
    const file = event.target.files?.[0]
    if (!file) return
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error('This backup is too large.')
      const text = await file.text()
      const parsed = parsePersonalBackup(text, user?.id)
      if (selection === selectionRef.current) setPreview({ ...parsed, text })
    } catch (error) { if (selection === selectionRef.current) setStatus(error.message || 'This backup could not be read.') }
    event.target.value = ''
  }

  function restore() {
    if (!preview || !user?.id) return
    try {
      restorePersonalBackup(preview.text, user.id)
      window.dispatchEvent(new Event(PERSONAL_DATA_CHANGED))
      setPreview(null)
      setStatus('Personal data restored. A recovery copy of the previous data was kept. Shared workouts were unchanged.')
    } catch (error) { setStatus(error.message || 'The backup could not be restored.') }
  }

  function downloadRecovery() {
    try {
      const recovery = latestPersonalRecovery(user?.id)
      if (!recovery) { setStatus('No recovery copy is available for this account.'); return }
      const value = recovery.personalBackup || recovery
      downloadText(`fittrack-recovery-${Date.now()}.json`, JSON.stringify(value, null, 2))
      setStatus(recovery.personalBackup ? 'Personal recovery backup downloaded.' : 'Raw recovery copy downloaded for manual recovery.')
    } catch { setStatus('The recovery copy could not be read.') }
  }

  function downloadRaw() {
    let raw
    try { raw = storageError?.raw ?? getRawWorkoutStorage(user?.id) }
    catch { setStatus('Browser storage is unavailable.'); return }
    if (raw === null) { setStatus('No raw stored value is available to download.'); return }
    downloadText(`fittrack-raw-storage-${Date.now()}.txt`, raw, 'text/plain')
    setStatus('The original stored value was downloaded unchanged.')
  }

  async function previewWorkoutImport(backupText, sourceName) {
    setStatus('')
    setImportResult(null)
    setImportDraft(null)
    setConfirmWorkspaceName('')
    if (!activeWorkspace) { setStatus('Select a FITTRACK workspace before preparing an import.'); return }
    if (!supabaseClient) { setStatus('Connect FITTRACK to the FITTRACK-TEST Supabase project before importing.'); return }
    if (!isWorkspaceOwner) { setStatus('Only the workspace owner can perform the initial workout import.'); return }
    setImportBusy(true)
    try {
      const payload = buildWorkoutImportPayload(backupText)
      const { data, error } = await supabaseClient.rpc('import_workout_backup', {
        p_workspace_id: activeWorkspace.id,
        p_payload: payload,
        p_apply: false,
      })
      if (error) throw error
      setImportDraft({ payload, workspaceId: activeWorkspace.id, sourceName })
      setConfirmWorkspaceName('')
      if (data?.status === 'already_imported') {
        const verification = await verifyWorkoutImport(supabaseClient, activeWorkspace.id, payload)
        setImportResult({ ...data, verification })
      } else setImportResult(data)
    } catch (error) {
      setStatus(workoutImportError(error))
    } finally {
      setImportBusy(false)
    }
  }

  function previewCurrentWorkoutData() {
    if (storageError) { setStatus('FITTRACK cannot read this browser’s workout data safely. Choose a separate validated backup file instead.'); return }
    try {
      void previewWorkoutImport(JSON.stringify(makeWorkoutBackup(user?.id)), 'This browser’s current workout data')
    } catch (error) {
      setStatus(error?.message || 'The current workout data could not be validated for import.')
    }
  }

  async function chooseWorkoutImportBackup(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      // Parse once here for immediate file feedback; the payload builder repeats
      // validation before any request is made.
      const text = await file.text()
      parseWorkoutBackup(text, user?.id)
      await previewWorkoutImport(text, file.name)
    } catch (error) {
      setStatus(error?.message || 'This workout backup could not be validated.')
    }
  }

  async function confirmWorkoutImport() {
    if (!isWorkspaceOwner || confirmWorkspaceName.trim() !== activeWorkspace?.name || !importDraft || !activeWorkspace || importDraft.workspaceId !== activeWorkspace.id || !supabaseClient) {
      setStatus('The selected workspace changed. Prepare a fresh import preview.');
      setImportDraft(null)
      setImportResult(null)
      return
    }
    setImportBusy(true)
    setStatus('')
    try {
      const { data, error } = await supabaseClient.rpc('import_workout_backup', {
        p_workspace_id: importDraft.workspaceId,
        p_payload: importDraft.payload,
        p_apply: true,
      })
      if (error) throw error
      if (data?.status === 'imported') {
        try {
          const verification = await verifyWorkoutImport(supabaseClient, importDraft.workspaceId, importDraft.payload)
          setImportResult({ ...data, verification })
        } catch (verificationError) {
          setImportResult({ ...data, verification: { verified: false, error: verificationError?.message || 'The imported rows could not be checked through your workspace session.' } })
        }
      } else setImportResult(data)
      if (data?.status === 'imported') setImportDraft(null)
    } catch (error) {
      setStatus(`${workoutImportError(error)} Your local data was left unchanged. If the connection dropped during confirmation, preview the same backup again to check its fingerprint.`)
    } finally {
      setImportBusy(false)
    }
  }

  function importCounts(rows = {}) {
    return Object.entries(rows).map(([label, value]) => [label.replaceAll('_', ' '), Array.isArray(value) ? value.length : 0])
  }

  const summary = preview ? backupSummary(preview.data) : null
  async function claimLegacy() {
    if (!user?.id || !legacyConfirmed || claimBusy) return
    setClaimBusy(true)
    try {
      await claimLegacyPersonalData(user.id, true)
      window.dispatchEvent(new Event(PERSONAL_DATA_CHANGED))
      setLegacyConfirmed(false)
      setStatus('Your original data was backed up and copied to this account. The original was kept.')
    } catch (error) { setStatus(error.message || 'Could not safely copy the original data.') }
    finally { setClaimBusy(false) }
  }
  return <section className="panel data-management-panel">
    <div className="panel-heading"><div><div className="eyebrow">BACKUP & RESTORE</div><h3>Fitness data management</h3></div><ShieldCheck size={17}/></div>
    <p className="data-management-copy">Personal backups contain this account’s local goals, nutrition, recovery, weight and College data. Shared cloud workouts and profile preferences are excluded. Restoring never changes the shared workspace.</p>
    {storageError && <div className="data-storage-error" role="alert"><strong>Your existing local fitness record could not be read safely.</strong><span>FITTRACK has not replaced it. Download the raw value before restoring a backup.</span><button type="button" className="secondary-button" onClick={downloadRaw}><Download size={14}/> Download raw stored data</button></div>}
    <div className="data-management-actions"><button type="button" className="secondary-button" onClick={exportBackup}><Download size={15}/> Download personal backup</button><button type="button" className="secondary-button" onClick={() => inputRef.current?.click()}><FileUp size={15}/> Choose backup to restore</button><button type="button" className="secondary-button" onClick={downloadRecovery}><Download size={15}/> Download latest recovery copy</button><input ref={inputRef} type="file" accept="application/json,.json" hidden onChange={chooseBackup}/></div>
    {preview && summary && <div className="data-restore-preview" role="status"><strong>Review before replacing personal data</strong><span>{summary.weights} weight entries · {summary.foods} food entries · {summary.goals} goals</span><span>Exported {preview.exportedAt ? new Date(preview.exportedAt).toLocaleString() : 'date unavailable'}. A recovery copy will be saved before restoring. Shared workouts remain unchanged.</span><div><button type="button" className="text-button" onClick={() => setPreview(null)}>Cancel</button><button type="button" className="primary-button" onClick={restore}>Confirm and restore backup</button></div></div>}
    {legacyClaimAvailable(user?.id) && <div className="data-restore-preview">
      <strong>Move older browser data to this account</strong>
      <span>The older data has no account label. Only continue if you know it belongs to you. A recovery copy and the original will be kept.</span>
      <label><input type="checkbox" checked={legacyConfirmed} onChange={e => setLegacyConfirmed(e.target.checked)}/> I confirm the older browser data belongs to me.</label>
      <button type="button" className="secondary-button" disabled={!legacyConfirmed || claimBusy} onClick={() => void claimLegacy()}>Back up and copy to this account</button>
    </div>}
    {isWorkspaceOwner && <div className="workout-import-panel">
      <div className="workout-import-heading"><div><div className="eyebrow">WORKSPACE OWNER TOOL</div><h4>Import workout data to a shared workspace</h4></div><CloudUpload size={18}/></div>
      <p>Only the workspace owner can run the initial import. The import copies workout plans and history; it never changes this browser’s LocalStorage or the second member’s browser data.</p>
      <div className="workout-import-destination">Destination: <strong>{activeWorkspace?.name || 'No workspace selected'}</strong>{activeWorkspace && <span>{isWorkspaceOwner ? ' · Owner' : ' · Member'}</span>}</div>
      <div className="data-management-actions">
        <button type="button" className="secondary-button" disabled={!isWorkspaceOwner || importBusy || Boolean(storageError)} onClick={previewCurrentWorkoutData}>
          {importBusy ? <LoaderCircle className="workspace-spin" size={14}/> : <CloudUpload size={14}/>} Preview this browser’s data
        </button>
        <button type="button" className="secondary-button" disabled={!isWorkspaceOwner || importBusy} onClick={() => importInputRef.current?.click()}>
          <FileUp size={14}/> Choose workout backup
        </button>
        <input ref={importInputRef} type="file" accept="application/json,.json" hidden onChange={chooseWorkoutImportBackup}/>
      </div>
      {importResult && <div className={`workout-import-result ${importResult.status === 'conflicts' ? 'has-conflicts' : ''}`} role="status">
        <strong>{importResult.status === 'preview' ? 'Review the import before confirming' : importResult.status === 'imported' ? 'Workout import completed' : importResult.status === 'already_imported' ? 'This exact backup was already imported' : 'Existing records conflict with this backup'}</strong>
        {importDraft && <span>Source: {importDraft.sourceName} · Workspace: {activeWorkspace?.name}</span>}
        {(importResult.would_import || importResult.imported) && <div className="workout-import-count-group"><b>{importResult.status === 'preview' ? 'Would import' : 'Imported'}</b><div className="workout-import-counts">{importCounts(importResult.would_import || importResult.imported).map(([label, count]) => <span key={label}><b>{count}</b> {label}</span>)}</div></div>}
        {importResult.skipped && <div className="workout-import-count-group"><b>Identical records skipped</b><div className="workout-import-counts">{importCounts(importResult.skipped).map(([label, count]) => <span key={label}><b>{count}</b> {label}</span>)}</div></div>}
        {Array.isArray(importResult.conflicts) && importResult.conflicts.length > 0 && <ul>{importResult.conflicts.slice(0, 12).map((item, index) => <li key={`${item.type}-${item.key}-${index}`}>{item.type}: {item.key} — {item.reason}</li>)}</ul>}
        {importResult.verification && <span className={importResult.verification.verified ? 'workout-import-verified' : 'workout-import-unverified'}>{importResult.verification.verified ? 'Verified: all previewed workout records are visible through this signed-in workspace session.' : `Import was committed, but verification needs attention: ${importResult.verification.error || Object.values(importResult.verification.missing || {}).flat().length + ' record(s) were not visible as expected.'}`}</span>}
        {importResult.status === 'preview' && importResult.can_import && importDraft && <div className="workout-import-confirm"><label>To confirm this destination, type <strong>{activeWorkspace?.name}</strong><input value={confirmWorkspaceName} onChange={event => setConfirmWorkspaceName(event.target.value)} autoComplete="off" /></label><span>Confirming sends all missing workout records in one database transaction. If the transaction fails, none of its records are committed.</span><button type="button" className="primary-button" disabled={importBusy || confirmWorkspaceName.trim() !== activeWorkspace?.name} onClick={confirmWorkoutImport}>{importBusy ? <><LoaderCircle className="workspace-spin" size={14}/> Importing…</> : 'Confirm workout import'}</button></div>}
      </div>}
    </div>}
    {status && <p className="data-management-status" role="status">{status}</p>}
    <p className="data-management-note">Personal fitness data is stored for this account in this browser. Shared workouts remain in your workspace.</p>
  </section>
}
