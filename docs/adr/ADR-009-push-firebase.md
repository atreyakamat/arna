# ADR-009: Supabase for the backend; a free Firebase project only for Android push credentials

**Status:** Accepted · **Date:** 2026-12-16 · **Deciders:** Atreya Kamat

## Context
SOW 5.5 requires Android push notifications. Android delivers push only through Firebase Cloud Messaging (FCM).
Supabase has no push service of its own.

## Options considered
| | In-app only (Supabase) | Expo Push + FCM credentials (chosen) | Firebase SDK everywhere |
|---|---|---|---|
| Meets SOW 5.5 | No (no alert when the app is closed) | Yes | Yes |
| Cost | 0 | 0 (FCM and Expo Push are free) | 0 |
| Extra code | None | `expo-notifications`, `google-services.json` | Duplicates Supabase features |

## Decision
Supabase stays the only backend (DB, Auth, Storage, functions, scheduling). Create one Firebase project (free
Spark plan) used **only** to obtain the FCM v1 service-account key, uploaded to EAS, and `google-services.json`
for the Android build. No Firebase Auth, database or analytics.

## Consequences
Owner creates the Firebase project and EAS account (both free) and owns them with production. Until then reminders
work in-app; push is switched on by adding the key, no code change.
