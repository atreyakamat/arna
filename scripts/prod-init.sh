#!/usr/bin/env bash
# One-time set-up of a NEW, EMPTY production Supabase database: applies every migration in order, records each one
# in Supabase's own migration history (so the dashboard and later `apply_migration` calls see them), and sets the
# per-project values. See docs/production-setup.md, step 3.
#
#   PROD_DATABASE_URL='postgresql://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres' \
#   PROD_REF=<ref> scripts/prod-init.sh
#
# Safety: it refuses to run against staging, against anything that is not a Supabase host, or against a database that
# already has the app's tables. It never drops or deletes anything. Use the session pooler (port 5432), not 6543.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAGING_REF=ophcgeaqvpsvfsyxauaj
: "${PROD_DATABASE_URL:?Set PROD_DATABASE_URL (Supabase dashboard > Connect > Session pooler)}"
: "${PROD_REF:?Set PROD_REF (the project reference, e.g. abcdefghijklmnopqrst)}"

if [[ ! "$PROD_REF" =~ ^[a-z]{20}$ ]]; then echo "PROD_REF should be 20 lower-case letters"; exit 1; fi
if [[ "$PROD_REF" == "$STAGING_REF" || "$PROD_DATABASE_URL" == *"$STAGING_REF"* ]]; then echo "Refusing: that is the staging project."; exit 1; fi
if [[ "$PROD_DATABASE_URL" != *".supabase.co"* && "$PROD_DATABASE_URL" != *".supabase.com"* ]]; then echo "Refusing: not a Supabase host."; exit 1; fi
if [[ "$PROD_DATABASE_URL" != *"$PROD_REF"* ]]; then echo "Refusing: PROD_DATABASE_URL does not mention PROD_REF."; exit 1; fi

run() { psql -X -q -v ON_ERROR_STOP=1 "$PROD_DATABASE_URL" "$@"; }

if [ "$(run -tAc "select to_regclass('public.profiles') is not null")" = "t" ]; then
  echo "Refusing: this database already has the app's tables. Use apply_migration for single new migrations."; exit 1
fi

run -c "create schema if not exists supabase_migrations;
        create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);"

for f in "$ROOT"/supabase/migrations/*.sql; do
  base="$(basename "$f" .sql)"
  version="20261221$(printf %06d $((10#${base%%_*})))"   # fixed and in order: 20261221000001, ...
  echo "applying $base"
  # One transaction per file: a failure leaves nothing half-applied, and the script stops there.
  { echo "begin;"; cat "$f"; echo ";";
    printf "insert into supabase_migrations.schema_migrations(version, name) values ('%s', '%s');\n" "$version" "$base";
    echo "commit;"; } | run
done

run -c "insert into public.app_config(key, value) values ('functions_url', 'https://$PROD_REF.supabase.co/functions/v1')
        on conflict (key) do update set value = excluded.value;"

echo
echo "Done: $(ls "$ROOT"/supabase/migrations/*.sql | wc -l) migrations applied to $PROD_REF."
echo "Next: deploy the Edge Functions and create the first Admin (docs/production-setup.md, steps 4 and 5)."
