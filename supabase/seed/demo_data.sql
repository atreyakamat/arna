-- DEMO DATA for a walk-through (Admin and Super User views). Staging only, never production.
-- Run with the service role (Supabase SQL editor). Safe to run again: it removes its own earlier demo rows first.
-- Take it all away with supabase/seed/demo_cleanup.sql. Real data is never touched: every demo row is found by
--   phone +91 90000 01NN (NN 01-12) · employee code DEMO-NN · names starting "Demo:" · checklist items "Demo: ...".
-- Demo people are invented. They have no password and no email, so nobody can sign in as them: view only.
-- Needs migration 0052 (schedule mode). Covers the previous month up to yesterday, plus a "now" for today.

begin;

-- start clean (same as demo_cleanup.sql, so running twice is fine)
-- Removes every demo row. Attendance and checklist history are
-- append-only by design, so this switches those guards off for this transaction only (replica role). It deletes ONLY
-- rows that belong to the demo people or carry the "Demo:" names.
set local session_replication_role = replica;
do $$
declare ids uuid[]; auths uuid[];
begin
  select coalesce(array_agg(auth_user_id), '{}') into auths from public.profiles where phone_e164 ~ '^\+9190000001(0[1-9]|1[0-2])$';
  select coalesce(array_agg(id), '{}') into ids from public.profiles where phone_e164 ~ '^\+9190000001(0[1-9]|1[0-2])$';
  delete from public.notifications where entity_id in (select id from public.attendance_events where employee_id = any(ids));
  delete from public.notifications where recipient_id = any(ids);
  delete from public.checkout_exceptions where attendance_event_id in (select id from public.attendance_events where employee_id = any(ids));
  delete from public.attendance_events where employee_id = any(ids);
  delete from public.checklist_completions where occurrence_id in (select id from public.checklist_occurrences where employee_id = any(ids));
  delete from public.checklist_occurrences where employee_id = any(ids);
  delete from public.checklist_assignments where employee_id = any(ids);
  delete from public.checklist_items where title like 'Demo: %' and not exists (select 1 from public.checklist_assignments a where a.item_id = checklist_items.id);
  delete from public.schedule_overrides where employee_id = any(ids);
  delete from public.leave_requests where employee_id = any(ids);
  delete from public.employee_schedules where employee_id = any(ids);
  delete from public.employee_workplaces where employee_id = any(ids);
  delete from public.audit_logs where entity_id = any(ids) or actor_id = any(ids);
  delete from public.employee_details where employee_id = any(ids);
  delete from public.profiles where id = any(ids);
  delete from auth.users where id = any(auths);
  delete from public.shifts where name like 'Demo: %' and not exists (select 1 from public.employee_schedules s where s.shift_id = shifts.id);
  delete from public.workplaces where name like 'Demo: %' and not exists (select 1 from public.employee_workplaces w where w.workplace_id = workplaces.id);
end $$;
set local session_replication_role = origin;

do $$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  from_d date := (date_trunc('month', (now() at time zone 'Asia/Kolkata')::date) - interval '1 month')::date;
  now_ist time := (now() at time zone 'Asia/Kolkata')::time;
  wp1 uuid := gen_random_uuid(); wp2 uuid := gen_random_uuid();
  sh uuid := gen_random_uuid();
  names text[] := array['Riya Naik','Sandeep Gaonkar','Maria Fernandes','Kiran Shetty','Pooja Desai','Joel D''Souza',
                        'Anita Kamat','Rohan Prabhu','Farah Shaikh','Vikram Borkar','Tanvi Parab','Dev Salgaonkar'];
  titles text[] := array['Accounts executive','Front desk','Housekeeping lead','Store keeper','Admin assistant','Kitchen supervisor',
                         'Reservations manager','Property manager','Reservations','Operations manager','Reservations','Guest relations manager'];
  depts text[]  := array['Accounts','Front office','Housekeeping','Stores','Admin','Kitchen','Reservations','Operations','Reservations','Operations','Reservations','Front office'];
  flex  boolean[] := array[false,false,false,false,false,false,true,true,true,true,false,false];  -- 7-10 flexible, the rest fixed
  i int; d date; r int; ev_in timestamptz; ev_out timestamptz; late boolean;
  emp uuid; auth_id uuid; wp uuid; lv uuid; item uuid; asg uuid; occ uuid;
  tin time; tout time; joined date;
begin
  insert into public.workplaces(id, name, address, latitude, longitude, geofence_radius_m, is_active, grace_minutes)
    values (wp1, 'Demo: Morjim office', 'Demo address, Morjim', 15.6290, 73.7360, 150, true, 10),
           (wp2, 'Demo: Siolim villa',  'Demo address, Siolim', 15.6160, 73.7660, 150, true, 10);
  insert into public.shifts(id, name, start_time, end_time, grace_minutes, break_minutes, is_active)
    values (sh, 'Demo: day shift', '09:00', '18:00', 10, 60, true);

  -- a few demo checklist items
  insert into public.checklist_items(title, instructions, recurrence_rule, is_required, status) values
    ('Demo: Open the office', 'Unlock, lights on, check the front desk.', '{"kind":"daily"}', false, 'active'),
    ('Demo: Update the day book', 'Enter yesterday''s cash receipts and payments.', '{"kind":"daily"}', false, 'active'),
    ('Demo: Weekly stock count', 'Count and record store stock.', '{"kind":"weekly","day":1}', false, 'active');

  for i in 1..12 loop
    emp := gen_random_uuid(); auth_id := gen_random_uuid();
    wp := case when i % 2 = 0 then wp2 else wp1 end;
    joined := from_d - (i * 11);
    -- no password, no email: nobody can sign in. arna_provisioned lets the sign-up guard allow the row.
    insert into auth.users(id, raw_app_meta_data) values (auth_id, '{"arna_provisioned":true}');
    insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password)
      values (emp, auth_id, '+9190000001' || lpad(i::text, 2, '0'), names[i], 'employee', false);
    update public.employee_details
       set employee_code = 'DEMO-' || lpad(i::text, 2, '0'), job_title = titles[i], department = depts[i], joined_on = joined,
           schedule_mode = case when flex[i] then 'flexible' else 'fixed' end
     where employee_id = emp;
    insert into public.employee_workplaces(employee_id, workplace_id) values (emp, wp);

    if not flex[i] then
      insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from)
        select emp, w, sh, from_d - 7 from generate_series(1, 6) w;   -- Monday to Saturday
      -- two checklist items each; some of them done
      for item in select id from public.checklist_items where title in ('Demo: Open the office', 'Demo: Update the day book') loop
        insert into public.checklist_assignments(item_id, employee_id, starts_on, is_active) values (item, emp, from_d, true);
      end loop;
    end if;

    -- one approved leave for every third person: two working days in the previous fortnight (the first one unpaid)
    if i % 3 = 0 then
      insert into public.leave_requests(employee_id, start_date, end_date, reason, status, leave_type, paid_days, unpaid_days, decided_at)
        values (emp, from_d + 9 + i, from_d + 10 + i, 'Demo: family function', 'approved', 'casual', 1, 1, now()) returning id into lv;
      insert into public.schedule_overrides(employee_id, override_date, is_off, leave_request_id, leave_paid)
        select emp, x::date, true, lv, (x::date <> from_d + 9 + i) from generate_series((from_d + 9 + i)::timestamp, (from_d + 10 + i)::timestamp, interval '1 day') x
         where extract(dow from x) <> 0;
    end if;

    -- attendance, one day at a time, up to yesterday
    for d in select x::date from generate_series(greatest(from_d, joined), today - 1, interval '1 day') x loop
      if extract(dow from d) = 0 and not flex[i] then continue; end if;                 -- fixed people rest on Sunday
      if exists (select 1 from public.schedule_overrides o where o.employee_id = emp and o.override_date = d and o.is_off) then continue; end if;
      r := abs(hashtext(emp::text || d::text)) % 100;
      late := false;
      if flex[i] then
        if r < 30 or extract(dow from d) = 0 then continue; end if;                     -- flexible: some days not worked, nothing "absent"
        tin := time '10:00' + make_interval(mins => (r * 2) % 120);                     -- 10:00 - 12:00
        tout := tin + make_interval(mins => 420 + (r * 3) % 180);                       -- 7 - 10 hours later
      elsif r < 6 then continue;                                                        -- absent
      elsif r < 14 then tin := time '09:25' + make_interval(mins => r % 25); tout := time '18:05'; late := true;   -- late
      elsif r < 20 then tin := time '09:02'; tout := time '12:55';                      -- half day
      else tin := time '08:48' + make_interval(mins => r % 18); tout := time '18:00' + make_interval(mins => r % 20); end if;  -- on time
      ev_in  := (d + tin)  at time zone 'Asia/Kolkata';
      ev_out := (d + tout) at time zone 'Asia/Kolkata';
      insert into public.attendance_events(employee_id, workplace_id, event_type, occurred_at, latitude, longitude, location_accuracy_m,
          distance_from_workplace_m, verification, idempotency_key, ist_date, is_late, shift_id, shift_start, shift_end, shift_grace_minutes)
        select emp, wp, e.t::public.attendance_event_type, e.at, 15.629, 73.736, 12, 20 + r % 60, 'verified',
               'demo-' || emp || '-' || d || '-' || e.t, d, e.t = 'check_in' and late,
               case when flex[i] then null else sh end, case when flex[i] then null else time '09:00' end,
               case when flex[i] then null else time '18:00' end, case when flex[i] then null else 10 end
          from (values ('check_in', ev_in), ('check_out', ev_out)) e(t, at);
      if not flex[i] then
        -- checklist: most are done, a few missed
        insert into public.checklist_occurrences(assignment_id, item_id, employee_id, scheduled_date, title_snapshot, required_snapshot, status, completed_at, completed_by)
          select a.id, a.item_id, emp, d, c.title, false,
                 case when (r + c.n) % 11 = 0 then 'pending' else 'completed' end,
                 case when (r + c.n) % 11 = 0 then null else ev_in + interval '40 minutes' end,
                 case when (r + c.n) % 11 = 0 then null else emp end
            from public.checklist_assignments a join (select id, title, row_number() over (order by title) n from public.checklist_items where title like 'Demo: %') c on c.id = a.item_id
           where a.employee_id = emp and a.is_active;
      end if;
    end loop;

    -- today: some fixed people are already in, some flexible people are in, some not yet
    if i not in (5, 6, 12) and (case when flex[i] then i in (7, 9) else true end) then
      tin := case when i in (2, 4) then time '09:35' else time '08:55' + make_interval(mins => i) end;
      if tin < now_ist then
        insert into public.attendance_events(employee_id, workplace_id, event_type, occurred_at, latitude, longitude, location_accuracy_m,
            distance_from_workplace_m, verification, idempotency_key, ist_date, is_late, shift_id, shift_start, shift_end, shift_grace_minutes)
          values (emp, wp, 'check_in', (today + tin) at time zone 'Asia/Kolkata', 15.629, 73.736, 12, 30, 'verified',
                  'demo-' || emp || '-' || today || '-check_in', today, (not flex[i]) and tin > time '09:10',
                  case when flex[i] then null else sh end, case when flex[i] then null else time '09:00' end,
                  case when flex[i] then null else time '18:00' end, case when flex[i] then null else 10 end);
      end if;
    end if;
  end loop;

  -- the demo rows above must not buzz the real Admin and Super Users: drop the notifications the check-ins created
  delete from public.notifications n using public.attendance_events a
   where n.entity_id = a.id and a.idempotency_key like 'demo-%';
end $$;

commit;
