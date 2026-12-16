# ADR-007: Reshape checklist, task, reminder, approval and exception tables to the SOW (migration 0006)

**Status:** Proposed · **Date:** 2026-12-16 · **Deciders:** Atreya Kamat

## Context
The starter schema does not meet four SOW rules:
1. Recurring task occurrences are per task and date, shared by all assignees. SOW 5.2 needs one occurrence per
   cycle **per employee**, each with its own status; the monthly report [7.2] is employee-wise.
2. No per-task typed reminder rules, follow-up tasks, approval records or checkout exceptions [5.5, 5.6, 6.2, 4.2].
3. No completion history for checklist items [4.1] and no push token storage.
4. Attendance does not snapshot the shift, so later schedule edits could change "late" in history [3.3].

## Decision
Migration 0006 (no data in these tables yet, so it is a reshape, not a data migration): see `docs/data-model.md`
"Planned". Rename `audit_logs` → `audit_events` to match the SOW.

## Consequences
Policies and tests for every new table land in the same migration (deny-all until then).
