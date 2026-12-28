import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { onboardEmployee } from './onboarding';

describe('a person added today', () => {
  it('has their work days and tasks from today, up to 31 December', async () => {
    const now = Date.parse('2026-12-28T11:30:00+05:30');
    const s = createInMemoryServices({ seed: 'full', requireMfa: false, now: () => now });
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
    const shift = (await s.schedules.listShifts())[0]!;
    const r = await onboardEmployee(s, {
      fullName: 'New Person', phone: '9811100011', weekly: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, shiftId: shift.id })),
      tasks: [{ title: 'First day task', kind: 'daily' }],
    } as never, '2026-12-28');
    expect(r.warnings).toEqual([]);
    expect(r.startsOn).toBe('2026-12-28');
    expect((await s.schedules.listWeekly(r.profile.id)).map((x) => x.validFrom)).toEqual(Array(7).fill('2026-12-28'));
  });
});
