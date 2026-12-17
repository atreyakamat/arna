import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { loadTeamToday } from './teamToday';

const NEAR = { latitude: 15.594, longitude: 73.8081 };
async function world(iso: string) {
  let t = Date.parse(iso);
  const s = createInMemoryServices({ seed: 'full', now: () => t });
  await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
  const me = s.auth.getSession()!.profileId;
  const [shop] = await s.workplaces.listForEmployee(me);
  const punch = (eventType: 'check_in' | 'check_out', key: string) =>
    s.attendance.record({ workplaceId: shop!.id, eventType, gpsState: 'ok', ...NEAR, idempotencyKey: key });
  const asAdmin = async () => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password); };
  return { s, punch, asAdmin, set: (x: string) => { t = Date.parse(x); }, now: () => t };
}

describe('loadTeamToday', () => {
  it('working day: not in yet -> working -> done, with counts', async () => {
    const w = await world('2026-12-16T09:00:00+05:30');
    await w.asAdmin();
    expect((await loadTeamToday(w.s, w.now())).counts).toMatchObject({ notIn: 1, working: 0, off: 0 });
    await w.s.auth.signOut(); await w.s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    w.set('2026-12-16T09:30:00+05:30');
    await w.punch('check_in', 'team-key-0001');
    await w.asAdmin();
    let t = await loadTeamToday(w.s, w.now());
    expect(t.rows[0]).toMatchObject({ status: 'working' });
    expect(t.counts).toMatchObject({ working: 1, notIn: 0, late: 1 });
    expect(t.rows[0]!.summary.late).toBe(true);
    await w.s.auth.signOut(); await w.s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    w.set('2026-12-16T17:30:00+05:30');
    await w.punch('check_out', 'team-key-0002');
    await w.asAdmin();
    t = await loadTeamToday(w.s, w.now());
    expect(t.rows[0]).toMatchObject({ status: 'done' });
    expect(t.rows[0]!.summary.workedMinutes).toBe(8 * 60);
  });
  it('Sunday is off, not "not in"; holiday too', async () => {
    for (const day of ['2026-12-20', '2026-12-19']) {
      const w = await world(`${day}T10:00:00+05:30`);
      await w.asAdmin();
      expect((await loadTeamToday(w.s, w.now())).counts).toMatchObject({ off: 1, notIn: 0 });
    }
  });
  it('someone who works on a day off is shown by what they did', async () => {
    const w = await world('2026-12-20T10:00:00+05:30');
    await w.punch('check_in', 'team-key-0003');
    await w.asAdmin();
    expect((await loadTeamToday(w.s, w.now())).rows[0]).toMatchObject({ status: 'working' });
  });
  it('employees cannot load the team view', async () => {
    const w = await world('2026-12-16T09:00:00+05:30');
    await expect(loadTeamToday(w.s, w.now())).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
