-- 0077 (owner, 28 Dec 2026): the Admin can change a person's mobile number. The sign-in ID may now change, but only
-- to the number already on that account's profile, which only the server can edit. Nobody can choose their own.

create or replace function public.guard_login_id() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  if old.email like '%@phone.arna.internal' and new.email is distinct from old.email
     and not exists (select 1 from public.profiles p
                      where p.auth_user_id = new.id and new.email = replace(p.phone_e164, '+', '') || '@phone.arna.internal') then
    raise exception 'The sign-in ID cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;
