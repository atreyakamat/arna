# ADR-010: Common-password floor instead of leaked-password protection

**Status:** Accepted, 17 Dec 2026. **Deciders:** Atreya (owner).

## Context
Supabase "leaked password protection" (HaveIBeenPwned check) is not available on the free plan. Production will start on the free tier to keep cost at zero. Employees choose their own password at first sign-in; admin-issued temporary passwords are random.

## Decision
Add a client-side and shared-validation floor (`isCommonPassword`): refuse about 90 very common passwords, including common letter-to-symbol swaps (`P@ssw0rd`) and trailing digits (`Welcome123!`), and refuse a single repeated character. It shows as a ticked rule "Not a common password" in both apps. Existing rules stay (6+ characters, upper, lower, symbol). Revisit when the project moves to a paid plan: switch the real leaked-password check on and keep this floor as a second line.

## Options considered
| Option | Cost | Strength | Verdict |
|---|---|---|---|
| Do nothing | none | weak | rejected |
| Floor in the apps (chosen) | none | blocks the worst passwords, not a breach check | accepted |
| Edge Function that calls the HaveIBeenPwned range API on every password change | none, but new server code and a network dependency | real breach check using k-anonymity | candidate for Sprint 3 if the plan stays free |
| Paid Supabase Pro | recurring cost | built-in check | decision for the client |

## Consequences
- Easier: nothing new to run or pay for; both apps share one function and tests.
- Harder: a modified client could bypass the floor, since Supabase Auth itself only enforces length. Risk is low because accounts are created only by management and management uses the shipped apps.
- Revisit: add the Edge Function check or upgrade the plan before production hardening (Sprint 3).

## Action items
1. [x] Shared `isCommonPassword`, schema rule, checklist tick, tests.
2. [ ] Decide on Edge Function check vs paid plan before 3 Jan.
