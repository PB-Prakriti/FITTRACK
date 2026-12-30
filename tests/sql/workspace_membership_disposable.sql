-- OPTIONAL integration test. Run only after review on a disposable LOCAL
-- Supabase database with migrations installed and a trusted admin connection.
-- Creates synthetic fixtures inside a transaction and rolls them back.
-- Never run against FITTRACK-TEST or production. This file is not run by node --test.
begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  v_workspace_id uuid := gen_random_uuid();
  member_email text := 'member-' || gen_random_uuid()::text || '@example.test';
  outsider_email text := 'outsider-' || gen_random_uuid()::text || '@example.test';
  invitation_id uuid;
  token text;
begin
  insert into auth.users(id, email, email_confirmed_at) values
    (owner_id, 'owner-' || owner_id::text || '@example.test', now()),
    (member_id, member_email, now()), (outsider_id, outsider_email, now());

  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub',owner_id,'role','authenticated')::text, true);
  insert into public.workspaces(id, name, owner_id) values (v_workspace_id, 'Disposable membership test', owner_id);
  if not exists (select 1 from public.workspace_members m
    where m.workspace_id = v_workspace_id and m.user_id = owner_id and m.role = 'owner') then
    raise exception 'Owner bootstrap failed';
  end if;
  begin
    insert into public.workspace_members(workspace_id,user_id,role,created_by)
      values (v_workspace_id,member_id,'member',owner_id);
    raise exception 'Direct membership insertion unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;

  select x.invitation_id, x.invitation_token into invitation_id, token
    from public.create_workspace_invitation(v_workspace_id, member_email, 7) x;
  perform set_config('request.jwt.claim.sub', outsider_id::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub',outsider_id,'role','authenticated')::text, true);
  if exists (select 1 from public.workspaces w where w.id = v_workspace_id) then
    raise exception 'Outsider could read the workspace';
  end if;
  begin
    perform public.accept_workspace_invitation(token);
    raise exception 'Wrong email unexpectedly accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.revoke_workspace_invitation(invitation_id);
    raise exception 'Outsider unexpectedly revoked an invitation';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', member_id::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub',member_id,'role','authenticated')::text, true);
  if public.accept_workspace_invitation(token) <> v_workspace_id then raise exception 'Acceptance failed'; end if;
  if not exists (select 1 from public.workspace_members m
    where m.workspace_id = v_workspace_id and m.user_id = member_id and m.role = 'member') then
    raise exception 'Accepted membership is not visible';
  end if;
  begin
    perform public.accept_workspace_invitation(token);
    raise exception 'Used invitation unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub',owner_id,'role','authenticated')::text, true);
  select x.invitation_id, x.invitation_token into invitation_id, token
    from public.create_workspace_invitation(v_workspace_id, outsider_email, 7) x;
  perform public.revoke_workspace_invitation(invitation_id);
  perform set_config('request.jwt.claim.sub', outsider_id::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub',outsider_id,'role','authenticated')::text, true);
  begin
    perform public.accept_workspace_invitation(token);
    raise exception 'Revoked invitation unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
  execute 'reset role';
end;
$test$;
rollback;
