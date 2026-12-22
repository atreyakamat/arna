# Backup of the live database (existing project now, production later)

Decision of 21 Dec 2026: the app stays on the existing Supabase project (`ophcgeaqvpsvfsyxauaj`, Ireland, free plan)
for now and moves to production later. The free plan has **no Supabase backups**, so this nightly copy is the only one.

The workflow **Database backup** (`.github/workflows/db-backup.yml`) dumps the database every night at 02:30 IST,
encrypts it (AES-256) and keeps it 30 days as a private GitHub artifact. It does nothing until the two secrets below exist.
It copies the app data and the sign-in accounts (schemas `public`, `auth`, `supabase_migrations`). It does **not** copy
photos or report files (they are deleted after 30 days by design).

## Set it up (owner, 5 minutes; secrets never go in chat)

1. Supabase → project **Arna Workforce** → **Connect** → **Session pooler** → copy the URI (port 5432). Put your
   database password in place of `[YOUR-PASSWORD]`. (If you forgot it: Project Settings → Database → Reset password.
   That does not affect the app, which uses the API keys.)
2. GitHub → repo `atreyakamat/arna` → Settings → Secrets and variables → Actions → **New repository secret**:
   - `BACKUP_DATABASE_URL`: the URI from step 1.
   - `BACKUP_PASSPHRASE`: a long random passphrase. **Keep a copy offline** (password manager). Without it no backup opens.
3. Actions → **Database backup** → **Run workflow**. It must finish green and show one artifact `arna-db-…`.
4. Do the restore test below once, now, while the data is still test data.

## Restore test (do it once; this is how you know the backup works)

On your computer (Postgres 17 tools and gpg installed), with the artifact downloaded and unzipped:

```bash
gpg --decrypt arna-YYYY-MM-DD.dump.gpg > arna.dump        # asks for BACKUP_PASSPHRASE
pg_restore --list arna.dump | head                        # must list tables, not an error
```

To try a real restore, create a **new, empty** Supabase project (never the live one), apply the migrations to it
(`docs/production-setup.md` step 3), then:

```bash
pg_restore --no-owner --no-privileges --data-only -d '<new project session pooler URI>' arna.dump
```

Expected: a few "duplicate key" messages for settings rows that the migrations already created (for example
`pay_settings`). Everything else restores. After a restore, open Pay → settings and check the values, and sign in as the
Admin to confirm the accounts came back. This was tried on a local copy on 21 Dec 2026: a person added before the dump
was present after the restore, and the encrypted file decrypted to an identical dump.

## When the app moves to production

1. Create the production secrets the same way, with the **production** pooler URI in `BACKUP_DATABASE_URL`
   (replace the value; same name).
2. Run the workflow once and check the artifact.
3. The old project's backups stop being useful: download the last one and keep it for a while.

## If the live project is lost

Create a new project, apply all migrations, restore the latest artifact (above), point the app at the new project
(Cloudflare Workers `VITE_SUPABASE_URL` and key, and a new phone build), and create a new Admin if the sign-in accounts did not
restore. Photos and report files from the last 30 days are lost; everything else comes back to the last night's copy.
