-- TEST PEOPLE to sign in with and play. For a throwaway database only.
-- NEVER run this on "Arna Workforce": it was staging when this was written and is the LIVE database since 25 Dec 2026.
-- It refuses to run unless you first say, in the same session:  set arna.allow_test_people = 'yes'; No passwords are set here:
-- set your own afterwards (Supabase SQL editor):
--   update auth.users set encrypted_password = extensions.crypt('YOUR-PASSWORD', extensions.gen_salt('bf', 10)), updated_at = now()
--    where email like '9190000002%@phone.arna.internal';
-- Everything is named "ZZ Test". To retire them, use Deactivate on the Employees page. Safe to run twice.
do $$
declare
  p record; uid uuid; pid uuid; mail text;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  office uuid; villa uuid; sh uuid; item uuid; d int;
begin
  if current_setting('arna.allow_test_people', true) is distinct from 'yes' then
    raise exception 'Test people are for a throwaway database only, never the live one. See the top of this file.';
  end if;
  if exists (select 1 from public.profiles where phone_e164 like '+9190000002%') then raise notice 'already there'; return; end if;
  insert into public.workplaces(name, address, latitude, longitude, geofence_radius_m, grace_minutes, kind)
    values ('ZZ Test Office', 'Move the pin to where you are testing', 15.5937, 73.8081, 100, 10, 'office') returning id into office;
  insert into public.workplaces(name, address, latitude, longitude, geofence_radius_m, grace_minutes, kind)
    values ('ZZ Test Villa', 'Move the pin to where you are testing', 15.6200, 73.7600, 100, 10, 'property') returning id into villa;
  insert into public.shifts(name, start_time, end_time, grace_minutes, break_minutes)
    values ('ZZ Test day shift', '09:00', '18:00', 10, 60) returning id into sh;
  for p in select * from (values
      ('201','ZZ Test Manager','super_user',false), ('202','ZZ Test Priya','employee',false), ('203','ZZ Test Rahul','employee',false),
      ('204','ZZ Test Sunita (villa)','employee',false), ('205','ZZ Test Manu (flexible)','employee',false),
      ('206','ZZ Test Newbie','employee',true)) v(n, full_name, role, change)
  loop
    uid := gen_random_uuid(); mail := '919000000' || p.n || '@phone.arna.internal';
    insert into auth.users(instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data,
        raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
      values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', mail, '', now(),
        '{"provider":"email","providers":["email"],"arna_provisioned":true}', '{}', now(), now(), '', '', '', '');
    insert into auth.identities(provider_id, user_id, identity_data, provider, created_at, updated_at)
      values (uid::text, uid, jsonb_build_object('sub', uid::text, 'email', mail, 'email_verified', true), 'email', now(), now());
    insert into public.profiles(auth_user_id, phone_e164, full_name, role, must_change_password)
      values (uid, '+919000000' || p.n, p.full_name, p.role::public.app_role, p.change) returning id into pid;
    continue when p.role <> 'employee';
    insert into public.employee_workplaces(employee_id, workplace_id) values (pid, case when p.n = '204' then villa else office end);
    update public.employee_details set employee_code = 'ZZ-' || p.n, job_title = 'Test person', joined_on = today,
      schedule_mode = case when p.n = '205' then 'flexible' else 'fixed' end where employee_id = pid;
    if p.n <> '205' then
      for d in 0..6 loop
        insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from) values (pid, d, sh, today);
      end loop;
    end if;
    if p.n in ('202', '203') then insert into public.property_managers(workplace_id, employee_id) values (villa, pid); end if;
    if p.n = '202' then
      insert into public.pay_rates(employee_id, basis, amount_paise, effective_from, set_by)
        select pid, 'monthly', 3000000, today, a.id from public.profiles a where a.role = 'admin' limit 1;
    end if;
  end loop;
  for p in select * from (values ('ZZ Test: open the office', '{"kind":"daily"}', true),
      ('ZZ Test: monthly P&L', '{"kind":"monthly","day":27}', true),
      ('ZZ Test: bank visit (as required)', '{"kind":"as_required"}', false)) v(title, rule, required)
  loop
    insert into public.checklist_items(title, recurrence_rule, is_required, status) values (p.title, p.rule::jsonb, p.required, 'active') returning id into item;
    continue when p.rule like '%as_required%';
    insert into public.checklist_assignments(item_id, employee_id, starts_on)
      select item, id, today from public.profiles where phone_e164 in ('+919000000202', '+919000000203', '+919000000205');
  end loop;
end $$;
