-- 0080: a check-out reminder reaches the phone even after the shift window has closed; other messages still wait.
\ir fixtures.sql
-- b3 is off today, so nothing is inside a work window for them
insert into public.schedule_overrides(employee_id, override_date, is_off)
values ('00000000-0000-0000-0000-0000000000b3', (now() at time zone 'Asia/Kolkata')::date, true)
on conflict do nothing;
update public.notifications set sent_at = now() where sent_at is null;
insert into public.notifications(recipient_id, title, body, kind, idempotency_key, created_at) values
  ('00000000-0000-0000-0000-0000000000b3', 'Please check your tasks and check out', 'x', 'shift_end', 'rp-new', now()),
  ('00000000-0000-0000-0000-0000000000b3', 'Your shift is ending', 'x', 'shift_end', 'rp-old', now() - interval '2 hours'),
  ('00000000-0000-0000-0000-0000000000b3', 'Something else', 'x', 'general', 'rp-other', now());
select count(*) from public.claim_push_batch();
select test.check('RP1 a fresh check-out reminder is pushed outside the shift window',
  (select sent_at is not null from public.notifications where idempotency_key = 'rp-new'));
select test.check('RP2 an old reminder that was held back is not sent late',
  (select sent_at is null from public.notifications where idempotency_key = 'rp-old'));
select test.check('RP3 other messages still wait for work hours',
  (select sent_at is null from public.notifications where idempotency_key = 'rp-other'));
