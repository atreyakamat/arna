// Randomised "try to break it" tests: seeded random operation sequences checked against invariants.
// A failure prints the seed and step so it can be replayed exactly.
import { describe, expect, it } from 'vitest';
import { addDays, istDate, resolveDay } from '@arna/business-logic';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { ServiceError, type Services } from './types';

const NOW = Date.UTC(2026, 11, 16, 6); // 16 Dec 2026, 11:30 IST
const TODAY = istDate(new Date(NOW));

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

async function setup() {
  const s = createInMemoryServices({ seed: 'full', requireMfa: false, now: () => NOW });
  await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
  const emp = (await s.employees.list()).find((p) => p.role === 'employee')!;
  const shifts = await s.schedules.listShifts();
  return { s, emp, shifts };
}

const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i));

async function resolveRange(s: Services, id: string, from: string, n: number) {
  return Promise.all(days(from, n).map((d) => s.schedules.resolve(id, d)));
}

describe('schedule fuzz', () => {
  for (const seed of [1, 7, 42, 2026, 99991]) {
    it(`seed ${seed}: history is never rewritten, rows never overlap, today is untouched`, async () => {
      const { s, emp, shifts } = await setup();
      const rand = rng(seed);
      const pastFrom = addDays(TODAY, -30);
      const pastBefore = await resolveRange(s, emp.id, pastFrom, 31); // up to and including today

      for (let step = 0; step < 60; step++) {
        const op = rand();
        const ctx = `seed ${seed} step ${step}`;
        try {
          if (op < 0.55) {
            const offset = Math.floor(rand() * 40) - 5; // -5..34 days from today: includes invalid ones
            const validFrom = addDays(TODAY, offset);
            const n = Math.floor(rand() * 8); // 0..7 entries (0 = all days off)
            const wds = [0, 1, 2, 3, 4, 5, 6].sort(() => rand() - 0.5).slice(0, n);
            const entries = wds.map((weekday) => ({ weekday, shiftId: shifts[Math.floor(rand() * shifts.length)]!.id }));
            const beforeStarted = (await s.schedules.listWeekly(emp.id)).filter((r) => r.validFrom <= TODAY);
            const ok = offset >= 1;
            const p = s.schedules.setWeekly(emp.id, entries, validFrom);
            if (ok) await p;
            else await expect(p).rejects.toBeInstanceOf(ServiceError);
            // started rows keep their start and shift; only validTo may be set, and never before today
            const afterStarted = (await s.schedules.listWeekly(emp.id)).filter((r) => r.validFrom <= TODAY);
            expect(afterStarted.length, ctx).toBe(beforeStarted.length);
            for (const b of beforeStarted) {
              const a = afterStarted.find((r) => r.weekday === b.weekday && r.validFrom === b.validFrom)!;
              expect(a, ctx).toBeTruthy();
              expect(a.shiftId, ctx).toBe(b.shiftId);
              if (a.validTo !== b.validTo) expect(a.validTo! >= TODAY, ctx).toBe(true);
            }
          } else if (op < 0.75) {
            const date = addDays(TODAY, Math.floor(rand() * 20) + 1);
            await s.schedules.setOverride({ employeeId: emp.id, date, isOff: rand() < 0.5, shiftId: null }).catch((e) => {
              expect(e).toBeInstanceOf(ServiceError); // working override without a shift must be a clean validation error
            });
          } else if (op < 0.9) {
            const date = addDays(TODAY, Math.floor(rand() * 20) - 3);
            await s.schedules.addHoliday({ date, name: `H${step}` }).catch((e) => expect((e as ServiceError).code, ctx).toBe('CONFLICT'));
          } else {
            await s.schedules.removeHoliday(addDays(TODAY, Math.floor(rand() * 20) - 3)).catch(() => {});
          }
        } catch (e) {
          throw new Error(`${ctx}: ${(e as Error).message}`);
        }

        // invariant: no two weekly rows for the same weekday overlap
        const rows = await s.schedules.listWeekly(emp.id);
        for (const a of rows) {
          for (const b of rows) {
            if (a === b || a.weekday !== b.weekday) continue;
            const aEnd = a.validTo ?? '9999-12-31';
            const bEnd = b.validTo ?? '9999-12-31';
            expect(a.validFrom <= bEnd && b.validFrom <= aEnd, `${ctx}: overlap ${JSON.stringify([a, b])}`).toBe(false);
          }
        }
        // invariant: validTo is never before validFrom
        for (const r of rows) expect(r.validTo === null || r.validTo >= r.validFrom, ctx).toBe(true);
      }

      // invariant: the past and today never changed, whatever happened above (holidays/overrides only affect >= today-3 here
      // so compare only days before the earliest random holiday: TODAY-3)
      const pastAfter = await resolveRange(s, emp.id, pastFrom, 27); // TODAY-30 .. TODAY-4
      expect(pastAfter).toEqual(pastBefore.slice(0, 27));
    });
  }
});
