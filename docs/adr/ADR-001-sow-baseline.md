# ADR-001: SOW v1.1 is the baseline; internal sprints re-aligned to SOW sprints

**Status:** Proposed · **Date:** 2026-12-16 · **Deciders:** Atreya Kamat (Arpan Gupta informed)

## Context
The repo backlog had six internal sprints (identity, attendance, checklists, tasks, reports). The SOW plans four
cycles ending in deployment on 3 Jan 2027. "Sprint 1 complete" in the repo meant identity and setup on an in-memory
backend. In SOW terms that is part of Sprint 0 and part of Sprint 1.

## Decision
Use the SOW cycles and dates as the only plan. `docs/backlog.md` is rewritten to SOW Sprint 0-3. Anything not in
the SOW goes to a "later / change request" list [9.3].

## Options considered
| | A: Keep internal sprints | B: Re-align to SOW (chosen) |
|---|---|---|
| Client clarity | Low: two numbering schemes | High: demos map to SOW rows |
| Risk to 3 Jan | High: attendance lands too late | Lower: attendance + checklists in SOW Sprint 1 |

## Consequences
- Status reports use SOW names. Current state: SOW Sprint 0 done; SOW Sprint 1 about 35% (provisioning UI,
  workplaces, shifts on mock backend; live DB security).
- The in-memory adapter becomes a test double only; the Supabase adapter is the first item of SOW Sprint 1.
