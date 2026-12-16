# ADR-006: pg_cron for occurrences and reminders; in-app + Expo Push for delivery

**Status:** Proposed · **Date:** 2026-12-16 · **Deciders:** Atreya Kamat

## Context
Recurring checklist items and tasks need dated occurrences [4.1, 5.2]. Each task has its own reminders, overdue
repeats, follow-up prompts and escalation [5.5], with safeguards against excessive reminders. Delivery is in-app and
Android push only [5.5 note].

## Decision
- `pg_cron` job 00:05 IST: `generate_occurrences(today + 1 day)`; idempotent via unique keys; also run on demand
  when an item or task is created so today's occurrences exist immediately.
- `pg_cron` every 5 minutes: `scan_reminders()` inserts due `notifications` (idempotency key = rule + occurrence +
  slot), then calls Edge Function `send-push` through `pg_net`; `send-push` sends to Expo Push, stores the outcome.
- Safeguards: max reminders per occurrence (default 5), minimum repeat interval 30 min, no push between 21:00 and
  08:00 IST except escalations to management, stop when the occurrence leaves `open`/`in_progress`.
- `push_tokens` table, one row per device, removed on sign-out or on `DeviceNotRegistered`.

## Options considered
External cron service or a long-running worker: more infrastructure, more accounts, no benefit at this scale.

## Consequences
Needs `pg_cron` and `pg_net` enabled on staging and production, and FCM v1 credentials uploaded to EAS
(client input [11.1]). Reminder timing is testable in SQL with a fixed clock.
