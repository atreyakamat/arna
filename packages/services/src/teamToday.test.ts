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
  it('Sunday is off, not "not in"; a public holiday is a working day', async () => {
    for (const [day, counts] of [['2026-12-20', { off: 1, notIn: 0 }], ['2026-12-19', { off: 0, notIn: 1 }]] as const) {
      const w = await world(`${day}T10:00:00+05:30`);
      await w.asAdmin();
      expect((await loadTeamToday(w.s, w.now())).counts).toMatchObject(counts);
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

  describe('on leave versus day off', () => {
    // Employee asks on Wed 16 Dec for Sat 26 - Mon 28 Dec; Sunday 27 Dec is the weekly day off.
    async function leaveWorld() {
      const w = await world('2026-12-16T10:00:00+05:30');
      const leave = await w.s.leave.request({ startDate: '2026-12-26', endDate: '2026-12-28', reason: 'Family function' });
      await w.asAdmin();
      return { ...w, leave };
    }
    it('approved leave shows On leave; the weekly day off inside the same leave still shows Day off', async () => {
      const w = await leaveWorld();
      await w.s.leave.decide({ id: w.leave.id, approve: true });
      w.set('2026-12-26T10:00:00+05:30'); // Saturday, normally a working day
      let t = await loadTeamToday(w.s, w.now());
      expect(t.rows[0]!.status).toBe('on_leave');
      expect(t.counts).toMatchObject({ onLeave: 1, off: 0, notIn: 0 });
      w.set('2026-12-27T10:00:00+05:30'); // Sunday: weekly day off
      t = await loadTeamToday(w.s, w.now());
      expect(t.rows[0]!.status).toBe('off');
      expect(t.counts).toMatchObject({ onLeave: 0, off: 1 });
    });
    it('a pending, rejected or cancelled request is not "On leave"', async () => {
      const w = await leaveWorld();
      w.set('2026-12-26T10:00:00+05:30');
      expect((await loadTeamToday(w.s, w.now())).rows[0]!.status).toBe('not_in'); // still pending
      w.set('2026-12-16T10:00:00+05:30');
      await w.s.leave.decide({ id: w.leave.id, approve: false, note: 'Busy week' });
      w.set('2026-12-26T10:00:00+05:30');
      expect((await loadTeamToday(w.s, w.now())).rows[0]!.status).toBe('not_in');
    });
    it('someone on approved leave who checks in anyway is shown by what they did', async () => {
      const w = await leaveWorld();
      await w.s.leave.decide({ id: w.leave.id, approve: true });
      await w.s.auth.signOut(); await w.s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
      w.set('2026-12-26T09:05:00+05:30');
      await w.punch('check_in', 'leave-key-0001');
      await w.asAdmin();
      expect((await loadTeamToday(w.s, w.now())).rows[0]!.status).toBe('working');
    });
    it('the day after the leave ends the person is expected again', async () => {
      const w = await leaveWorld();
      await w.s.leave.decide({ id: w.leave.id, approve: true });
      w.set('2026-12-29T10:00:00+05:30'); // Tuesday
      expect((await loadTeamToday(w.s, w.now())).rows[0]!.status).toBe('not_in');
    });
    it('a public holiday inside approved leave counts as leave', async () => {
      const w = await world('2026-12-16T10:00:00+05:30');
      const l = await w.s.leave.request({ startDate: '2026-12-19', endDate: '2026-12-21', reason: 'Short trip' });
      await w.asAdmin();
      await w.s.leave.decide({ id: l.id, approve: true });
      w.set('2026-12-19T10:00:00+05:30'); // Goa Liberation Day
      expect((await loadTeamToday(w.s, w.now())).rows[0]!.status).toBe('on_leave');
      w.set('2026-12-21T10:00:00+05:30'); // Monday, leave day
      expect((await loadTeamToday(w.s, w.now())).rows[0]!.status).toBe('on_leave');
    });
  });
});
