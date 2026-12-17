-- 0008's guard ran BEFORE INSERT, but Auth (GoTrue) inserts the user row first and only then writes app_metadata
-- (in the same transaction). So the guard rejected the accounts that provision-user creates, and "Add employee"
-- failed with "Could not create the account" (Auth log: "accounts are created by an administrator only").
--
-- Fix: check the FINAL row at commit instead. A deferred constraint trigger re-reads the user once the whole
-- transaction (insert + app_metadata update) is done, so the rule is unchanged: no arna_provisioned marker = rejected.
drop trigger if exists guard_new_auth_user on auth.users;

create or replace function public.guard_new_auth_user() returns trigger language plpgsql security definer set search_path = '' as
$$
declare marker text;
begin
  select raw_app_meta_data ->> 'arna_provisioned' into marker from auth.users where id = new.id;
  if not found then
    return null; -- row was removed again in the same transaction
  end if;
  if exists (select 1 from public.profiles where role = 'admin') and coalesce(marker, '') <> 'true' then
    raise exception 'accounts are created by an administrator only' using errcode = '42501';
  end if;
  return null;
end $$;
revoke all on function public.guard_new_auth_user() from public, anon, authenticated;

create constraint trigger guard_new_auth_user after insert on auth.users
  deferrable initially deferred for each row execute function public.guard_new_auth_user();
