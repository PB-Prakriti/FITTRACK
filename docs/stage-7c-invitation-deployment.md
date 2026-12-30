# FITTRACK Stage 7C invitation deployment notes

## BrowserRouter hosting requirement

FITTRACK uses React Router's `BrowserRouter` and serves invitation acceptance at `/invite`. The hosting platform must return the built `index.html` for direct requests to `/invite` and other client-side routes. This rewrite must preserve the requested path in the browser; React Router then renders the matching page. URL fragments such as `#token=...` are handled by the browser and are not sent in the HTTP request.

Use the equivalent SPA fallback for the selected host. Examples:

**Netlify**, add `public/_redirects` (or the host's configured redirects file):

```text
/* /index.html 200
```

**Vercel**, add a `vercel.json` rewrite:

```json
{
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```

**Nginx**, use the built app directory as the root and fall back for unknown routes:

```nginx
location / {
  try_files $uri $uri/ /index.html;
}
```

Confirm that opening `https://<deployed-host>/invite` directly and refreshing that page returns the FITTRACK app, rather than a host-level 404. The examples above are alternatives; use only the configuration for the chosen host.

## Supabase Auth URL configuration

For the Supabase project used by the deployed app, set the production site origin in **Authentication → URL Configuration** and add the production origin and required auth callback paths to the redirect allow list. Keep local development URLs only where they are intentionally needed. Build the app with that environment's Supabase project URL and publishable key; never use a secret/service-role key in browser variables.

Invitation links are assembled from `window.location.origin` in `src/pages/Workspace.jsx`, so creating an invitation on the deployed site produces a deployed-origin link. A link created from a local development page contains the local origin. If its owner still has the copied raw link, the origin may be changed to the deployed origin while preserving `/invite#token=...`; the token itself remains unchanged.

## Token and account-navigation behavior

The invite token is extracted from the URL fragment, removed from the address bar, and held in React memory. It is not written to LocalStorage or SessionStorage. SPA navigation between `/invite`, `/login`, and `/register` preserves the provider's in-memory token. Login/register mode switching also preserves the return route.

When signup requires email confirmation, keep the original invitation tab open and open the confirmation link in a separate tab. Supabase Auth persists the confirmed session across tabs, allowing the original tab to return to `/invite` with its in-memory invitation token. Reloading or closing that original tab loses the raw token. FITTRACK stores only the hash, so it cannot recover the link. If no copied link remains, the owner must explicitly revoke the pending invitation and issue a replacement; the UI does not do this automatically.

## Manual deployment checks

- Open `/invite` directly on the deployed host and refresh it; verify the app shell loads.
- Use the already copied pending link with the confirmed invited account. Do not create or revoke an invitation just to test the fallback.
- Verify the token disappears from the address bar after the invite page initializes.
- Verify wrong-email, expired, revoked, and used-token attempts still fail through the database RPC.
- Verify successful acceptance shows membership success even if the following workspace-list refresh needs a retry.
- Verify both workspace members can read the imported workout rows under RLS. The current workout planner UI remains LocalStorage-backed; this invitation work does not implement shared workout synchronization.
