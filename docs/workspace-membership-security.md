# Workspace membership security review

Migration 005 is review-only. It expects the trusted migration role to own the existing security-definer functions and to be able to bypass RLS on the workspace tables. It checks these prerequisites and aborts on unexpected policies or effective API privileges. Review the migration and the target's actual grants and ownership before separately authorizing application.

The previous insertion policy allowed an owner to add another user directly. Migration 005 removes that policy and direct API insert/update privileges, including column grants. Workspace creation still uses the existing security-definer owner-bootstrap trigger. Invitation acceptance checks the authenticated user against the confirmed email in `auth.users`, validates the token and its state, locks the invitation, and inserts only a member role. The membership primary key prevents duplicates. Owners can revoke pending invitations. Members can leave and owners can remove ordinary members under the existing delete policy.

The migration does not alter existing workspaces, memberships, or invitations. Trusted database administrators retain administrative access.

`node --test` runs source-level security checks and mocked application tests. It does not run PostgreSQL. `tests/sql/workspace_membership_disposable.sql` is a separate, unexecuted integration test for a disposable local Supabase database only. It creates synthetic fixtures in a transaction and rolls them back. Review it and obtain separate authorization before running it. It must never be run against FITTRACK-TEST or production.
