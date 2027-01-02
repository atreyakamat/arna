#!/usr/bin/env bash
# Isolated Postgres for development and RLS tests. NOT Supabase: it emulates only the pieces our
# migrations need (supabase/dev/bootstrap.sql). The local server listens on a Unix socket only,
# so nothing on the network can reach it.
#
#   scripts/db.sh start|stop|status|reset|psql|test
#   DATABASE_URL=postgresql://... scripts/db.sh test    # use an existing server instead (CI)
#
# `reset` wipes the public and auth schemas of the target. Never point DATABASE_URL at a real project.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
DIR="${ARNA_PG_DIR:-/var/tmp/arna-pg}"
PORT="${ARNA_PG_PORT:-54329}"
DB=arna

as_pg() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }

psql_target() {
  if [ -n "${DATABASE_URL:-}" ]; then psql -X -q "$DATABASE_URL" "$@"
  else as_pg "$PGBIN/psql" -X -q -h "$DIR" -p "$PORT" -U postgres -d "$DB" "$@"; fi
}

cmd_start() {
  [ -n "${DATABASE_URL:-}" ] && { echo "DATABASE_URL is set; nothing to start."; return; }
  if [ ! -d "$DIR/data" ]; then
    mkdir -p "$DIR"; [ "$(id -u)" = 0 ] && chown postgres:postgres "$DIR"
    as_pg "$PGBIN/initdb" -D "$DIR/data" -U postgres --auth=trust -E UTF8 >/dev/null
  fi
  if ! as_pg "$PGBIN/pg_ctl" -D "$DIR/data" status >/dev/null 2>&1; then
    as_pg "$PGBIN/pg_ctl" -D "$DIR/data" -l "$DIR/server.log" -w \
      -o "-c listen_addresses='' -c unix_socket_directories='$DIR' -c port=$PORT" start >/dev/null
  fi
  as_pg "$PGBIN/psql" -X -q -h "$DIR" -p "$PORT" -U postgres -d postgres -tc \
    "select 1 from pg_database where datname='$DB'" | grep -q 1 \
    || as_pg "$PGBIN/createdb" -h "$DIR" -p "$PORT" -U postgres "$DB"
  echo "Postgres ready (socket $DIR, port $PORT, db $DB)"
}

cmd_stop() {
  [ -n "${DATABASE_URL:-}" ] && return
  as_pg "$PGBIN/pg_ctl" -D "$DIR/data" -m fast stop >/dev/null 2>&1 && echo stopped || echo "not running"
}

cmd_reset() {
  psql_target -v ON_ERROR_STOP=1 -c "set client_min_messages = warning; drop schema if exists public cascade; drop schema if exists auth cascade; drop schema if exists test cascade; drop schema if exists extensions cascade; create schema public;" >/dev/null
  for f in "$ROOT/supabase/dev/bootstrap.sql" "$ROOT"/supabase/migrations/*.sql; do
    echo "applying $(basename "$f")"
    psql_target -v ON_ERROR_STOP=1 -f "$f" >/dev/null
  done
}

cmd_test() {
  cmd_reset
  local out status=0
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/rls.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*rls\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/security.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*security\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/lifecycle.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*lifecycle\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/attendance_rules.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*attendance_rules\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/reconciliation.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*reconciliation\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/abuse.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*abuse\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/push.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*push\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/subtasks.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*subtasks\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/repeat_attendance.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*repeat_attendance\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/lock_after_checkout.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*lock_after_checkout\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/checkin_gate.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*checkin_gate\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/own_tasks.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*own_tasks\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/own_daily_tasks.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*own_daily_tasks\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/task_start.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*task_start\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/new_staff.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*new_staff\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/login_id.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*login_id\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/compulsory.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*compulsory\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/reminder_push.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*reminder_push\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/salary_days.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*salary_days\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/pay_period.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*pay_period\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/all_my_tasks.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*all_my_tasks\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  out=$(psql_target -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/scorecard.sql" 2>&1) || status=$?
  echo "$out" | sed -E 's#^psql:[^ ]*scorecard\.sql:([0-9]+): #\1: #' | grep -E "ok - |FAILED|PASSED|ERROR|CONTEXT" || true
  [ $status -ne 0 ] && return $status
  # Clean-up check: every test file rolls back, so the database must hold no test people afterwards.
  local left
  left=$(psql_target -Atc "select (select count(*) from public.profiles) + (select count(*) from auth.users) + (select count(*) from public.attendance_events)")
  if [ "$left" != "0" ]; then echo "FAILED - the tests left $left rows behind"; return 1; fi
  echo "ok - the tests left nothing behind (all rolled back)"
  return $status
}

case "${1:-}" in
  start) cmd_start ;;
  stop) cmd_stop ;;
  status) as_pg "$PGBIN/pg_ctl" -D "$DIR/data" status ;;
  reset) cmd_start; cmd_reset ;;
  psql) shift; psql_target "$@" ;;
  test) cmd_start; cmd_test ;;
  *) echo "usage: $0 start|stop|status|reset|psql|test"; exit 2 ;;
esac
