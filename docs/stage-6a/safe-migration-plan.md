# FITTRACK safe LocalStorage migration plan

Stage 6A creates schema only. No browser data is uploaded by the migration SQL, and the React application continues to read and write the existing `fittrack.workouts.v1` key.

## Preparation

1. Decide which authenticated account will own the workspace and which local snapshot is the canonical starting dataset. The app currently has one shared record per date; if both accounts have different local histories, make a human-reviewed conflict list first.
2. Export a read-only backup of the exact `fittrack.workouts.v1` value from the chosen browser. Keep the original in place. Record the `version`, export timestamp, source account, and a SHA-256 fingerprint of the exact payload.
3. Create the workspace as the owner. If the second account is already registered, issue an owner-only invitation for that exact email. Deliver the one-time token through a trusted email sender, and have the authenticated account with the matching confirmed email accept it. Verify both UIDs and membership before data import. Do not use email as a row security identity.
4. Run an import rehearsal against a separate Supabase development project in the Mumbai region, using the same migration and RLS policies.

## Idempotent import design

The importer should be a separately reviewed, one-shot script or owner-authenticated server operation; it is not part of the client app. It must:

1. Read the exported JSON without calling `writeWorkoutState()` or `localStorage.removeItem()`.
2. Validate and normalize the entire state first. Report malformed dates, unknown fields, duplicate ids, missing plan references, and conflicting same-date snapshots without writing.
3. Use `local_data_imports` with `source_storage_key = 'fittrack.workouts.v1'`, source version, and the exact-payload fingerprint as a run ledger. A completed matching ledger row means the same snapshot is already imported and should be a no-op.
4. In one database transaction, create/upsert rows using their unique idempotency keys: workspace+weekday for plans; workspace+date for sessions; workspace+session+exercise key for completions; source date for reschedules; local goal/note/food/water/weight ids for their client keys; date keys for singleton sleep rows and schedule events; workspace id for settings rows; date+activity key/scope for activities and check-ins.
5. Resolve parent rows before children, and retain source ids in `client_*_key` fields. Use `ON CONFLICT` updates only for fields owned by that same source snapshot. Never blindly replace a newer row created after import.
6. Compare row counts and representative records against the backup (including partial workouts, explicit finish state, notes, local dates, water times, and schedule overrides). Write the ledger row only after verification passes.
7. Leave the LocalStorage key intact after import. Keep a rollback export and a documented workspace cleanup/restore procedure; do not delete cloud rows automatically on an import error.

Because data from two browsers may conflict on one `workspace_id + session_date`, the importer must stop and request reconciliation instead of silently overwriting. A second account's snapshot is not automatically a second copy of every shared record.

## Rollback

Before any future import, keep both the original JSON export and a database backup/snapshot. If validation fails, roll back the import transaction and remove only the associated unfinished import ledger row. If already committed, restore from the database snapshot or run a reviewed reversal scoped by the import's source fingerprint; never clear all workspace data or modify `fittrack.workouts.v1` as a shortcut.
