# Disposable PostgreSQL security verification

Review-only instructions. No database has been started and no SQL has been executed in preparing this guide. Obtain separate authorization before running the commands below.

## Scope and prerequisites

Use Docker with a locally available PostgreSQL 16 image, preferably pinned to an approved digest. This test uses an isolated container with no network, published ports, host mounts or Supabase credentials. It uses a minimal Auth substitute and synthetic identities. It does not test real JWT verification, Supabase Auth, PostgREST, managed role defaults or production configuration.

Review migrations 001–006 first. Apply the full chain in order in the disposable database. Testing 004–006 alone omits their dependencies. Migration 003 requires the nullable completion timestamp from 002. Use the same trusted postgres role for the entire chain because the migrations check function ownership. The bootstrap supplies the minimal auth.users, auth.uid() and API roles. If any migration fails, stop and inspect the error. Do not bypass its checks.

## Create the isolated container

Run these PowerShell commands from the FITTRACK project root. No connection strings or environment files are needed. Use a fresh shell and keep the returned container ID in this session. The image must already be available locally.

```powershell
$root = (Resolve-Path -LiteralPath '.').Path
$previousPassword = $env:POSTGRES_PASSWORD
try {
  $env:POSTGRES_PASSWORD = [guid]::NewGuid().ToString('N')
  $cid = (docker create --pull never --network none --label fittrack.disposable.security-review=true --env POSTGRES_PASSWORD --env POSTGRES_DB=fittrack_disposable postgres:16).Trim()
  if ($LASTEXITCODE -ne 0 -or $cid -notmatch '^[0-9a-f]{64}$') { throw 'Container creation failed' }
} finally {
  $env:POSTGRES_PASSWORD = $previousPassword
}
$network = (docker inspect --format '{{.HostConfig.NetworkMode}}' $cid).Trim()
if ($LASTEXITCODE -ne 0 -or $network -ne 'none') { throw 'Unexpected container network' }
docker start $cid
if ($LASTEXITCODE -ne 0) { throw 'Container start failed' }
docker exec $cid pg_isready -U postgres -d fittrack_disposable
```

Wait until pg_isready reports accepting connections. If initialization fails, inspect the container logs locally and stop. Never substitute a hosted database URL or a Supabase CLI linked project.

## Copy reviewed files

```powershell
$files = @(
  'tests/sql/disposable_postgres_bootstrap.sql',
  'supabase/migrations/001_initial_schema.sql',
  'supabase/migrations/002_workout_import.sql',
  'supabase/migrations/003_workout_cloud_sync.sql',
  'supabase/migrations/004_protect_workout_history.sql',
  'supabase/migrations/005_secure_workspace_membership.sql',
  'tests/sql/pre_006_preservation_fixture.sql',
  'supabase/migrations/006_trusted_workspace_timezone.sql',
  'tests/sql/post_006_preservation_check.sql',
  'tests/sql/workspace_membership_disposable.sql',
  'tests/sql/workout_security_disposable.sql'
)
foreach ($file in $files) {
  docker cp (Join-Path $root $file) "${cid}:/tmp/"
  if ($LASTEXITCODE -ne 0) { throw "Copy failed: $file" }
}
```

## Run only after separate authorization

All commands below target the captured local container ID and its Unix socket. They apply migrations only inside that disposable container. Do not run them against FITTRACK or FITTRACK-TEST. Stop at the first error.

```powershell
$label = (docker inspect --format '{{index .Config.Labels "fittrack.disposable.security-review"}}' $cid).Trim()
$network = (docker inspect --format '{{.HostConfig.NetworkMode}}' $cid).Trim()
if ($cid -notmatch '^[0-9a-f]{64}$' -or $label -ne 'true' -or $network -ne 'none') {
  throw 'Not the expected disposable container'
}
$steps = @(
  'disposable_postgres_bootstrap.sql',
  '001_initial_schema.sql',
  '002_workout_import.sql',
  '003_workout_cloud_sync.sql',
  '004_protect_workout_history.sql',
  '005_secure_workspace_membership.sql',
  'pre_006_preservation_fixture.sql',
  '006_trusted_workspace_timezone.sql',
  'post_006_preservation_check.sql',
  'workspace_membership_disposable.sql',
  'workout_security_disposable.sql'
)
foreach ($step in $steps) {
  docker exec $cid psql -X -v ON_ERROR_STOP=1 -h /var/run/postgresql -U postgres -d fittrack_disposable -f "/tmp/$step"
  if ($LASTEXITCODE -ne 0) { throw "Stopped at $step" }
}
```

The pre-006 fixture commits synthetic rows in the container. The post-006 check compares the complete workspace and related rows, including the original UTC timezone, version, invitation, receipt and nullable completion timestamp. Both test files use transactions rolled back after assertions. Expected outcomes are successful psql exit codes and notices from the combined checks. Inspect any error before proceeding.

## Coverage

- Workspace bootstrap, direct membership denial, wrong-email acceptance denial, legitimate acceptance and revocation.
- Authenticated timezone/version write denial, new workspace default, invalid timezone rejection, trusted timezone changes and version changes.
- Plan and session version triggers, integral JSON numbers, stale writes and stale recreation rejection.
- Historical and completed-session edit/reset rejection, snapshot and completion preservation, outsider denial.
- The existing membership test additionally exercises invitation reuse and revocation.

For additional integration coverage, use a separately provisioned disposable local Supabase stack with real Auth and two independent sessions. Test concurrent membership removal, lock ordering, real JWT role switching and the owner-only import RPC with synthetic data. This single-session PostgreSQL harness cannot prove concurrency or managed-service compatibility.

## Cleanup

Confirm the ID and label before deleting the container. This removes only the explicitly created disposable container and its anonymous database volume. Keep the image if needed.

```powershell
$label = (docker inspect --format '{{index .Config.Labels "fittrack.disposable.security-review"}}' $cid).Trim()
if ($cid -notmatch '^[0-9a-f]{64}$' -or $label -ne 'true') { throw 'Unexpected container' }
docker rm -f -v $cid
if ($LASTEXITCODE -ne 0) { throw 'Cleanup failed' }
Remove-Variable cid
```