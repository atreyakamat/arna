import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';

// Mirrors migration 0061. Wed 16 Dec 2026; the demo person works Mon-Sat 09:00-18:00.
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
async function world() {
  let t = at('2026-12-16', '10:00');
  const s = createInMemoryServices({ seed: 'full', now: () => t });
  const as = async (who: 'admin' | 'superUser' | 'employee') => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password); };
  await as('employee');
  return { s, as, go: (d: string, h: string) => { t = at(d, h); } };
}

describe('audit fixes (0061)', () => {
  it('taking back leave that has started keeps the days already taken as leave and tells the person', async () => {
    const { s, as, go } = await world();
    const l = await s.leave.request({ startDate: '2026-12-21', endDate: '2026-12-24', reason: 'Trip' });
    await as('admin');
    await s.leave.decide({ id: l.id, approve: true });
    go('2026-12-23', '08:00');
    expect(await s.leave.cancel(l.id)).toMatchObject({ status: 'approved', endDate: '2026-12-22', paidDays: 2, unpaidDays: 0 });
    await as('employee');
    expect((await s.leave.balance())[0]).toMatchObject({ used: 2 });
    expect((await s.notifications.listMine())[0]).toMatchObject({ kind: 'leave_decision', title: 'Your casual leave was shortened' });
    go('2026-12-28', '08:00');
    await as('admin');
    await expect(s.leave.cancel(l.id)).rejects.toMatchObject({ code: 'CONFLICT', message: 'These days have already been taken' });
  });
  it('a correction tells every manager, and the answer reaches the person', async () => {
    const { s, as } = await world();
    const c = await s.attendance.requestCorrection({ attendanceEventId: null, eventType: 'check_in', requestedTime: '2026-12-15T03:30:00.000Z', reason: 'Forgot to tap' });
    for (const who of ['admin', 'superUser'] as const) {
      await as(who);
      expect((await s.notifications.listMine()).some((n) => n.kind === 'correction_request' && n.entityId === c.id)).toBe(true);
    }
    await s.attendance.decideCorrection({ id: c.id, approve: false, note: 'Not that day' });
    await as('employee');
    expect((await s.notifications.listMine())[0]).toMatchObject({ kind: 'correction_decision', title: 'Your correction was not approved', body: 'Not that day' });
  });
});
