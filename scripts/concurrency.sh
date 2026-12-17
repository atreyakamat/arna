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
[ $fail = 0 ] && echo "ALL CONCURRENCY TESTS PASSED"
exit $fail
