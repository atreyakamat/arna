#!/usr/bin/env bash
# Black-box abuse probe using ONLY the public (publishable/anon) key, the same thing any stranger holds.
# Every check is read-only or a request that must be refused. Safe against staging; do NOT point at a
# project with data you cannot afford to be wrong about.
#   SUPABASE_URL=https://xxx.supabase.co SUPABASE_ANON_KEY=sb_publishable_... scripts/probe-anon.sh
set -uo pipefail
: "${SUPABASE_URL:?set SUPABASE_URL}"; : "${SUPABASE_ANON_KEY:?set SUPABASE_ANON_KEY}"
fail=0
H=(-H "apikey: $SUPABASE_ANON_KEY" -H "Authorization: Bearer $SUPABASE_ANON_KEY" -H "Content-Type: application/json")
code() { curl -s -o /tmp/probe.body -w '%{http_code}' --max-time 20 "$@"; }
expect_refused() { # name, status
  case "$2" in 401|403|404|400|422|429|405) echo "ok - $1 (HTTP $2)";; *) echo "FAILED - $1 (HTTP $2: $(head -c 200 /tmp/probe.body))"; fail=1;; esac; }
expect_empty() { local s; s=$(code "${@:2}"); if [ "$s" = 200 ] && [ "$(tr -d ' \n' </tmp/probe.body)" = "[]" ]; then echo "ok - $1 returns no rows"; elif [[ "$s" =~ ^(401|403|404)$ ]]; then echo "ok - $1 refused (HTTP $s)"; else echo "FAILED - $1 (HTTP $s: $(head -c 200 /tmp/probe.body))"; fail=1; fi; }

for t in profiles employee_details workplaces employee_workplaces shifts employee_schedules holidays schedule_overrides \
         attendance_events attendance_corrections checkout_exceptions audit_logs checklist_items checklist_assignments \
         checklist_occurrences checklist_completions tasks notifications push_tokens daily_reports; do
  expect_empty "anon read of $t" "${H[@]}" "$SUPABASE_URL/rest/v1/$t?select=*&limit=5"
done

for fn in record_attendance request_correction decide_correction review_attendance save_checklist_item \
          set_checklist_assignment ensure_checklist_day my_checklist complete_checklist_item generate_checklist_occurrences set_weekly_schedule decide_checkout_exception mark_notifications_read register_push_token claim_push_batch; do
  expect_refused "anon cannot call $fn" "$(code -X POST "${H[@]}" -d '{}' "$SUPABASE_URL/rest/v1/rpc/$fn")"
done

expect_refused "anon cannot insert a holiday" "$(code -X POST "${H[@]}" -d '{"holiday_date":"2030-01-01","name":"probe"}' "$SUPABASE_URL/rest/v1/holidays")"
expect_refused "anon cannot insert a profile" "$(code -X POST "${H[@]}" -d '{"full_name":"probe","role":"admin"}' "$SUPABASE_URL/rest/v1/profiles")"
s=$(code -X PATCH "${H[@]}" -d '{"role":"admin"}' "$SUPABASE_URL/rest/v1/profiles?role=eq.employee"); [[ "$s" =~ ^(200|204)$ ]] && [ "$(tr -d ' \n' </tmp/probe.body)" != "[]" ] && [ -s /tmp/probe.body ] && { echo "FAILED - anon PATCH profiles changed rows"; fail=1; } || echo "ok - anon cannot PATCH profiles (HTTP $s)"
s=$(code -X DELETE "${H[@]}" "$SUPABASE_URL/rest/v1/attendance_events?employee_id=not.is.null"); [[ "$s" =~ ^(200|204)$ ]] && [ -s /tmp/probe.body ] && [ "$(tr -d ' \n' </tmp/probe.body)" != "[]" ] && { echo "FAILED - anon DELETE removed rows"; fail=1; } || echo "ok - anon cannot DELETE attendance (HTTP $s)"

# sign-up must be disabled: accounts are created by an admin only
s=$(code -X POST "${H[@]}" -d '{"email":"probe-nobody@example.invalid","password":"Probe!pass1"}' "$SUPABASE_URL/auth/v1/signup")
if grep -q '"access_token"' /tmp/probe.body; then echo "FAILED - public sign-up created a session"; fail=1; else echo "ok - public sign-up gives no session (HTTP $s)"; fi
# service key must not be guessable from the anon one: a forged JWT is rejected
s=$(code "${H[@]}" -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.AAAA" "$SUPABASE_URL/rest/v1/profiles?select=*")
expect_refused "forged service_role JWT is rejected" "$s"

[ $fail = 0 ] && echo "ALL ANON PROBES PASSED"
exit $fail
