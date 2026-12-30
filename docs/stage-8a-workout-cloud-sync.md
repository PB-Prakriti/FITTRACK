# Stage 8.2 — Simplified workout synchronization draft

## Status and scope

The unapplied 003 draft has been replaced locally. Nothing has been applied or
connected to Supabase. Migrations 001 and 002 remain unchanged. The existing
Stage 8.1 adapter remains read-only and is not yet wired into pages.

The existing workout tables remain authoritative. There are no new tables,
per-row revisions, sequences, realtime subscriptions or automatic imports.
The migration adds a UUID workout_version and a nullable
workout_schedule_timezone to workspaces. A trusted operator must eventually
configure a valid IANA timezone for each workspace before date-sensitive writes.
No existing workout rows are updated by the migration.

## Version and transaction contract

The version is an opaque equality token, not a counter. Each insert, update or
delete on plans, sessions, completions, schedule events or reschedules replaces
it with a random UUID. Changes to the timezone or tracking start also replace
it. Multiple changes in one transaction can produce multiple tokens. Rollback
rolls back the stored token too. Deleted sessions cannot be recreated by a stale
request carrying the previous workspace token. Workspace-wide conflicts can
also occur when members edit unrelated workouts.

The single write entry point is
fittrack_workout_write(p_workspace_id uuid, p_expected_version uuid,
p_operation text, p_payload jsonb). It checks auth.uid(), checks membership,
locks the workspace, rechecks and locks a non-owner membership row, and compares
the token before writing. It returns status conflict and the current token on
mismatch. A successful call returns status saved and the resulting token.
Validation and permission failures raise SQL errors. Each call is one database
transaction, including all completion changes. Do not automatically retry with
the new token. Reload and ask the user to review.

Supported payloads

| Operation | Payload | Behavior |
| --- | --- | --- |
| plan | day_of_week, title, rest_note, exercises | Updates an existing weekday plan. Never rewrites snapshots. |
| session | date, is_completed, exercise_ids | Creates a scheduled session or updates its completion status and checked IDs. Existing snapshots remain unchanged. |
| reset | date | Deletes the session and cascades its completions. Returns not_found if absent. Require user confirmation. |
| schedule | date, day_of_week, scheduled | Inserts or edits a current/future dated event. Historical events and changes affecting recorded or moved dates are rejected. |
| reschedule | date (source), target_date (or null), optional session_minutes | Creates/changes a forward move to an unscheduled date, or cancels it. Rejects overlapping endpoints and recorded dates. |

Weekdays use ISO 1–7. Dates are local YYYY-MM-DD. The schedule baseline plus
the latest event on or before the date is authoritative. The legacy scheduled
cache is updated only for changes effective today and may become stale at
midnight. Readers must derive schedule from baseline and events. Rescheduled
sessions use the source plan weekday.

## Operation review

Every operation first checks membership, locks the workspace, locks a
non-owner's membership row, and compares the expected token. Unknown fields
and operations are rejected. The token is checked even for creation and reset.

- Plan updates validate the weekday and exercise prescriptions. They update
  an existing plan only and leave session snapshots untouched.
- Session saves derive new snapshots from the dated schedule or reschedule.
  Existing snapshots and retained completion rows are unchanged. New checks
  must match a snapshot prescription and cannot be added on rest or future
  dates. Completion transitions preserve an existing timestamp while already
  complete and use server time for a new completion.
- Reset deletes the dated session and cascades its completions. It requires
  the current token. An absent session returns not_found.
- Schedule changes reject backdating and edits to an existing event effective
  today. Changes that would affect recorded or rescheduled dates are rejected.
- Reschedules validate forward dates, the source schedule, an unscheduled
  target, duration and overlapping endpoints. Changes and cancellation are
  rejected if an affected date has a recorded session.

Exceptions abort the RPC transaction, including any session inserted before
later validation fails. Version trigger updates roll back with the writes.
Conflicts return before any workout write. A successful no-op save can still
advance the token. Clients must not retry using a new token without review.

New session snapshots are built from the current plan on the server. Existing
snapshots and retained completion rows are not rewritten. Existing completed
session timestamps, including NULL, remain unchanged while completed. A new
session completion transition uses the server clock. Newly checked exercise
rows have NULL completed_at because no historical timestamp is supplied.
Unchecking or resetting explicitly deletes the affected rows. Rest and future
sessions cannot newly be completed; new exercise checks on those dates are
rejected. Existing legacy completed records can retain their status.

## Future frontend integration

After a separately approved migration, extend the Stage 8.1 reader to select
workspaces.workout_version before and after loading all rows. Accept only
matching tokens and the same authenticated workspace. Submit that token with
every write, including creates. Refetch after success, reconnect, visibility
restoration or workspace change. Offline is read-only. A failed network request
may have committed, so reload before offering another save. No frontend writes
are connected in this stage.

## Security and ownership

The original workout tables keep RLS enabled. Their member-scoped policies
become SELECT-only and direct API writes are revoked. The import ledger is
member-readable and API writes are revoked. Only authenticated users may
execute the write RPC, and it checks membership on the server. Internal helpers
and triggers have no API execution grants. Definer functions use a fixed
pg_catalog search path and qualified application objects.

The trusted migration role must own the new functions and have the necessary
table privileges and RLS bypass or non-forced table ownership. SECURITY DEFINER
alone does not bypass RLS. Verify actual ownership, inherited grants, column
privileges, policies and forced-RLS settings. Workspace creation and normal
workspace updates retain grants on the original columns. The new columns are
not API-writable. A trusted operator sets the timezone separately.

and 001 membership/owner helpers. It checks their SECURITY DEFINER flags,
fixed pg_catalog paths and return types, plus required table privileges and
RLS bypass. The legacy importer retains its owner and definer settings on
rename. The wrapper is created by the same role. Stop on a preflight failure;
have the database owner review the actual catalog. Do not grant broad rights
or transfer ownership simply to pass the check. Ownership cannot be verified
from local migration text alone.

## Timezone setup for the existing test workspace

003 leaves the timezone NULL. All date-sensitive operations fail closed until
it is configured. This is a separate, explicitly authorized metadata change
after a successful 003 application and verification. The plan operation does
not require a timezone. No browser or workspace member can set this column.

An authorized trusted operator must independently verify the FITTRACK-TEST
project reference against the approved inventory and confirm it differs from
production. Confirm the intended workspace UUID and backup. In the verified
test project, inspect the row and timezone first using the read-only query
below. Stop if the row is missing, the identity is uncertain, or a different
timezone is already set. If it is already Asia/Kolkata, no update is needed.

```sql
select id, name, workout_schedule_timezone, workout_version
from public.workspaces
where id = '05ff8e20-185c-4cf9-a06f-7bef2f9c771b'::uuid;

select name from pg_timezone_names where name = 'Asia/Kolkata';
```

Only after separate approval, the trusted operator can use this guarded
transaction. It changes workspace metadata and advances the workout token.
It does not update workout rows or invitations. Do not run it in production.

```sql
begin;
set local search_path = pg_catalog;
do $timezone$
declare affected integer;
begin
  if not exists (select 1 from pg_timezone_names where name = 'Asia/Kolkata') then
    raise exception 'Required timezone is unavailable.';
  end if;
  update public.workspaces set workout_schedule_timezone = 'Asia/Kolkata'
  where id = '05ff8e20-185c-4cf9-a06f-7bef2f9c771b'::uuid
    and workout_schedule_timezone is null;
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'Expected exactly one unconfigured workspace, got %', affected;
  end if;
end;
$timezone$;
commit;
```

Repeat the read-only query and confirm Asia/Kolkata and the new token. Compare
the saved workout and receipt digests. If the transaction fails, roll back the
aborted transaction in the same session and investigate. Never retry by
removing the guard. Date-sensitive writes remain disabled until setup succeeds.

## Existing Stage 7B importer

The public owner-only import_workout_backup signature stays the same. Migration
003 renames the 002 implementation to a private legacy function and introduces
an owner-checked wrapper. The wrapper takes the import advisory lock before the
workspace lock, as 002 does. The new write RPC never takes the advisory lock.
The same fingerprint may return already_imported. A different import is allowed
only when there are no workout plans, no workout receipt and the version is the
reserved zero UUID. This prevents an old import from recreating reset sessions
after shared writes. Existing populated workspaces cannot be merged by import.
The wrapper deliberately narrows 002's prior merge behavior. New workspaces
can still perform their initial owner-authorized import. Verify the migration
role owns the legacy function and that API roles
cannot execute it directly.

Migration 002 has separate JSON text-to-integer casts that can reject 3.0.
A correction would require a separately reviewed migration. Do not edit or
reapply 002. The new validator checks integrality and range before conversion.

## Compatibility and runtime risks

- Existing workspace deletion can cascade to workout rows. Version triggers
  tolerate a missing workspace during cascades. Test the existing restrictive
  plan foreign keys and cascade order on PostgreSQL before deployment.
- Direct API workout and ledger writes are revoked. Privileged maintenance
  remains able to write, so it must lock the workspace before touching rows.
  Do not use TRUNCATE, disable triggers or bypass the version protocol.
  Row triggers do not cover TRUNCATE. Review any other deployed definer
  functions or privileged integrations against the actual database catalog.
- The existing owner workspace deletion operation is outside the workout RPC
  and remains governed by the original workspace policy.
- Privileged maintenance must lock the workspace before workout rows. An
  importer takes its advisory lock first. Never acquire that advisory lock while
  holding the workspace lock. Direct privileged row-first writes can deadlock
  with the RPC. Refetch after a deadlock.
- Initial import is allowed only into an unused workout workspace. Existing
  populated workspaces without a receipt are also blocked. The zero UUID is
  the initial version, and every later workout change replaces it.
- Existing legacy snapshots are not normalized. Retained completions remain
  intact even when their names differ from snapshot names. Adding a new check
  requires a valid prescription in the saved snapshot.
- The UUID token is deliberately coarse. Verify conflict handling, membership
  revocation, import lock ordering and cascades in an authorized test environment
  before deployment. Static checks and mocked tests cannot establish SQL runtime
  correctness. No disposable workspace is created by this draft.

## Verification

Section 1 of stage-8a-verification.sql captures a private baseline before and
after. Sections 2–7 inspect the new catalog and possible legacy anomalies.
NULL target UUIDs return no baseline rows. Compare the original import receipt
and counts, including the reported 7 plans, 1 session and 5 completions.
Timezone configuration is a separate authorized metadata operation. Do not
mutate imported workout records or invitations.

Section 4 expects existing membership helpers and invitation RPCs to be
executable by authenticated, as are the two public workout RPCs. The renamed
legacy importer and new private helpers must deny both API roles. The
wrapper and legacy importer must share the trusted owner. Compare the deployed
legacy function body and membership helpers against 001/002 before approval.
Section 5 reports effective table and column privileges and RLS policies.
Stop on mismatches. The migration preflight and postflight abort the transaction
on detected ownership, privilege or policy drift.

