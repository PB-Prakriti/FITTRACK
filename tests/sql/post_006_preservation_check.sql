-- LOCAL DISPOSABLE POSTGRESQL ONLY. Run as postgres immediately after 006.
-- Compares complete synthetic rows, including timezone, version and null timestamps.
begin;
do $check$
declare f record;
begin
  if (select count(*) from test_audit.fixture) <> 1 then
    raise exception 'Expected exactly one pre-006 fixture';
  end if;
  for f in select * from test_audit.fixture loop
    if f.before_state is distinct from test_audit.snapshot(f.workspace_id) then
      raise exception 'Migration 006 changed the synthetic workspace or related rows';
    end if;
    if f.before_state->'workspace'->>'workout_schedule_timezone' is distinct from 'UTC' then
      raise exception 'Expected pre-existing UTC timezone';
    end if;
  end loop;
  raise notice 'Pre-006 fixture preserved.';
end;
$check$;
rollback;