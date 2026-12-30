# FITTRACK Stage 6A Row Level Security

The migration enables RLS on every table in `001_initial_schema.sql` and grants table operations only to the `authenticated` role. It revokes table access from `PUBLIC` and `anon`. There are no public policies.

## Workspace access predicate

`public.is_workspace_member(workspace_id)` is a narrowly scoped `SECURITY DEFINER` helper with a fixed `search_path`. It returns true only when `auth.uid()` is the workspace owner or has a matching `workspace_members` row. `public.is_workspace_owner(workspace_id)` checks only `workspaces.owner_id`. Execute is revoked from `PUBLIC` and `anon` and granted to authenticated users because RLS policies call these predicates.

Both helpers return false for anonymous callers. Their fixed search path and fully qualified table references avoid search-path substitution. They return only a boolean for the calling user, not membership data.

## Policy matrix

| Table group | Select | Insert | Update | Delete |
| --- | --- | --- | --- | --- |
| `workspaces` | Workspace members | Authenticated user may create a row only with `owner_id = auth.uid()` | Owner only; `owner_id` must remain the caller | Owner only |
| `workspace_members` | Workspace members | Workspace owner only; new role must be `member`, user must not be the owner, and `created_by` must equal caller | No policy; membership updates are denied | Owner may remove member rows; a member may remove their own member row. Owner rows cannot be deleted directly |
| `workspace_invitations` | Workspace owner only | No direct insert; owner-only `create_workspace_invitation` RPC | No direct update; owner-only revoke RPC or verified acceptance RPC | No direct delete |
| Fitness and planner tables | Workspace members | Workspace members | Workspace members | Workspace members |
| `local_data_imports` | Workspace members | Workspace member with `imported_by = auth.uid()` | No policy; append-only | No policy; append-only |

“Fitness and planner tables” means workout plans, schedule events, reschedules, workout sessions, exercise completions, goals, goal notes, nutrition targets, food logs, water logs, sleep logs, weights, college timetables, daily activities, and daily activity completions. Their `USING` and `WITH CHECK` expressions both call `is_workspace_member(workspace_id)`. A trigger additionally rejects changing an existing row's `workspace_id`, even if a user happens to belong to two workspaces.

## Membership protections

- A workspace insert is limited to `owner_id = auth.uid()`. An `AFTER INSERT` trigger creates its owner membership row.
- RLS permits owners to insert only `member` rows for a different authenticated user and requires `created_by = auth.uid()`. The user ID foreign key requires an existing Auth account.
- There is deliberately no membership `UPDATE` policy. A trigger also rejects membership updates, preventing role escalation through a later policy mistake.
- An owner cannot delete an `owner` row; members may leave by deleting only their own `member` row.
- Workspace owner transfer is not available in this migration. Workspace deletion is owner-only and cascades its data, so a future UI must put an explicit confirmation around it.

## Invitation RPC protections

- `create_workspace_invitation(workspace_id, email, expires_in_days)` checks the caller against the workspace owner, normalizes the intended email, limits expiry to 1–30 days (default 7), and fixes the granted role to `member`. It takes a transaction-scoped advisory lock for the normalized workspace/email pair before retiring expired invitations and checking for an active one. The partial unique index remains the final integrity guard, and a unique violation is converted to a controlled duplicate-invitation error. It generates 64 hex characters from two random UUIDs and returns the raw token once to the owner. Only SHA-256 is stored.
- The invitation table is RLS-enabled, has no direct insert/update/delete policies, and grants authenticated users only `SELECT`; the select policy is owner-only. No invitation token is readable from the table.
- `accept_workspace_invitation(token)` requires `auth.uid()`, hashes the submitted token, reads its workspace/email key, acquires the same transaction-scoped advisory lock as invitation creation, then locks the invitation row `FOR UPDATE`. It checks that the invitation is pending and unexpired, verifies the stored role is `member`, and compares the caller's confirmed `auth.users.email` to the intended email. In one function transaction it inserts a literal `member` row and sets `accepted_at`/`accepted_by`. A second or concurrent acceptance fails after the first commits.
- The function has no role parameter and cannot assign `owner`. The membership insert still passes the workspace-member trigger. Unrelated accounts cannot query invitation rows; a random token is not enumerable.
- The acceptance function is `SECURITY DEFINER` so its migration-owned function role can perform the two atomic writes despite callers having no direct invitation write grants and only the existing RLS-limited membership grants. RLS is not disabled or broadened for this path. The function uses a fixed search path, authenticates the caller, checks email and invitation state, and hardcodes `role = 'member'`. Ordinary authenticated membership inserts remain subject to the owner-only `workspace_members` insert policy; callers receive no extra table grants for the RPC.
- `revoke_workspace_invitation(id)` checks the workspace owner and only revokes a pending invitation. RPC execute is revoked from `PUBLIC` and `anon`, then granted to `authenticated`; every function performs its own `auth.uid()` authorization checks.
- Email delivery is intentionally not performed by SQL. A future server-side mail/Edge Function must invoke invitation creation in the owner's authenticated context, send the raw token once over a trusted email link, and must not log it. No service-role key or invitation call has been added to frontend code.

## Operational boundaries

The browser must use only the Supabase publishable key. Never add a service-role or secret key to Vite variables or frontend code. The service role bypasses RLS and must remain server-side. The migration creates no public view, storage bucket, or frontend database write. The invitation RPCs are authenticated function endpoints with their own owner/token/email checks; they are not unrestricted public endpoints. Apply and review this in a non-production project first, then verify owner, invited account, unrelated authenticated user, and anonymous access behavior before relying on it.
