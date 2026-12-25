# Going live: production setup (target 1 Jan 2027)

Written 21 Dec for a separate production project. Since 25 Dec the existing project, Arna Workforce
(`ophcgeaqvpsvfsyxauaj`, Supabase, eu-west-1), is the live database (see the status note below). Each step says who does it. Steps marked **owner** create accounts, cost
money or accept terms, so only the owner (Atreya, with Arpan's OK where money is involved) does them. Claude can run the
technical steps once the owner says yes.

Nothing secret goes in the repo or in chat. The publishable (anon) key and project URL are public by design.

> **Status 25 Dec 2026: the live database is Arna Workforce (`ophcgeaqvpsvfsyxauaj`), the existing project.** The
> owner decided this on 25 Dec, so this guide's "production project" is now Arna Workforce. Steps 1, 3 and 4 (create
> the Mumbai project `hvktdtdnfzpbkqkdddew`, apply migrations, deploy functions) were done there but that project is
> not used. Do steps 2, 6, 7, 8 and 9 on Arna Workforce. Its test records are cleared before staff are added. Since
> #92 the staff app has Arna Workforce's public address built in: the `PROD_SUPABASE_*` GitHub variables in step 8 are
> not needed. The backup in step 7 reads `BACKUP_DATABASE_URL` (or `PROD_DATABASE_URL`): use Arna Workforce's session
> pooler URI. Current state and order: `docs/handoff/README.md`.

## 0. Decisions before starting (owner + Arpan)

| Decision | Recommendation | Why |
|---|---|---|
| Supabase plan for production | **Pro (check the current price on supabase.com; paid by Arpan's company)**. Free is possible (ADR-010 chose zero cost) if Gym Billing moves to its own organisation or is paused. | Pro gives daily backups kept 7 days, no pausing after a quiet week, and the leaked-password check (ADR-010: switch it on). The organisation's free plan already has two active projects (Arna Workforce staging and Gym Billing), and the free plan allows two. |
| Region | **ap-south-1 (Mumbai)** | Closest to Goa: faster check-ins. Staging is in Ireland. |
| Mail sender (SMTP) | **Not needed for 1 Jan** | Logins are phone numbers, accounts are created by managers, and "forgot password" goes to the Admin inside the app. No email is ever sent. Needed only if email password reset is added later (future scope). |
| Web address | the Cloudflare Workers address (ends .workers.dev, or a custom domain) now, a company sub-domain later | Works on day one; the domain can follow. |
| Extra backup | Turn on the nightly encrypted backup (step 7) | A second copy outside Supabase, free. |

## 1. Create the production project (owner)

1. supabase.com → organisation **Arna Luxury Living** → upgrade to Pro (if agreed) → **New project**.
2. Name `Arna Workforce Production`, region **South Asia (Mumbai)**, a strong database password (keep it in a password
   manager; it is needed in steps 3 and 7).
3. Copy the **project reference** (20 letters in the URL), the **Project URL** and the **publishable key**
   (Project Settings → API Keys).

## 2. Auth settings (owner, 2 minutes)

Authentication → Sign In / Providers:
- **Allow new users to sign up: OFF.** (The database also refuses unprovisioned users: migration 0008.)
- Email provider on, **Confirm email: OFF** (logins are internal `91XXXXXXXXXX@phone.arna.internal` IDs; nobody receives mail).
- Multi-factor: **TOTP on** (managers must enrol).
- Password: minimum length 6 (the app adds the upper/lower/symbol rule, ADR-010).

## 3. Database: apply all migrations (Claude or owner)

Either Claude applies them through the Supabase connector (one approval prompt per migration, as on staging), or the
owner runs, from the repo root, with the **session pooler** URI from Connect (port 5432):

```bash
PROD_DATABASE_URL='postgresql://postgres.<ref>:<db-password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres' \
PROD_REF=<ref> scripts/prod-init.sh
```

The script refuses to touch staging or a database that already has the app's tables, applies each migration in its own
transaction, records it in Supabase's migration history, and sets `app_config.functions_url`. Then check:
in the SQL editor, `select jobname from cron.job order by 1;` lists the `arna-*` jobs, and Storage shows the buckets
`task-photos` and `report-files`.

Later migrations (after go-live) go one at a time with the owner's yes, exactly like staging.

## 4. Edge Functions (Claude or owner)

```bash
npx supabase@latest login
for f in provision-user admin-user-ops push-dispatch; do npx supabase@latest functions deploy $f --project-ref <ref>; done
for f in request-password-reset purge-photos; do npx supabase@latest functions deploy $f --project-ref <ref> --no-verify-jwt; done
```

`request-password-reset` and `purge-photos` must be deployed with `--no-verify-jwt` (see `supabase/functions/README.md`).

## 5. First Admin (owner, once)

As in `supabase/functions/README.md` → *First Admin*: Authentication → Users → Add user (email
`91<Arpan's 10 digits>@phone.arna.internal`, a temporary password, auto-confirm), then in the SQL editor insert the
matching `profiles` row with role `admin` and `must_change_password = true`. Arpan signs in, changes the password and
enrols two-factor. From then on he creates Super Users and staff from the app.

## 6. Web dashboard on Cloudflare Workers (owner)

The web dashboard moved from Netlify to Cloudflare on 21-22 Dec 2026 (Netlify credits ran out; Vercel Hobby is
non-commercial). Cloudflare's current dashboard creates a **Workers** project by default for a new "Workers & Pages"
import, not the older Pages product, so the site is served by `wrangler.jsonc` (repo root) rather than a Pages
"build output directory" setting. `apps/web/public/_headers` still carries the security headers and CSP (Workers
reads `_headers` the same way Pages did).

1. dash.cloudflare.com → **Workers & Pages** → **Create** → **Import a repository** (or **Workers** → **Deploy from
   Git**, menu names can vary) → authorise GitHub for the repo `atreyakamat/arna` only → select it.
2. Build settings (type these exactly):
   - Build command: `VITE_APP_VERSION=$WORKERS_CI_COMMIT_SHA npm run build -w @arna/web`
   - Deploy command: **`npm run deploy:web`** (not the dashboard's default `npx wrangler deploy`). Cloudflare
     refuses to run `wrangler deploy` with the working directory at a monorepo root, so this script `cd`s into
     `apps/web` first, pointing back at the root `wrangler.jsonc`. If you left the field on the default and the
     build fails with "application detection logic has been run in the root of a workspace", this is the fix —
     change it to `npm run deploy:web`.
   - Root directory: leave empty (the repo root — the npm workspace needs it for `npm ci` to link the shared
     packages into `apps/web`'s `node_modules`).
3. Environment variables / build variables (set for both Production and Preview if the dashboard separates them):
   - `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`: the live project, Arna Workforce:
     `https://ophcgeaqvpsvfsyxauaj.supabase.co` and its publishable key (public values), for Production and Preview.
4. Save and deploy. The address is `<project-name>.<account-subdomain>.workers.dev` (for example
   `arna-one.tech-cc8.workers.dev`) — note this is a `.workers.dev` address, not `.pages.dev`.
5. Open the site, sign in, and check the map, photos and PDF export load.
6. Open `/privacy.html` and `/site.webmanifest`: they must show the policy and a manifest, not the app. That is the
   check that the new colours, icons and files are really deployed.
7. If sign-in complains, add the new address under Supabase → Authentication → URL Configuration.
8. Optional: a company domain under the project's Custom domains / Triggers settings.

`netlify.toml` is still in the repo (unused). Delete it once Cloudflare is confirmed working.

## 7. Nightly backup to GitHub (owner, optional but recommended)

GitHub → repo → Settings → Secrets and variables → Actions → **New repository secret**:
- `PROD_DATABASE_URL`: the session pooler URI with the password.
- `BACKUP_PASSPHRASE`: a long random passphrase. Keep a copy offline: without it no backup can be opened.

The workflow **Database backup** then runs every night at 02:30 IST, encrypts the dump (AES-256) and keeps it 30 days
as a private artifact. Run it once by hand (Actions → Database backup → Run workflow) to check. Photos and report files
are not in it (they are kept only 30 days by design).

### Restore a backup (only into a new or emptied project)

```bash
gpg --decrypt arna-YYYY-MM-DD.dump.gpg > arna.dump        # asks for BACKUP_PASSPHRASE
pg_restore --no-owner --no-privileges --data-only -d '<target session pooler URI>' arna.dump
```

Restore into a project that already has the migrations applied (step 3), so tables exist. With Supabase Pro, a
dashboard restore (Database → Backups) is simpler and comes first.

## 8. Phone app: production build and Play Store (owner)

1. Push notifications for production follow `docs/push-setup.md` (Firebase file and FCM key on expo.dev, environment
   **production**).
2. GitHub → Settings → Secrets and variables → Actions → **Variables**: `PROD_SUPABASE_URL` and
   `PROD_SUPABASE_ANON_KEY` (production, public values).
3. Actions → **Android APK** → Run workflow → profile **staff** (on `main`, after the change that added it is
   merged). This gives an `.apk` on the production project: the file to send to staff. It refuses to build if those
   variables are missing or point at staging. The version code goes up by itself. Profile **production** gives the
   `.aab` for the Play Store, which a phone cannot install from a file.
4. Google Play Console (a one-time developer fee; open it as an **organisation** account in the company's name, so it
   belongs to Arpan's company and skips the testing period Google asks of new personal accounts): create app **Arna One**, package `app.arna.workforce`, free, not for children.
5. Store listing, data safety form (answers below), privacy policy URL (step 9), content rating questionnaire.
6. Release on the **Internal testing** track first (testers added by email; the whole staff fits), so staff can
   install from the Play Store on 1 Jan without waiting for a public review. Move to Production later. If Play is not
   ready by 1 Jan, staff install the **staff** APK directly and move to Play later. A later Play install then needs the APK removed first, if Play re-signs the app with its own key.

Data safety answers (from what the app actually does):
- Collected: name, phone number, email (optional), approximate and precise location (at check-in/out only, not in the
  background), photos (user-chosen), other user-generated content (tasks, messages, reports), app activity, crash logs,
  device ID (push token).
- Shared with third parties: no. Processed by service providers: yes (allowed; not "shared").
- Encrypted in transit: yes. Users can ask for deletion: yes (via the company).
- Purpose: app functionality. Not for advertising or analytics.

## 9. Privacy policy (Arpan to approve)

`apps/web/public/privacy.html` is a draft written from what the app does. Arpan fills in the `[BRACKETS]` (company legal
name, contact, address, region), removes the draft box, and it is live at `https://<site>/privacy.html` on the next
deploy. This draft is not legal advice; the company should have it checked if unsure.

## 10. Go-live checks (owner, 31 Dec)

- [ ] Admin signs in on web and phone, two-factor works.
- [ ] Workplaces with the right pins and 100 m radius; shifts; holidays for 2027.
- [ ] Staff accounts created (bulk import on Employees), first sign-in forces a new password.
- [ ] One test check-in and check-out per workplace from a real phone; Admin gets the push.
- [ ] Checklists and monthly tasks entered by managers and assigned; P&L due on the 3rd.
- [ ] Audit log → App errors shows nothing unexpected after a day of use.
- [ ] Backup workflow ran once and produced a file.
- [ ] Staging left as is for testing future changes.
