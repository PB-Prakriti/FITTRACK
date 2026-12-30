# Supabase Stage 6A setup

## Safety first

For initial testing, apply this migration only to a separately created disposable Supabase cloud project. Do not use the existing production project. See the [disposable project setup and test checklist](../docs/stage-6a/disposable-supabase-testing.md). Do not run the SQL until the test project exists and its name/reference have been verified in the Dashboard.

## Apply the schema in Supabase SQL Editor

1. Open the disposable FITTRACK testing project (not production) and verify its name and project reference before making changes. Mumbai (`ap-south-1`) is recommended for parity.
2. Confirm that the two intended accounts already exist in Supabase Auth. The schema migration creates no users, workspace rows, invitations, sample records, or LocalStorage imports.
3. Open **SQL Editor**, create a new query, and paste the complete contents of [`migrations/001_initial_schema.sql`](migrations/001_initial_schema.sql).
4. Review the SQL and run it once. It is wrapped in a transaction and creates schema/RLS only. This repository task did not execute it against any database.
5. In Table Editor, verify the expected tables exist and that RLS is enabled on every table. Review the companion [RLS policy notes](../docs/stage-6a/rls-policies.md) before any client data operation.
6. Do not insert a workspace, invite members, or import browser records as part of this schema step. A later workspace setup must be performed by the owner account; the owner-membership trigger adds the initial owner membership. For the second Auth account, only the owner can create a time-limited invitation. The intended account must accept it while signed in with that email confirmed. A server-side email sender is still needed to deliver the one-time token; no sender or frontend invitation code is included here.

If SQL Editor reports an error, do not rerun a modified partial script against production without first checking which statements committed. The migration's explicit transaction should roll back a failed run. Resolve the error in a development project first.

## Architecture references

- [Relationships](../docs/stage-6a/database-relationships.md)
- [RLS policies](../docs/stage-6a/rls-policies.md)
- [LocalStorage mapping](../docs/stage-6a/local-storage-mapping.md)
- [Safe import plan](../docs/stage-6a/safe-migration-plan.md)

The app still uses `fittrack.workouts.v1`; no frontend database writes or migration code are part of Stage 6A. Never put a service-role key in the browser.
