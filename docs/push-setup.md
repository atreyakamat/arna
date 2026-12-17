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

How it works: check-in → database trigger writes one notification per active Admin/Super User →
the employee app calls `push-dispatch` → it claims unsent rows (never twice) and sends them via Expo → dead
tokens are removed. If the call is missed, the next check-in or a manager opening Activity sends the backlog
(rows older than one hour are not pushed, only listed).
