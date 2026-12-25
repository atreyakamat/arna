-- 0064: pushes leave when the notification is created, never twice, and failed sends are tried again.
-- pg_net is imitated, so nothing leaves the database. Rolled back. Run by scripts/db.sh test.
\ir fixtures.sql
\ir ../dev/fake_pg_net.sql

set local session_replication_role = replica;
delete from public.notifications;
delete from public.attendance_events;
set local session_replication_role = origin;

create function test.token(n int) returns text language sql as $$ select 'ExponentPushToken[' || lpad(n::text, 16, 'x') || ']' $$;
create function test.note(who uuid, k text) returns void language sql as $$
  insert into public.notifications(recipient_id, title, body, kind, idempotency_key) values (who, k, 'before', 'general', 'push-' || k) $$;
-- what a commit does: the deferred trigger runs
create function test.commit() returns void language plpgsql as $$
begin set constraints public.notifications_push immediate; set constraints public.notifications_push deferred; end $$;
create function test.sent(k text) returns bigint language sql as $$
  select count(*) from net.http_request_queue q, jsonb_array_elements(q.body) m where q.url like '%/push/send' and m ->> 'title' = k $$;
create function test.state(k text) returns text language sql as $$
  select string_agg(s.state, ',' order by s.id) from public.push_sends s join public.notifications n on n.id = s.notification_id where n.title = k $$;
create function test.answer(k text, code int, body text) returns void language sql as $$
  insert into net._http_response(id, status_code, content, error_msg)
  select distinct s.request_id, code, answer.body, case when code is null then 'timed out' end
    from public.push_sends s join public.notifications n on n.id = s.notification_id where n.title = k $$;
create function test.due() returns void language sql as $$ update public.push_sends set next_at = now() where state in ('queued', 'accepted') $$;

insert into public.push_tokens(token, profile_id, platform, updated_at) values
  (test.token(1), '00000000-0000-0000-0000-0000000000b1', 'android', now() - interval '1 day'),
  (test.token(2), '00000000-0000-0000-0000-0000000000b2', 'android', now() - interval '1 day'),
  (test.token(3), '00000000-0000-0000-0000-0000000000b2', 'android', now() - interval '1 day'),
  (test.token(4), '00000000-0000-0000-0000-0000000000b4', 'android', now() - interval '1 day');

-- ---------- right away ----------
select test.note('00000000-0000-0000-0000-0000000000b1', 'now');
update public.notifications set body = 'after' where title = 'now';
select test.check('P64-1 nothing is sent before the work is saved', test.sent('now') = 0);
select test.commit();
select test.check('P64-2 it is sent on saving, without the minute job, with the final words',
  test.sent('now') = 1 and (select body -> 0 ->> 'body' = 'after' from net.http_request_queue));
select test.check('P64-3 high priority, on the channel every phone has, with a tag of its own',
  (select body -> 0 ->> 'priority' = 'high' and body -> 0 ->> 'channelId' = 'attendance'
          and body -> 0 ->> 'tag' = (select id::text from public.notifications where title = 'now') from net.http_request_queue));
select public.dispatch_pending_push(); select public.dispatch_pending_push(); select public.settle_push();
select test.check('P64-4 the minute job does not send it again', test.sent('now') = 1);
select test.note('00000000-0000-0000-0000-0000000000b2', 'two phones'); select test.commit();
select test.check('P64-5 a person with two phones gets it once on each', test.sent('two phones') = 2);

-- ---------- the work-hours rule stays ----------
insert into public.shifts(id, name, start_time, end_time) values ('00000000-0000-0000-0000-000000006401', 'All day', '00:00', '23:59');
insert into public.schedule_overrides(employee_id, override_date, is_off) values ('00000000-0000-0000-0000-0000000000b4', (now() at time zone 'Asia/Kolkata')::date, true)
  on conflict (employee_id, override_date) do update set is_off = true, shift_id = null;
select test.note('00000000-0000-0000-0000-0000000000b4', 'day off'); select test.commit(); select public.dispatch_pending_push();
select test.check('P64-6 outside their hours an employee''s push is still held', test.sent('day off') = 0
  and (select sent_at is null from public.notifications where title = 'day off'));
update public.schedule_overrides set is_off = false, shift_id = '00000000-0000-0000-0000-000000006401' where employee_id = '00000000-0000-0000-0000-0000000000b4';
select public.dispatch_pending_push();
select test.check('P64-7 and the minute job releases it when their hours start', test.sent('day off') = 1);

-- ---------- many at once ----------
insert into public.notifications(recipient_id, title, body, kind, idempotency_key)
  select '00000000-0000-0000-0000-0000000000b2', 'crowd', 'x', 'general', 'crowd-' || i from generate_series(1, 230) i;
select test.commit();
select test.check('P64-8 230 notices for two phones: 460 messages, each once', test.sent('crowd') = 460
  and (select count(*) = 460 from (select distinct m ->> 'to', m ->> 'tag' from net.http_request_queue q, jsonb_array_elements(q.body) m where m ->> 'title' = 'crowd') x));
select test.check('P64-9 never more than 100 messages in one request', (select max(jsonb_array_length(body)) <= 100 from net.http_request_queue));

-- ---------- failures ----------
select test.note('00000000-0000-0000-0000-0000000000b1', 'expo down'); select test.commit();
select test.answer('expo down', 503, 'unavailable'); select public.settle_push(); select public.post_push_queue();
select test.check('P64-10 Expo is down: queued again, but not in the same minute', test.state('expo down') = 'queued' and test.sent('expo down') = 1);
select test.due(); select public.dispatch_pending_push();
select test.check('P64-11 ...and sent again when its time comes', test.sent('expo down') = 2);
select test.answer('expo down', 200, '{"data":[{"status":"ok","id":"r-1"}]}'); select public.settle_push();
select test.check('P64-12 ...accepted this time', test.state('expo down') = 'accepted');
select test.due(); select public.settle_push();
select test.check('P64-13 its receipt is asked for', (select body -> 'ids' ? 'r-1' from net.http_request_queue where url like '%getReceipts' order by id desc limit 1));
select test.answer('expo down', 200, '{"data":{"r-1":{"status":"ok"}}}'); select public.settle_push();
select test.check('P64-14 delivered: finished', test.state('expo down') = 'done');

select test.note('00000000-0000-0000-0000-0000000000b1', 'always down'); select test.commit();
do $$ begin for i in 1..8 loop
  perform test.answer('always down', null, null); perform public.settle_push(); perform test.due(); perform public.dispatch_pending_push();
end loop; end $$;
select test.check('P64-15 a send that keeps failing is given up after 5 tries', test.state('always down') = 'failed' and test.sent('always down') = 5);

select test.note('00000000-0000-0000-0000-0000000000b1', 'silent'); select test.commit();
update public.push_sends set next_at = now() where state = 'sending'; select public.settle_push();
select test.check('P64-16 no answer at all: tried again', test.state('silent') = 'queued');

select test.note('00000000-0000-0000-0000-0000000000b1', 'refused'); select test.commit();
select test.answer('refused', 400, '{"errors":[]}'); select public.settle_push();
select test.check('P64-17 a request Expo refuses is not repeated', test.state('refused') = 'failed');

select test.note('00000000-0000-0000-0000-0000000000b1', 'garbage'); select test.commit();
select test.answer('garbage', 200, '<html>'); select public.settle_push();
select test.check('P64-18 an answer that is not JSON does not stop the job', test.state('garbage') = 'queued');

set local net.broken = 'on';
select test.note('00000000-0000-0000-0000-0000000000b1', 'net down'); select test.commit();
select test.check('P64-19 the sender itself is broken: the notice is still saved and waits for a retry',
  exists (select 1 from public.notifications where title = 'net down') and test.state('net down') = 'queued');
set local net.broken = 'off';
select test.due(); select public.dispatch_pending_push();
select test.check('P64-20 ...and goes out once it works', test.sent('net down') = 1);

-- one bad phone in a request does not affect the other
select test.note('00000000-0000-0000-0000-0000000000b2', 'old phone'); select test.commit();
select test.answer('old phone', 200, '{"data":[{"status":"error","message":"gone","details":{"error":"DeviceNotRegistered"}},{"status":"ok","id":"r-2"}]}');
select public.settle_push();
select test.check('P64-21 a phone without the app is forgotten, the other phone is not', test.state('old phone') = 'failed,accepted'
  and (select count(*) = 1 from public.push_tokens where profile_id = '00000000-0000-0000-0000-0000000000b2'));

-- a phone that changed hands while a retry was waiting
select test.note('00000000-0000-0000-0000-0000000000b1', 'handed over'); select test.commit();
select test.answer('handed over', 503, ''); select public.settle_push();
update public.push_tokens set profile_id = '00000000-0000-0000-0000-0000000000b4' where token = test.token(1);
select test.due(); select public.dispatch_pending_push();
select test.check('P64-22 a retry never reaches the next person on the same phone', test.sent('handed over') = 1 and test.state('handed over') = 'failed');

-- ---------- who may use it ----------
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.fails('P64-23 the send list is not readable through the API', 'select * from public.push_sends', '42501');
select test.fails('P64-24 nobody signed in can start a send', 'select public.dispatch_pending_push()', '42501');
select test.fails('P64-25 nor read the answers', 'select public.settle_push()', '42501');
select test.logout();

\echo ALL PUSH TESTS PASSED
rollback;
