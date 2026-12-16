# ADR-003: Move the mobile app to Expo Router before adding Sprint 1 screens

**Status:** Accepted and done (16 Dec 2026) · **Date:** 2026-12-16 · **Deciders:** Atreya Kamat

## Context
The SOW gives Admin and Super User the full management experience on mobile [1.2, 7.1]: about 20 screens on top of
the employee flows (attendance, checklist, tasks, reports). The app currently switches screens with local state.

## Options considered
| | Local state (current) | React Navigation | Expo Router (chosen) |
|---|---|---|---|
| Back button / deep links (push notifications open a task) | Manual | Yes | Yes, file-based |
| Role-gated route groups `(employee)` / `(management)` | Manual | Yes | Yes, layout guards |
| Fit with Expo SDK 58 | - | Good | Default |

## Decision
Expo Router with route groups: `(auth)`, `(employee)`, `(management)`. Push notification payloads carry a route.

## Consequences
One-time refactor of 8 screens (about half a day). Every later screen gets back navigation and deep links for free.
