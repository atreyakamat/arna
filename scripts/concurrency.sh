#!/usr/bin/env bash
# Real-concurrency test for record_attendance against the local scratch Postgres (many parallel sessions,
# real commits; the SQL suite runs in one transaction so it cannot prove this). Wipes the local DB first.
#   scripts/concurrency.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB="$ROOT/scripts/db.sh"
N="${N:-20}"
"$DB" reset >/dev/null
q() { "$DB" psql -At -v ON_ERROR_STOP=1 "$@"; }

q -c "
insert into auth.users(id,email) select ('00000000-0000-0000-0000-0000000001'||lpad(i::text,2,'0'))::uuid, 'c'||i||'@t' from generate_series(1,$N) i;
insert into public.profiles(id,auth_user_id,phone_e164,full_name,role,must_change_password,is_active)
  select ('00000000-0000-0000-0000-0000000002'||lpad(i::text,2,'0'))::uuid, ('00000000-0000-0000-0000-0000000001'||lpad(i::text,2,'0'))::uuid,
         '+9190000100'||lpad(i::text,2,'0'), 'Emp '||i, 'employee', false, true from generate_series(1,$N) i;
insert into public.workplaces(id,name,latitude,longitude) values ('00000000-0000-0000-0000-0000000000c1','W1',15.5,73.8);
insert into public.employee_workplaces(employee_id,workplace_id)
  select ('00000000-0000-0000-0000-0000000002'||lpad(i::text,2,'0'))::uuid, '00000000-0000-0000-0000-0000000000c1' from generate_series(1,$N) i;" >/dev/null

# an Admin with two phones, so every check-in makes a push; pg_net is imitated and nothing leaves the database
trap '"$DB" psql -q -c "drop schema if exists net cascade" >/dev/null 2>&1' EXIT
q -c "drop schema if exists net cascade" >/dev/null 2>&1
q -f "$ROOT/supabase/dev/fake_pg_net.sql" >/dev/null
q -c "
set session_replication_role = replica; -- the sign-up guard only lets the app create accounts
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000003a1','admin@t');
insert into public.profiles(id,auth_user_id,phone_e164,full_name,role,must_change_password,is_active)
  values ('00000000-0000-0000-0000-0000000003b1','00000000-0000-0000-0000-0000000003a1','+919000019999','Boss','admin',false,true);
insert into public.push_tokens(token,profile_id,platform) values
  ('ExponentPushToken[bossphone00001]','00000000-0000-0000-0000-0000000003b1','android'),
  ('ExponentPushToken[bossphone00002]','00000000-0000-0000-0000-0000000003b1','android');" >/dev/null

call() { # call <auth-id-suffix> <key>
  local uid="00000000-0000-0000-0000-0000000001$1"
  "$DB" psql -At -c "set role authenticated; select set_config('request.jwt.claims','{\"sub\":\"$uid\",\"aal\":\"aal1\"}',false);
    select 'ok' from public.record_attendance('00000000-0000-0000-0000-0000000000c1','check_in','ok',15.5,73.8,5,null,'$2');" 2>&1 | tr '\n' ' '
  echo
}

fail=0
# 1. same employee, same idempotency key, N parallel retries -> exactly one row
for i in $(seq 1 "$N"); do call 01 "key-same-0001" & done > /tmp/conc1.out; wait
rows=$(q -c "select count(*) from public.attendance_events where employee_id='00000000-0000-0000-0000-000000000201'")
[ "$rows" = 1 ] && echo "ok - same key x$N -> 1 event" || { echo "FAILED - same key produced $rows events"; fail=1; }

# 2. same employee, N DIFFERENT keys at once -> still exactly one check_in for the day
for i in $(seq 1 "$N"); do call 02 "key-diff-$(printf %04d "$i")" & done > /tmp/conc2.out; wait
rows=$(q -c "select count(*) from public.attendance_events where employee_id='00000000-0000-0000-0000-000000000202' and event_type='check_in'")
[ "$rows" = 1 ] && echo "ok - $N distinct keys, one employee -> 1 check_in" || { echo "FAILED - $rows check_ins"; fail=1; }

# 3. N employees at once -> one check_in each, no cross-talk
for i in $(seq 3 "$N"); do call "$(printf %02d "$i")" "key-emp-$(printf %04d "$i")" & done > /tmp/conc3.out; wait
bad=$(q -c "select count(*) from (select employee_id from public.attendance_events where event_type='check_in' group by 1 having count(*)<>1) t")
tot=$(q -c "select count(distinct employee_id) from public.attendance_events")
[ "$bad" = 0 ] && [ "$tot" = "$N" ] && echo "ok - $N employees in parallel -> one check_in each" || { echo "FAILED - bad=$bad employees=$tot"; fail=1; }

# 4. integrity afterwards
dup=$(q -c "select count(*) from (select idempotency_key from public.attendance_events group by 1 having count(*)>1) t")
[ "$dup" = 0 ] && echo "ok - no duplicate idempotency keys" || { echo "FAILED - duplicate keys"; fail=1; }
# 5. pushes (0064): the check-ins above were sent as they were saved, by parallel sessions racing each other and the minute job
for i in $(seq 1 "$N"); do
  q -c "insert into public.notifications(recipient_id,title,body,kind,idempotency_key) select id,'race','x','general','race-$i-'||id from public.profiles where role='admin'" &
  q -c "select public.dispatch_pending_push()" >/dev/null &
done; wait
want=$(q -c "select count(*) * 2 from public.notifications")
sent=$(q -c "select count(*) from net.http_request_queue, jsonb_array_elements(body)")
uniq=$(q -c "select count(distinct (m->>'to')||(m->>'tag')) from net.http_request_queue, jsonb_array_elements(body) m")
left=$(q -c "select count(*) from public.notifications where sent_at is null")
[ "$sent" = "$want" ] && [ "$uniq" = "$want" ] && [ "$left" = 0 ] && [ "$want" -ge $((N * 4)) ] \
  && echo "ok - $want pushes from parallel sessions, each sent exactly once" || { echo "FAILED - want=$want sent=$sent unique=$uniq unsent=$left"; fail=1; }
# 6. a task an employee asked for (0083), approved by N manager sessions at once -> one task on their list, one notice
q -c "insert into public.own_task_requests(id,employee_id,title,recurrence_rule) values
  ('00000000-0000-0000-0000-0000000004a1','00000000-0000-0000-0000-000000000201','Race task','{\"kind\":\"daily\"}')" >/dev/null
for i in $(seq 1 "$N"); do
  "$DB" psql -At -c "set role authenticated; select set_config('request.jwt.claims','{\"sub\":\"00000000-0000-0000-0000-0000000003a1\",\"aal\":\"aal2\"}',false);
    select 'ok' from public.decide_own_task('00000000-0000-0000-0000-0000000004a1', true);" 2>&1 | tr '\n' ' ' &
done > /tmp/conc6.out; wait
made=$(q -c "select count(*) from public.checklist_items where title='Race task'")
told=$(q -c "select count(*) from public.notifications where kind='own_task_decision'")
[ "$made" = 1 ] && [ "$told" = 1 ] && echo "ok - $N approvals of one task at once -> 1 task, 1 notice" || { echo "FAILED - tasks=$made notices=$told"; fail=1; }
[ $fail = 0 ] && echo "ALL CONCURRENCY TESTS PASSED"
exit $fail
