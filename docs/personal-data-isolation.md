# Personal data isolation

## Storage inventory

| Key | Purpose and consumers |
| --- | --- |
| `fittrack.personal.v2:<user-id>` | Account-scoped personal state. `useFitState` serves Dashboard, Goals, Nutrition and recovery, Progress and weight, College, Settings notifications and data management. The legacy workout fields remain available for explicit backup/import compatibility; shared workouts still come from `WorkoutCloudContext`. |
| `fittrack.profile.v1:<user-id>` | Display name and weight unit. Read through `usePersonalPreferences`, saved in Settings. |
| `fittrack.workouts.v1` | Original unscoped record. Never automatically read into an account or deleted. Used only by the explicit legacy migration. |
| `fittrack.legacy-claim.v1` | Browser-local account ID that claimed the original record. Prevents a second account from claiming it through the app. |
| `fittrack.legacy-backup.v1:<user-id>` | Exact recovery copy made and verified before copying the original record. |

Supabase Auth manages its own session storage separately. FITTRACK does not copy session credentials into these backups.

## Moving an older record

Sign in to the account that owns the old data, open Settings → Advanced & Data Management, and confirm ownership before selecting **Back up and copy to this account**. No legacy data is displayed to the account before confirmation. The browser must support Web Locks. The original remains intact, and the recovery copy is verified before the account record is written. An interrupted copy can be retried by the same account. Existing account data is never replaced by this migration.

The old key has no trustworthy account identifier. FITTRACK cannot determine its owner automatically. If ownership is uncertain, leave it in place and obtain a separately verified backup. If an account already has personal data, the migration will not merge or overwrite it. Personal restore requires an account-labelled backup. Unlabelled legacy files cannot be restored as personal data.

## Personal backup and restore

Settings → Advanced & Data Management exports a version 2 personal backup containing goals, weight, nutrition, wellness and College settings and logs. Profile display preferences, shared cloud workout records and local legacy workout history are excluded. Account-labelled version 1 backups can restore their personal sections when complete and valid. The separate owner-only workout import continues to accept the legacy workout format.

Restore validates the file and account, saves and verifies a browser-local recovery copy of the previous raw record, then replaces only the personal sections. Local legacy workout fields and cloud records remain unchanged. A failed recovery copy stops restoration. A failed replacement attempts to recover the previous value only when the new value is still the one written by the restore. Use **Download latest recovery copy** to save the recovery outside the browser. A recovery copy with invalid original data is exported as raw recovery material for manual repair.

Browser storage is not transactional across keys. If the browser closes during restore, or verification fails, retain the recovery copy and review the current data before editing. Storage eviction can remove both copies, so keep a separate download.

## Limits

Account scoping prevents accidental cross-account access through the app. LocalStorage is still readable by anyone with access to the browser profile or scripts running on the same origin. Use separate browser profiles on shared devices requiring stronger privacy. Browser storage can be cleared or evicted, so keep a separate backup. Local changes are not synchronized between devices. Cross-tab changes are checked before saving, but LocalStorage does not provide atomic compare-and-swap across tabs.
