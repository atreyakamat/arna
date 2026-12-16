import { beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { ServiceError, type Services } from './types';

let s: Services;
beforeEach(() => {
  s = createInMemoryServices({ tempPassword: () => 'Temp-Pass-1', now: () => Date.UTC(2025, 11, 1, 6) });
});
const code = async (p: Promise<unknown>) => {
  try { await p; return 'OK'; } catch (e) { return e instanceof ServiceError ? e.code : 'OTHER'; }
};

describe('audit log', () => {
  it('records privileged actions newest first, with actor, and never secrets', async () => {
    await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
    const { profile } = await s.employees.provision({ fullName: 'Riya', phone: '9876543210' });
    const wp = await s.workplaces.create({ name: 'Shop', latitude: 15.5, longitude: 73.8 });
    await s.workplaces.assign(profile.id, wp.id);
    await s.employees.setActive(profile.id, false);
    const log = await s.audit.list();
    expect(log.map((e) => e.action)).toEqual([
      'employee.deactivate', 'workplace.assign', 'workplace.create', 'employee.create', 'auth.sign_in',
    ]);
    expect(log.every((e) => e.actorName === 'Demo Admin')).toBe(true);
    expect(JSON.stringify(log)).not.toContain('Temp-Pass-1');
    expect(JSON.stringify(log)).not.toContain(DEMO_ACCOUNTS.admin.password);
  });

  it('records schedule changes', async () => {
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
    const emp = (await s.employees.list()).find((p) => p.role === 'employee')!;
    const day = await s.schedules.createShift({ name: 'Day', startTime: '09:00', endTime: '18:00' });
    await s.schedules.setWeekly(emp.id, [{ weekday: 1, shiftId: day.id }], '2025-12-02');
    await s.schedules.addHoliday({ date: '2026-01-26', name: 'Republic Day' });
    await s.schedules.setOverride({ employeeId: emp.id, date: '2026-01-13', isOff: true, shiftId: null });
    await s.schedules.removeOverride(emp.id, '2026-01-13');
    await s.schedules.removeHoliday('2026-01-26');
    const actions = (await s.audit.list()).map((e) => e.action);
    for (const a of ['shift.create', 'schedule.set_weekly', 'holiday.add', 'schedule.set_override', 'schedule.remove_override', 'holiday.remove']) {
      expect(actions).toContain(a);
    }
  });

  it('does not log failed or no-op changes', async () => {
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
    const before = (await s.audit.list()).length;
    await code(s.employees.provision({ fullName: 'X', phone: '123' }));
    await code(s.schedules.createShift({ name: 'N', startTime: '22:00', endTime: '06:00' }));
    await s.schedules.removeHoliday('2030-01-01');
    expect((await s.audit.list()).length).toBe(before);
  });

  it('is management only', async () => {
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    expect(await code(s.audit.list())).toBe('FORBIDDEN');
    await s.auth.signOut();
    expect(await code(s.audit.list())).toBe('UNAUTHENTICATED');
  });
});
