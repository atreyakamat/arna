# ADR-008: Earlier internal decisions corrected to match the SOW

**Status:** Accepted · **Date:** 2026-12-16 · **Deciders:** Atreya Kamat

| Topic | Earlier internal decision | SOW says | Now |
|---|---|---|---|
| Workplace at check-in | Nearest in-range workplace chosen automatically | Employee selects from assigned workplaces [2.4] | Employee picks; the app pre-selects the nearest assigned workplace in range. |
| Who approves | Super User only approves exceptions | Corrections: Admin/Super User [3.4]; approvals: Super User primary, Admin oversight [6.2] | Both management roles can decide corrections and exceptions; task/submission approvals go to Super User, Admin can view and act. |
| Task approval | Per task | Management designates tasks or submissions [6.2] | Per task flag, plus per daily report if Arpan wants it (client input). |
| Coordinates entry | Paste coordinates | Map selection or coordinates [2.4] | Web: map picker (Leaflet + OpenStreetMap, no key). Mobile: "use my current location" + coordinates; Google map on mobile only if the client supplies a Maps key. |
| Schedule changes | Forward-only from tomorrow | Management configures schedules [3.3] | Kept (consistent with "history never overwritten"). |
| Radius max | 1000 m | Configurable, default 200 m [2.4] | Kept. |
| Overnight shifts, offline | Not supported | Offline excluded [11.2]; overnight not mentioned | Kept; overnight listed as a change request if needed. |
| Hosting | Netlify | Vercel or agreed host [8.1] | Cloudflare Workers (moved from Netlify 21 Dec; owner choice; final host confirmed with the client). Employees get the Android APK; management uses the web dashboard and the same APK. |
