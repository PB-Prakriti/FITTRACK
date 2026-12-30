# Stage 8.2 — Deferred test checklist

This checklist is preparation only. No SQL or Supabase connection has been
used. The previous six-RPC runbook is superseded by the single-RPC draft.

1. Obtain separate authorization and independently verify the FITTRACK-TEST
   project reference against the approved inventory and the production
   reference. Never use production. Confirm the trusted migration role,
   ownership, effective privileges, RLS and backup before any application.
   Section 0 checks the intended role and displays the existing function
   bodies. Compare them with 001/002 and save the importer source digest.
2. If separately authorized, save section 1 verification results for the
   intended workspace privately before and after the migration, with the same
   timezone and no concurrent writes. Compare all digests and the original
   receipt. A NULL UUID returns no baseline. Do not change the imported workspace.
3. Review 003 and obtain separate approval before applying the complete file
   once. On error, roll back the aborted transaction in the same session.
   If commit status is uncertain, inspect the catalog before any retry. A
   committed migration needs a reviewed forward fix or approved recovery.
4. Run verification sections 2–7 only after approval and application. Expect
   two workspace columns, six triggers, one new authenticated write RPC,
   no direct API workout or ledger writes, and protected workspace columns.
   Inspect owners, fixed search paths, effective privileges and RLS policies.
   Compare the renamed legacy importer digest with section 0. Stop if any
   result differs.
5. Date-sensitive writes require a trusted operator to configure the intended
   workspace timezone separately. The guarded Asia/Kolkata procedure is in
   stage-8a-workout-cloud-sync.md. Do not run it without separate authorization.
6. Runtime mutation tests require a separately authorized disposable fixture
   or isolated local PostgreSQL test environment. No new workspace is authorized
   by this checklist. Do not test mutations on imported records. Until a safe
   fixture is available, record these tests as blocked.

For an authorized fixture, test two members saving the same token, stale
creation after reset, retained snapshots and NULL timestamps, invalid and
overlapping reschedules, future schedule rollover, numeric 3.0, denied access,
membership removal during save, import lock ordering, and session/workspace
cascades. Test the import wrapper with a fresh unused fixture, then confirm a
different import and an import after reset are rejected. The legacy importer
must never be run on the imported workspace as a test. Record sanitized results
and stop on unexpected behavior.

