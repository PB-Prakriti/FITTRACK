# FITTRACK Stage 6A database relationships

## Workspace boundary

`workspaces` is the tenant boundary. Each fitness row carries a non-null `workspace_id` with a cascading foreign key to one workspace. `workspaces.owner_id` is the authoritative owner identity. Creating a workspace automatically creates its `owner` row in `workspace_members`. `workspace_invitations` stores an intended normalized email, owner, expiry and SHA-256 token hash; it never stores the raw token. It has one pending invitation per workspace/email.

The workspace has one Monday-through-Sunday `workout_plans` row per day. Plan exercise definitions remain an ordered JSON array because the current editor allows arbitrary exercise names, sets, quantities, units, and notes. A session stores a JSON snapshot of the plan used that day so later plan edits cannot rewrite history. `exercise_completions` stores one row per checked exercise and keeps a historical exercise snapshot plus a JSON `performance` field for future strength measurements.

`workout_schedule_events` records date-effective schedule changes. Each event relates to the workspace's plan for that weekday. This retains the existing baseline-plus-history behavior. `workout_reschedules` is separate from sessions: it records a source date, destination date, and original plan day without changing the original date's record. The unique source and destination constraints match the current one-session-per-date application model.

`fitness_goals` belongs to a workspace; `goal_progress_notes` belongs to a specific goal in the same workspace. Goal priorities are not constrained to unique ranks, so the three initial goals can remain equally prioritized.

`nutrition_targets` and `college_timetables` are one settings row per workspace. Food, water, sleep/recovery, weights, workout sessions, and activities are date-addressable workspace records. `daily_activities` stores reusable template activities (`schedule_date IS NULL`) and date-specific schedule overrides. `college_timetables.daily_schedule_overrides` preserves dates where a user intentionally saved an empty activity list. `daily_activity_completions` stores per-date check state and can refer to either a template or date-specific activity.

`local_data_imports` is an append-only audit/idempotency ledger for a later import. It does not contain source payloads. Its unique workspace, storage-key, and fingerprint tuple helps prevent re-importing the same snapshot.

## Relationship outline

```text
auth.users ──< workspaces.owner_id
workspaces ──< workspace_members >── auth.users
workspaces ──< workspace_invitations ── auth.users (inviter / acceptor)
workspaces ──< workout_plans ──< workout_sessions ──< exercise_completions
                 │                    │
                 ├──< workout_schedule_events
                 └──< workout_reschedules
workspaces ──< fitness_goals ──< goal_progress_notes
workspaces ──1 nutrition_targets
workspaces ──< food_logs / water_logs / sleep_logs / weight_entries
workspaces ──1 college_timetables ──< daily_activities ──< daily_activity_completions
workspaces ──< local_data_imports
```

Composite foreign keys on child rows carry `workspace_id` through relationships such as a completion-to-session or note-to-goal. This prevents a row from one workspace referencing a parent row in another workspace.

## Sharing and membership

The first account creates a workspace and becomes owner. The owner can add a known authenticated user ID as a `member` through the owner-authorized membership policy, or invite a specific email with `create_workspace_invitation`. Invitation acceptance uses `accept_workspace_invitation(token)`: the function checks that the caller has a confirmed Auth email matching the invitation, locks the pending invitation, inserts exactly one `member` row, and marks the invitation accepted atomically. A member cannot add themselves, promote themselves, or update membership roles. `revoke_workspace_invitation` is owner-only. The SQL functions provide database mechanisms only; no frontend invite UI, email sender, or shared fitness-data write is included here.

An email sender should be a later server-side Edge Function or trusted mail service. It can invoke the owner-checked create function in the owner's authenticated context and deliver the returned token once. Do not place service-role credentials in the frontend or log the raw token. Invite acceptance can later call the authenticated acceptance RPC over HTTPS.

Both owner and member can read and update fitness rows in that workspace. The schema intentionally follows the current app's single shared-state model; it does not split goals, plans, measurements, or nutrition into private per-user copies.
