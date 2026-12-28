# App updates without a new APK

The app uses Expo Updates on the existing Expo project. Free plan: 1,000 phones a month and 100 GiB.
It does not depend on this repository being public.

## One time
1. Build one new APK (version 1.2.0) and install it by hand on every phone. Older APKs cannot update themselves.
   It installs over the old one; nothing is lost.
2. The repo secret `EXPO_TOKEN` (already used by the APK build) must be set.
3. Since 25 Dec 2026 the test app and the staff app both use the "Arna Workforce" database, so anything done
   in the test app is real data.

## Publish an update
1. Merge the change to `main`. Apply any new database migration to Arna Workforce first.
2. GitHub -> Actions -> **Publish app update** -> Run workflow.
3. Pick `preview` (test app) and type one line about the change. Run.
4. On a test phone: Profile -> **Check for updates**.
5. When it is right, run it again with `production` (staff app). Allowed from `main` only.

Phones look for an update when the app opens or comes back to the front, and must install it before anything else
can be used. With no internet the app works as usual. If the download fails or takes over a minute (a weak signal),
**Use the app for now** appears and the app asks again after an hour.
A phone that has just installed the APK first opens on the version inside that APK, then takes the update.

## What an update can and cannot change
- Can: screens, wording, colours, logic, pictures used inside the app.
- Cannot: new permissions, new native libraries, Expo upgrades, the app icon, splash screen or app name.
  These need a new APK: raise `version` in `apps/mobile/app.json`, run
  `node scripts/check-deps.mjs --update-native`, build and install. CI fails if this is forgotten.
- A phone only takes an update made for its own version number.

## How big the APK is
Staff and preview APKs hold code for ARM phones only (every Android phone) and compressed libraries: see
`apps/mobile/plugins/withSmallApk.js`. They do not install on a PC emulator; use the development build for that.
This does not change the app's version: old and new APKs take the same updates. Each run of **Android APK** prints
what fills the file.

## If an update is bad
Publish the fix the same way. To go back without a fix: expo.dev -> the project -> Updates -> republish the
earlier one to the same channel.

## Keep safe
Anyone holding the Expo token or the Expo account can send code to staff phones.
