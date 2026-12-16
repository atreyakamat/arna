# Sprint 1 test strategy (attendance, corrections, checklists)

Scope: migrations 0009 (attendance), 0010 (corrections), 0011 (checklists); `@arna/services` adapters; web and mobile UI.
Method: testing pyramid, many fast unit/property tests at the base, database integration in the middle, few device checks at the top. Skip trivial getters and framework code.

## 1. Risk-first view: what can hurt the client

| Risk | Why it matters | Where it is tested |
|---|---|---|
| Wrong attendance record (late flag, GPS outcome, double check-in) | Disputes over pay and discipline | SQL suite, service tests, fuzz |
| Record changed after the fact | Trust in the audit trail | SQL immutability tests (update/delete refused, corrections append, never edit) |
| One employee sees or changes another's data | Privacy, security boundary | SQL RLS tests per role, anon and API-role refusal |
| Duplicate records after a network retry | Double punches | Idempotency tests (SQL + both adapters) |
| Checkout allowed with required items pending | SOW 4.2 broken | SQL blocked-checkout tests, service tests, seeded fuzz |
| Checklist generated on a day off, or twice | Wrong blockers, noise | SQL + service tests (holiday, Sunday, idempotent generation) |
| History rewritten by a later edit | Reports change retroactively | Snapshot tests (title, required flag, target time) |
| Month-end recurrence wrong | Missed monthly items | Property test: due exactly once in every month, 6 days of month, 12 months |

## 2. Layers, tools, targets

| Layer | What | Tool | Target |
|---|---|---|---|
| Pure logic | GPS decision, haversine, IST conversion, late check, recurrence due | Vitest (`@arna/business-logic`) | 100% of branches; boundaries (exactly at grace, exactly at radius, leap day, month ends) |
| Validation | Zod schemas (inputs, recurrence shapes, reasons, key length) | Vitest (`@arna/validation`) | Every rejection path has a test |
| Database | RLS, RPC rules, triggers, constraints | `supabase/tests/rls.sql` on isolated Postgres 16 (`scripts/db.sh test`) | Every RPC: success, each error code, wrong role, anon; every table: read per role, no direct write |
| Service contract | The same rules as the DB, in the in-memory adapter and the Supabase mappers | Vitest (`@arna/services`) | Each rule in the DB suite has a mirror test; error-code mapping tested |
| Property/fuzz | Seeded random sequences against invariants | Vitest, 5 fixed seeds (reproducible) | Invariants hold for all seeds |
| Web UI | Pages as a manager uses them | Vitest + Testing Library + jsdom | Each page's main flow and one failure |
| Mobile | Types, lint, bundling | `tsc`, lint, `expo export --platform android` | Must pass on every PR |
| Device | Real GPS, permissions, offline retry | Manual script (section 4) on a real phone with the APK | Run once before the Review 1 demo and once before production |

## 3. Example cases (the ones that have already caught bugs)
- Two events in one transaction share `now()`: ordering by time tied. Fixed with an identity `seq`; tested.
- An approved correction for a past day became "the last event" and broke today's open session. Session rules now look at today only; tested.
- Undo of a checklist item after check-out would let someone dodge the blocker; refused when the latest record today is a check-out; tested.
- Unassigning an item must waive today's pending copy, otherwise it still blocks checkout; tested.
- A monthly item on day 31 must fall on the last day of shorter months and only then; exhaustive month test.

## 4. Device test script (cannot be automated here)
1. Install the APK from the Actions run. Sign in as an employee (forced password change on first sign-in).
2. At the workplace: Check in. Expect "Verified". Late only if after shift start + grace.
3. Walk about 300 m away (or temporarily set a 50 m radius): Check in/out. Expect a reason prompt, then "exception".
4. Refuse location permission: expect a reason prompt, record shows "permission refused".
5. Turn GPS off: expect "GPS unavailable" reason prompt.
6. Airplane mode, tap Check in: expect a clear error, no record. Turn the network back and tap again: exactly one record (same key).
7. With a required checklist item pending: Check out. Expect the blocked list. Finish the item, check out: success. Repeat with an exception reason: success, manager sees it under Early check-outs.
8. Manager (web): approve a correction; confirm a new "manual correction" record and the original remain.

## 5. Gaps (honest list)
- No automated test hits the real Supabase project from CI; staging is checked by hand and with the SQL suite on local Postgres.
- The Supabase adapter's query strings and embeds (for example the `profiles!..._fkey` joins) are only verified against staging manually. A smoke script that signs in on staging and calls every RPC once would close this.
- No load test. Sizing is estimated in the design doc.
- Real-device GPS accuracy, battery and background behaviour: device script only.
- Time-zone edge: the app and database both use IST; a device in another time zone is covered by `toIstInstant` tests but not on hardware.
- Accessibility: roles and labels exist on the checklist control; no screen-reader pass yet.

## 6. Exit criteria for Sprint 1
- `npm run check`, the local DB suite and the Android export are green on the PR.
- Migrations 0009 to 0011 applied to staging, security advisor shows no new warnings except the intended `SECURITY DEFINER` RPC notices.
- Device script items 1 to 8 pass on one real phone.
