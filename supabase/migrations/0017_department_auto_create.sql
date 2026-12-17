-- 0016 made employee_details.department a foreign key. The web app already deployed still sends free text
-- ("Accounts"), which the key rejected. A schema change must never break the release that is already out:
-- saving a work detail with a new department name now creates that department. The apps still offer a pick list.
create or replace function public.ensure_department() returns trigger language plpgsql security definer set search_path = '' as
$$
begin
  if new.department is not null then
    new.department := btrim(new.department);
    if new.department = '' then
      new.department := null;
    else
      -- reuse the stored spelling if it only differs by letter case
      select name into new.department from (
        select name from public.departments where lower(name) = lower(new.department)
        union all select new.department limit 1) d limit 1;
      insert into public.departments(name, created_by) values (new.department, public.current_profile_id()) on conflict do nothing;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.ensure_department() from public, anon, authenticated;
create trigger employee_details_department before insert or update of department on public.employee_details
  for each row execute function public.ensure_department();
