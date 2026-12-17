
## Found by running the app (17 Dec, before the phone test)

The APK had never been opened on a device. Running the exported app in a browser and auditing the build found:

1. No screen for `/`, so the phone showed "Unmatched Route" on launch. Fixed (`app/index.tsx`).
2. Blank screen after sign-in (redirect dropped while the role guards switched). Fixed and re-tested for both roles.
3. EAS builds do not see the GitHub workflow's env, so the APK silently ran on built-in demo data. The public
   Supabase URL and key are now in `eas.json` (development, preview), guarded by a test. Sign-in shows a red
   "Demo mode: not connected" banner if a build is ever not connected.
4. "Missed days" counted from the 1st of the month, so a new employee showed 14 missed days. Statistics now start
   from the day the account was created.
5. A web test depended on the time of day (fixed earlier, PR #23).
6. The bottom tab bar was squashed under the Android system bar (taskbar and navigation buttons on a tablet). It now grows with the system bar. See docs/product-backlog.md for what moves to Sprint 2.

Also verified: all 16 database selects and 3 joined lookups in the app match the staging schema.
Employee tabs on the phone: Home, Attendance, Workplaces, Profile. Management: Overview, Activity, Requests, Reports, More.
