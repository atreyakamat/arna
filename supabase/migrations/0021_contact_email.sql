-- 0021: an optional contact email per person, used later for "forgot password" emails.
-- Management can set it with the other work details; a person can add or change their own through
-- set_my_contact_email (they cannot edit anything else in employee_details).

alter table public.employee_details
  add column contact_email text
  check (contact_email is null or (char_length(contact_email) <= 120 and contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'));

create or replace function public.set_my_contact_email(p_email text) returns text
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  clean text := nullif(lower(trim(coalesce(p_email, ''))), '');
begin
  if me is null or not public.is_ready() then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if clean is not null and (char_length(clean) > 120 or clean !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;
  insert into public.employee_details(employee_id, contact_email) values (me, clean)
  on conflict (employee_id) do update set contact_email = excluded.contact_email;
  return clean;
end $$;
revoke all on function public.set_my_contact_email(text) from public, anon;
grant execute on function public.set_my_contact_email(text) to authenticated;
