# FITTRACK disposable Supabase testing setup

This guide connects the existing local React app to a **separate disposable Supabase cloud project**. It does not use the production project, install Docker, deploy the app, run SQL, or migrate LocalStorage.

## Current project check

- The project already has `.env` with the expected variable names. Its values were not printed or changed; treat it as private and leave it untouched.
- `.env` and `.env.*` are ignored by Git. The checked-in `.env.example` and `.env.development.local.example` contain placeholders only.
- Vite's `development` mode loads `.env.development.local` with higher priority than `.env`, so the disposable project values can be used for the local dev server without replacing `.env`.
- `src/lib/supabase.js` reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, rejects placeholder values and `sb_secret_` keys, and creates an auth-persistent client only when configured.
- `src/auth/AuthContext.jsx` currently implements registration, login, session restoration and logout. The dashboard, workout planner, progress, goals, nutrition and college pages remain LocalStorage-backed. There are no `supabase.from()` or `supabase.rpc()` calls in `src/`; workspace setup, invitation actions and shared fitness writes are not implemented in the frontend yet.
- The migration is schema and policy preparation only. Do not run it until the separate test project is created and visually verified in the dashboard.

## Create a separate project manually

1. Sign in at [the Supabase Dashboard](https://supabase.com/dashboard).
2. Create a **new project** under an organization you control. Use an unmistakable name such as `FITTRACK-disposable-test`; do not select or modify the existing production project. Choose Mumbai (`ap-south-1`) if available to match the intended deployment region.
3. Use a new database password. Save it in your password manager; it is not needed by the browser app and must not go in any `VITE_` variable.
4. Wait until the new project's status is ready. Before the SQL step, verify the project name and project reference in the dashboard header match the disposable project.
5. Open the new project's **Connect** dialog. Copy its **Project URL** and **Publishable key**. The URL should be that new project's `https://<project-ref>.supabase.co` URL. The key should be the `sb_publishable_...` key. The dashboard may also show legacy keys; use the publishable key for this setup.

Supabase's current dashboard instructions identify the Connect dialog and **Settings → API Keys** as places to find the Project URL and publishable key. Publishable keys are intended for browser use with RLS; secret keys are backend-only. See [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys).

## Configure only local development

From the FITTRACK project folder, make a local copy of the template. The target does not currently exist, and this command does not touch `.env`:

```powershell
Copy-Item .env.development.local.example .env.development.local
```

Edit `.env.development.local` and replace both placeholders with the **testing project's** Project URL and Publishable key:

```dotenv
VITE_SUPABASE_URL=https://<testing-project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_<testing-project-key>
```

Do not put the database password, `sb_secret_...`, or any service-role key in this file. The file is ignored by Git. Keep `.env` unchanged. Vite reads environment variables when it starts, so restart the dev server after editing this file.

## Apply the migration only to the disposable project

Do this only after you created the second project and verified its name/reference in the dashboard:

1. In Supabase Dashboard, open the **disposable test project** by its exact name and reference. Re-check the project selector/header. Do not use a production project tab.
2. Open **SQL Editor** in that project and create a new query.
3. Open [`supabase/migrations/001_initial_schema.sql`](../../supabase/migrations/001_initial_schema.sql) locally, copy the complete file, and paste it into the new project's SQL Editor query.
4. Read the query header and confirm the editor belongs to the disposable project. Run it once. This migration is wrapped in a transaction. If it errors, stop and inspect the result in the disposable project; do not copy a partial or edited query to production.
5. In the disposable project's Table Editor, verify the FITTRACK tables exist. Verify RLS is enabled for every table, including `workspace_invitations`. Review [the RLS policy notes](rls-policies.md).
6. Do not use SQL Editor results to claim an RLS test passed: dashboard SQL runs with administrative privileges and does not represent a normal signed-in browser user.

## Auth setup and testing checklist

Configure the disposable project's **Authentication → URL Configuration** with Site URL `http://localhost:5173` and add `http://localhost:5173/**` to allowed redirect URLs. If email confirmation is enabled, use inboxes you control and confirm each test account before invitation acceptance.

### Existing app checks

- [ ] Open `http://localhost:5173/register`; register a test owner account in the disposable project.
- [ ] If required, confirm the test email. Log in at `http://localhost:5173/login`.
- [ ] Refresh the page and confirm the authenticated session is restored.
- [ ] Log out, log back in, and confirm protected routes require authentication.
- [ ] Confirm all existing pages still load and their local workout/wellness data remains in the browser. This app continues to use `fittrack.workouts.v1`; the migration does not touch it.

### Database/RLS checks (requires authenticated API calls)

The current frontend does not have workspace or invitation UI/API calls. Do not expect these database checks to work by clicking the FITTRACK pages. Once the migration is applied, use a separate disposable test client or API client that sends the publishable key plus the access token of the signed-in test account. Do not put a service key in the client. Use two disposable confirmed accounts (owner and invitee) and a third unrelated account.

- [ ] **Workspace creation:** as owner, insert a workspace with `owner_id` equal to the authenticated owner UUID. Confirm the trigger creates exactly one `owner` membership.
- [ ] **Owner/member permissions:** as owner, insert a `member` row for another user with `created_by` set to the owner; verify role escalation/update is denied. As a normal member, try to add another member or change a role and confirm denial. (Invitation acceptance itself inserts membership through the checked RPC.)
- [ ] **Invitation creation:** call `create_workspace_invitation` as owner for the invitee's normalized email; save the raw returned token privately for this test. Confirm only the token hash exists in the table and expiry is in the future.
- [ ] **Duplicate invitation:** repeat creation for the same workspace/email while the prior invitation is pending. Confirm a controlled duplicate error and verify the original invitation is still pending and its token remains acceptable.
- [ ] **Correct acceptance:** sign in as the invitee with that email confirmed and call `accept_workspace_invitation` once. Confirm one `member` row and `accepted_at`/`accepted_by` are set. Retry the token and confirm rejection.
- [ ] **Wrong email:** call acceptance as a different confirmed user and confirm rejection with no membership row created.
- [ ] **Expired/revoked:** test one invitation with an elapsed `expires_at` and one revoked by the owner; both acceptance calls must fail without creating membership.
- [ ] **Workspace isolation:** as the unrelated account, attempt to select workspace records and invitation rows and confirm no rows are visible; attempt writes and confirm RLS denies them.
- [ ] **RLS enforcement:** repeat select/insert/update/delete checks using normal authenticated user tokens, never the SQL Editor/admin role. Confirm owner/member access is limited to the correct workspace.

Do not mark the database checklist complete until these requests are made as normal authenticated accounts. No database test requests were run while preparing this setup.

## Run FITTRACK locally

From the project folder, after saving `.env.development.local`:

```powershell
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). To switch back to another local target, edit `.env.development.local` to that target's values and restart Vite; do not copy testing values into `.env`. The local app will use the disposable project for Supabase Auth, while the existing fitness features continue to use their unchanged LocalStorage records.

## Stop boundary

This setup does not add workspace or invitation frontend flows, shared fitness-data writes, or a LocalStorage migration. Those remain future work after the disposable database has been validated.
