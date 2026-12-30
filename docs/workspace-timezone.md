# Trusted workspace timezone

Migration 006 is review-only. It requires Stage 8.2's timezone and version columns and the trusted workspace table-owner role. It sets `Asia/Kolkata` as the default for future inserts. Existing workspace values are not changed, including null or invalid values.

The database validates named zones against `pg_timezone_names`. API roles cannot insert or update the timezone or workout version columns. A security-invoker trigger rejects non-default creation by untrusted callers and allows timezone changes only through a trusted table-owner role. Existing workspace creation still omits the column and invitation RPCs remain unchanged.

Workout date calculations use the workspace timezone. Missing or invalid values leave workout data readable but block frontend saves. Date-sensitive database operations also require a valid timezone. A trusted operator must separately inspect and explicitly authorize any correction to an existing workspace; do not bulk backfill or change the imported workspace's timezone. A trusted timezone update also changes the workout version through the existing calendar trigger.

The automated SQL checks are source-level only. PostgreSQL behavior and effective grants require separately authorized testing on a disposable local database. The browser and PostgreSQL may have different timezone database versions, in which case the client fails closed.
