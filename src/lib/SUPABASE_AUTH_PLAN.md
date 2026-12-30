# FITTRACK Supabase Auth notes

Email/password registration, login and logout are implemented through `src/auth/AuthContext.jsx`. Personal data uses account-scoped browser storage. Legacy data is migrated only after explicit ownership confirmation and a verified backup. Shared workouts use the workspace cloud RPC. See `docs/personal-data-isolation.md`.

The Supabase package is declared in `package.json` and recorded in `package-lock.json`. Run `npm install` after Node.js/npm is available to ensure local dependencies are installed.

## Implemented auth flow

1. The auth provider calls `supabaseClient.auth.getSession()` on startup and subscribes to `onAuthStateChange()` so refreshes restore the signed-in session.
2. Registration uses `supabaseClient.auth.signUp({ email, password })` and handles the project's email-confirmation setting.
3. Login uses `supabaseClient.auth.signInWithPassword({ email, password })`.
4. Logout uses `supabaseClient.auth.signOut()` and clears the provider's in-memory session.
5. `persistSession`, `autoRefreshToken`, and `detectSessionInUrl` are enabled in the reusable client.

The workspace UI reads accessible workspace and membership metadata, creates workspaces explicitly, and uses invitation RPCs for issue, accept, and revoke. The server verifies the invited confirmed email and RLS remains authoritative. Shared workout operations use the workspace RPC. Personal goals, nutrition, weight and college data remain local. The browser receives only the publishable key; a secret or service-role key must remain server-side.
