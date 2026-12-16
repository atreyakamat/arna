-- Defence in depth for "no public sign-up": a black-box probe found the dashboard sign-up setting was still on,
-- so anyone with the public key could create an Auth user. They could not do anything with it (no profile = no access),
-- but accounts must only come from provision-user. This trigger enforces that in the database, whatever the setting.
--
-- `raw_app_meta_data` can only be set by the service role (never by a public sign-up request), so the provision-user
-- function marks every account it creates with arna_provisioned = true. Bootstrap: until the first Admin profile exists,
-- the project owner may create that first user by hand in the dashboard.
create or replace function public.guard_new_auth_user() returns trigger language plpgsql security definer set search_path = '' as
$$
begin
  if exists (select 1 from public.profiles where role = 'admin')
     and coalesce(new.raw_app_meta_data ->> 'arna_provisioned', '') <> 'true' then
    raise exception 'accounts are created by an administrator only' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_new_auth_user() from public, anon, authenticated;

create trigger guard_new_auth_user before insert on auth.users for each row execute function public.guard_new_auth_user();
