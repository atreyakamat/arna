# Phone push for management: one-time setup (owner)

Management gets a push for every check-in and check-out (decision 17 Dec 2026). The server side is live on
staging: migration 0014 (notifications + push tokens) and the Edge Function `push-dispatch`. Until the steps
below are done, everything still works **in the app** (Activity tab, badge); only the phone banner is missing.

No secret is ever pasted into chat or committed. Steps 2 and 3 are uploads you do on expo.dev.

1. **EAS project ID (public, not a secret).** expo.dev → account `arnaluxuryliving` → Projects. If there is no
   project called `arna`, click *Create a project*, name `arna`, slug `arna`. Open it and copy the **Project ID**
   (a UUID). Send it to Claude, or add it to `apps/mobile/app.json` as `"extra": { "eas": { "projectId": "<id>" } }`.
   Push tokens cannot be created without it (the APK build also needs it).
2. **google-services.json (Android app config).** console.firebase.google.com → project `arna-workforce` →
   *Add app* → Android → package name `app.arna.workforce` → Register → download `google-services.json`.
   Then expo.dev → project `arna` → *Environment variables* → *Add variable*: name `GOOGLE_SERVICES_JSON`,
   type **File**, upload the file, visibility **Secret**, environments **preview** and **production**.
3. **FCM key for Expo to send pushes.** Firebase → Project settings (gear) → *Service accounts* →
   *Generate new private key* (downloads a JSON; keep it private). expo.dev → project `arna` → *Credentials* →
   Android → `app.arna.workforce` → *FCM V1 service account key* → *Add a service account key* → upload that JSON.
   You can delete the downloaded file afterwards.
4. **Build.** GitHub → Actions → *Android APK* → *Run workflow* (profile `preview`). Install the APK.
5. **Test.** Sign in as a Super User on one phone and allow notifications. Sign in as an employee on another
   phone (or the same phone after signing out) and check in. The manager phone shows
   "Demo Employee checked in · 09:04 · Shop". Tapping it opens Activity.

How it works (since migration 0064): something happens (check-in, task, message, overdue...) → the database writes one
notification per person → when that is saved, the same step hands the push to Expo, so it leaves within about a second.
A job runs every minute as a fallback. Another reads Expo's answers: a send that failed for a passing reason is tried
again after 1, 2, 4 and 8 minutes, and a phone that removed the app is forgotten.

Employees are pushed only during their work hours (from 15 minutes before the shift until it ends; flexible-hours people
while checked in). Anything created outside those hours is in the in-app list at once, and is pushed when the hours next
start, if that is within 16 hours. Admin and Super Users are pushed at any time.

A phone belongs to the person who signed in on it last. Only that person's pushes reach it.

## A push came late or not at all
1. Created outside the person's work hours? Then it waited on purpose.
2. Look at the send (SQL editor): `select n.title, n.created_at, s.state, s.attempts, s.note from push_sends s join
   notifications n on n.id = s.notification_id order by s.id desc limit 20;` No row means the person had no phone signed
   in. `failed` has the reason in `note` (`InvalidCredentials` or `MismatchSenderId` = the FCM key in step 3).
   `done` means Google accepted it, so any delay left is on the phone.
3. On the phone: Settings → Apps → Arna One → Battery → *Unrestricted*, and on Samsung remove it from *Sleeping apps* and
   *Deep sleeping apps*. Notifications → *Check-ins and check-outs* must be on, with sound.
