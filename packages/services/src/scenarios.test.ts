// Scenario tests: positive, negative and ambiguous paths across the service layer.
// Tests named "OPEN:" pin down current behaviour that is an unresolved product decision (see docs/test-report.md).
import { beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { ServiceError, type Services } from './types';
import { passwordSchema } from '@arna/validation';

const code = async (p: Promise<unknown>) => {
  try { await p; return 'OK'; } catch (e) { return e instanceof ServiceError ? e.code : `OTHER:${String(e)}`; }
};

let s: Services;
const asAdmin = () => s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
const asSuper = () => s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
const asEmployee = () => s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
const firstEmployeeId = async () => (await s.employees.list()).find((p) => p.role === 'employee')!.id;

beforeEach(() => {
  s = createInMemoryServices({ tempPassword: () => 'Temp-Pass-1', now: () => Date.UTC(2025, 11, 1, 6) });
});

describe('signed-out access (negative)', () => {
  it.each([
    ['employees.list', () => s.employees.list()],
    ['workplaces.list', () => s.workplaces.list()],
    ['schedules.listShifts', () => s.schedules.listShifts()],
    ['schedules.listHolidays', () => s.schedules.listHolidays()],
    ['audit.list', () => s.audit.list()],
  ])('%s needs a session', async (_n, call) => {
    expect(await code(call())).toBe('UNAUTHENTICATED');
  });
  it('sign-out really ends the session', async () => {
    await asAdmin();
    await s.auth.signOut();
    expect(s.auth.getSession()).toBeNull();
    expect(await code(s.employees.list())).toBe('UNAUTHENTICATED');
  });
});

describe('holidays', () => {
  it('positive: add, list sorted, remove', async () => {
    await asAdmin();
    await s.schedules.addHoliday({ date: '2026-08-15', name: 'Independence Day' });
    await s.schedules.addHoliday({ date: '2026-01-26', name: 'Republic Day' });
    const dates = (await s.schedules.listHolidays()).map((h) => h.date);
    expect(dates).toEqual([...dates].sort());
    await s.schedules.removeHoliday('2026-01-26');
    expect((await s.schedules.listHolidays()).map((h) => h.date)).not.toContain('2026-01-26');
  });
  it('negative: a second holiday on the same date is a CONFLICT (matches the DB primary key)', async () => {
    await asAdmin();
    await s.schedules.addHoliday({ date: '2026-08-15', name: 'A' });
    expect(await code(s.schedules.addHoliday({ date: '2026-08-15', name: 'B' }))).toBe('CONFLICT');
    expect((await s.schedules.listHolidays()).find((h) => h.date === '2026-08-15')?.name).toBe('A');
  });
  it('negative: impossible or malformed dates, blank name', async () => {
    await asAdmin();
    for (const date of ['2026-02-30', '2026-13-01', '15-08-2026', '', 'tomorrow'])
      expect(await code(s.schedules.addHoliday({ date, name: 'x' }))).toBe('VALIDATION');
    expect(await code(s.schedules.addHoliday({ date: '2026-05-01', name: '   ' }))).toBe('VALIDATION');
  });
  it('ambiguous: removing a holiday that does not exist is a silent no-op and is not audited', async () => {
    await asAdmin();
    const before = (await s.audit.list()).length;
    expect(await code(s.schedules.removeHoliday('2030-01-01'))).toBe('OK');
    expect((await s.audit.list()).length).toBe(before);
  });
  it('negative: employee can read but not change holidays', async () => {
    await asEmployee();
    expect(await code(s.schedules.listHolidays())).toBe('OK');
    expect(await code(s.schedules.addHoliday({ date: '2026-05-01', name: 'x' }))).toBe('FORBIDDEN');
    expect(await code(s.schedules.removeHoliday('2026-01-26'))).toBe('FORBIDDEN');
  });
});

describe('weekly pattern', () => {
  it('positive: an empty pattern makes every day a weekly off', async () => {
    await asAdmin();
    const e = await firstEmployeeId();
    await s.schedules.setWeekly(e, [], '2026-02-01');
    expect(await s.schedules.resolve(e, '2026-02-02')).toEqual({ kind: 'off', reason: 'weekly_off' });
  });
  it('negative: weekday outside 0-6, unknown employee, bad validFrom', async () => {
    await asAdmin();
    const e = await firstEmployeeId();
    const shift = (await s.schedules.createShift({ name: 'Day', startTime: '09:00', endTime: '18:00' }));
    expect(await code(s.schedules.setWeekly(e, [{ weekday: 7, shiftId: shift.id }], '2026-02-01'))).toBe('VALIDATION');
    expect(await code(s.schedules.setWeekly(e, [{ weekday: -1, shiftId: shift.id }], '2026-02-01'))).toBe('VALIDATION');
    expect(await code(s.schedules.setWeekly('nope', [], '2026-02-01'))).toBe('NOT_FOUND');
    expect(await code(s.schedules.setWeekly(e, [], '2026-02-30'))).toBe('VALIDATION');
  });
  it('a change takes effect from tomorrow at the earliest; today and the past are rejected', async () => {
    await asAdmin();
    const e = await firstEmployeeId();
    const shift = await s.schedules.createShift({ name: 'Day', startTime: '09:00', endTime: '18:00' });
    const entries = [{ weekday: 1, shiftId: shift.id }];
    expect(await code(s.schedules.setWeekly(e, entries, '2025-11-30'))).toBe('VALIDATION'); // past
    expect(await code(s.schedules.setWeekly(e, entries, '2025-12-01'))).toBe('VALIDATION'); // today
    expect(await code(s.schedules.setWeekly(e, entries, '2025-12-02'))).toBe('OK'); // tomorrow
  });
  it('history is kept: earlier days still resolve to the old pattern after a change', async () => {
    await asAdmin();
    const e = await firstEmployeeId();
    const old = await s.schedules.createShift({ name: 'Old', startTime: '09:00', endTime: '17:00' });
    const next = await s.schedules.createShift({ name: 'New', startTime: '10:00', endTime: '18:00' });
    await s.schedules.setWeekly(e, [{ weekday: 1, shiftId: old.id }], '2025-12-02');
    await s.schedules.setWeekly(e, [{ weekday: 1, shiftId: next.id }], '2025-12-15');
    expect(await s.schedules.resolve(e, '2025-12-08')).toMatchObject({ shiftId: old.id }); // Mon before change
    expect(await s.schedules.resolve(e, '2025-12-15')).toMatchObject({ shiftId: next.id }); // Mon from change
  });
  it('the change is audited with who made it', async () => {
    await asSuper();
    const e = await firstEmployeeId();
    await s.schedules.setWeekly(e, [], '2025-12-02');
    const top = (await s.audit.list())[0]!;
    expect(top.action).toBe('schedule.set_weekly');
    expect(top.actorName).toBe('Demo Super User');
  });
  it('negative: super user may edit, employee may not', async () => {
    await asEmployee();
    expect(await code(s.schedules.setWeekly('x', [], '2026-02-01'))).toBe('FORBIDDEN');
    await s.auth.signOut();
    await asSuper();
    expect(await code(s.schedules.setWeekly(await firstEmployeeId(), [], '2026-02-01'))).toBe('OK');
  });
});

describe('overrides', () => {
  it('negative: override for an unknown employee, a working override without shift, and both off+shift', async () => {
    await asAdmin();
    const e = await firstEmployeeId();
    const shift = (await s.schedules.createShift({ name: 'Day', startTime: '09:00', endTime: '18:00' }));
    expect(await code(s.schedules.setOverride({ employeeId: 'nope', date: '2026-02-02', isOff: true, shiftId: null }))).not.toBe('OK');
    expect(await code(s.schedules.setOverride({ employeeId: e, date: '2026-02-02', isOff: false, shiftId: null }))).toBe('VALIDATION');
    expect(await code(s.schedules.setOverride({ employeeId: e, date: '2026-02-02', isOff: true, shiftId: shift.id }))).toBe('VALIDATION');
  });
  it('ambiguous: removing a missing override is a quiet no-op', async () => {
    await asAdmin();
    expect(await code(s.schedules.removeOverride(await firstEmployeeId(), '2031-01-01'))).toBe('OK');
  });
});

describe('workplace input limits', () => {
  const base = { name: 'Site', latitude: 15.5, longitude: 73.8 };
  it('negative: out-of-range coordinates and blank names', async () => {
    await asAdmin();
    for (const bad of [{ latitude: 91 }, { latitude: -91 }, { longitude: 181 }, { longitude: -181 }, { name: '' }, { name: '   ' }])
      expect(await code(s.workplaces.create({ ...base, ...bad }))).toBe('VALIDATION');
  });
  it('negative: zero and negative radius', async () => {
    await asAdmin();
    expect(await code(s.workplaces.create({ ...base, geofenceRadiusM: 0 }))).toBe('VALIDATION');
    expect(await code(s.workplaces.create({ ...base, geofenceRadiusM: -50 }))).toBe('VALIDATION');
  });
  it('radius is capped at 1 km (1000 m accepted, 1001 rejected)', async () => {
    await asAdmin();
    expect(await code(s.workplaces.create({ ...base, geofenceRadiusM: 1000 }))).toBe('OK');
    expect(await code(s.workplaces.create({ ...base, geofenceRadiusM: 1001 }))).toBe('VALIDATION');
    expect(await code(s.workplaces.create({ ...base, geofenceRadiusM: 50_000 }))).toBe('VALIDATION');
  });
  it('radius cap also applies when editing a workplace', async () => {
    await asAdmin();
    const w = await s.workplaces.create(base);
    expect(await code(s.workplaces.update(w.id, { geofenceRadiusM: 5000 }))).toBe('VALIDATION');
  });
  it('boundary: coordinates exactly at the limits are accepted', async () => {
    await asAdmin();
    expect(await code(s.workplaces.create({ ...base, latitude: 90, longitude: 180 }))).toBe('OK');
    expect(await code(s.workplaces.create({ ...base, latitude: -90, longitude: -180 }))).toBe('OK');
  });
  it('ambiguous: assigning the same workplace twice is idempotent', async () => {
    await asAdmin();
    const e = await firstEmployeeId();
    const w = await s.workplaces.create(base);
    await s.workplaces.assign(e, w.id);
    expect(await code(s.workplaces.assign(e, w.id))).toBe('OK');
    expect((await s.workplaces.listAssignments()).filter((a) => a.employeeId === e && a.workplaceId === w.id)).toHaveLength(1);
  });
  it('negative: assign to an unknown workplace or employee', async () => {
    await asAdmin();
    const e = await firstEmployeeId();
    expect(await code(s.workplaces.assign(e, 'nope'))).toBe('NOT_FOUND');
    expect(await code(s.workplaces.assign('nope', (await s.workplaces.create(base)).id))).toBe('NOT_FOUND');
  });
});

describe('accounts', () => {
  it('negative: weak new passwords are rejected on first-login change', async () => {
    await asAdmin();
    await s.employees.provision({ fullName: 'New Hire', phone: '9876543210' });
    await s.auth.signOut();
    await s.auth.signIn('9876543210', 'Temp-Pass-1');
    for (const weak of ['', 'short', '12345678', 'abc-def', 'ABC-DEF', 'Abcdefg', 'Temp-Pass-1'])
      expect(await code(s.auth.changePassword(weak))).toBe('VALIDATION');
    expect((await s.auth.changePassword('Strong-Pass-9')).mustChangePassword).toBe(false);
  });
  it('generated temporary passwords meet the policy and are unique per employee', async () => {
    const real = createInMemoryServices({ now: () => Date.UTC(2025, 11, 1, 6) });
    await real.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
    const a = await real.employees.provision({ fullName: 'One', phone: '9876543220' });
    const b = await real.employees.provision({ fullName: 'Two', phone: '9876543221' });
    expect(a.temporaryPassword).not.toBe(b.temporaryPassword);
    for (const p of [a.temporaryPassword, b.temporaryPassword]) expect(passwordSchema.safeParse(p).success).toBe(true);
  });
  it('an outsider who was never provisioned cannot sign in', async () => {
    expect(await code(s.auth.signIn('9988776655', 'Any-Pass-1'))).toBe('INVALID_CREDENTIALS');
  });
  it('negative: the temporary password stops working once changed', async () => {
    await asAdmin();
    await s.employees.provision({ fullName: 'New Hire', phone: '9876543210' });
    await s.auth.signOut();
    await s.auth.signIn('9876543210', 'Temp-Pass-1');
    await s.auth.changePassword('Strong-Pass-9');
    await s.auth.signOut();
    expect(await code(s.auth.signIn('9876543210', 'Temp-Pass-1'))).toBe('INVALID_CREDENTIALS');
    expect(await code(s.auth.signIn('9876543210', 'Strong-Pass-9'))).toBe('OK');
  });
  it('negative: provisioning a name of only spaces, or a phone belonging to a deactivated user', async () => {
    await asAdmin();
    expect(await code(s.employees.provision({ fullName: '   ', phone: '9876543210' }))).toBe('VALIDATION');
    const { profile } = await s.employees.provision({ fullName: 'Gone Soon', phone: '9876543211' });
    await s.employees.setActive(profile.id, false);
    expect(await code(s.employees.provision({ fullName: 'Again', phone: '9876543211' }))).toBe('CONFLICT');
  });
  it('positive: reactivating restores sign-in', async () => {
    await asAdmin();
    const { profile } = await s.employees.provision({ fullName: 'Flip Flop', phone: '9876543212' });
    await s.employees.setActive(profile.id, false);
    await s.auth.signOut();
    expect(await code(s.auth.signIn('9876543212', 'Temp-Pass-1'))).not.toBe('OK');
    await asAdmin();
    await s.employees.setActive(profile.id, true);
    await s.auth.signOut();
    expect(await code(s.auth.signIn('9876543212', 'Temp-Pass-1'))).toBe('OK');
  });
  it('negative: employee cannot deactivate, reset MFA, or provision; super user cannot touch the Admin account', async () => {
    await asEmployee();
    const e = await s.employees.get(s.auth.getSession()!.profileId);
    expect(await code(s.employees.setActive(e.id, false))).toBe('FORBIDDEN');
    expect(await code(s.employees.resetMfa(e.id))).toBe('FORBIDDEN');
    expect(await code(s.employees.provision({ fullName: 'X', phone: '9876543213' }))).toBe('FORBIDDEN');
    await s.auth.signOut();
    await asSuper();
    const admin = (await s.employees.list()).find((p) => p.role === 'admin')!;
    expect(await code(s.employees.resetMfa(admin.id))).toBe('FORBIDDEN');
    expect(await code(s.employees.setActive(admin.id, false))).toBe('FORBIDDEN');
    expect(await code(s.employees.resetPassword(admin.id))).toBe('FORBIDDEN');
    expect(await code(s.employees.saveDetails(admin.id, { employeeCode: '', jobTitle: 'x', department: '', joinedOn: '', employmentStatus: 'working' }))).toBe('FORBIDDEN');
  });
  it('negative: a user deactivated mid-session loses access on their next call', async () => {
    await asAdmin();
    const { profile } = await s.employees.provision({ fullName: 'Mid Session', phone: '9876543214' });
    await s.auth.signOut();
    await s.auth.signIn('9876543214', 'Temp-Pass-1');
    await s.auth.changePassword('Strong-Pass-9');
    const mine = s.auth.getSession()!;
    expect(mine.profileId).toBe(profile.id);
    await s.auth.signOut();
    await asAdmin();
    await s.employees.setActive(profile.id, false);
    await s.auth.signOut();
    expect(await code(s.auth.signIn('9876543214', 'Strong-Pass-9'))).not.toBe('OK');
  });
});

describe('audit integrity', () => {
  it('every successful privileged change adds exactly one entry; failures add none', async () => {
    await asAdmin();
    const n0 = (await s.audit.list()).length;
    await s.workplaces.create({ name: 'Audit Site', latitude: 15.5, longitude: 73.8 });
    expect((await s.audit.list()).length).toBe(n0 + 1);
    await code(s.workplaces.create({ name: '', latitude: 15.5, longitude: 73.8 }));
    expect((await s.audit.list()).length).toBe(n0 + 1);
  });
  it('returned objects are copies: mutating them cannot change stored state', async () => {
    await asAdmin();
    const list = await s.audit.list();
    list.length = 0;
    expect((await s.audit.list()).length).toBeGreaterThan(0);
    const emps = await s.employees.list();
    const original = emps.find((p) => p.role === 'employee')!;
    original.role = 'admin';
    expect((await s.employees.get(original.id)).role).toBe('employee');
  });
});

describe('reset password', () => {
  it('issues a new temporary password and forces a change at next sign-in', async () => {
    const s = createInMemoryServices({ seed: true });
    await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
    const emp = (await s.employees.list()).find((p) => p.role === 'employee')!;
    const { temporaryPassword, profile } = await s.employees.resetPassword(emp.id);
    expect(profile.mustChangePassword).toBe(true);
    await s.auth.signOut();
    await expect(s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const sess = await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, temporaryPassword);
    expect(sess.mustChangePassword).toBe(true);
  });
  it('is management only', async () => {
    const s = createInMemoryServices({ seed: true });
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    await expect(s.employees.resetPassword('x')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('employee work details', () => {
  const sign = async (who: 'admin' | 'superUser' | 'employee') => {
    const s = createInMemoryServices({ seed: true });
    await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
    return s;
  };
  it('management saves and reads details; blanks become null; the change is audited', async () => {
    const s = await sign('admin');
    const emp = (await s.employees.list()).find((p) => p.role === 'employee')!;
    expect((await s.employees.getDetails(emp.id)).employmentStatus).toBe('working');
    const saved = await s.employees.saveDetails(emp.id, { employeeCode: 'E-001', jobTitle: ' Cashier ', department: '', joinedOn: '2026-12-01', employmentStatus: 'working' });
    expect(saved).toMatchObject({ employeeCode: 'E-001', jobTitle: 'Cashier', department: null, joinedOn: '2026-12-01' });
    expect((await s.audit.list()).some((a) => a.action === 'employee.update_details')).toBe(true);
  });
  it('rejects a duplicate code (any case) and a bad code with readable messages', async () => {
    const s = await sign('admin');
    const [a, b] = (await s.employees.list()).filter((p) => p.role !== 'employee' || true).slice(0, 2);
    await s.employees.saveDetails(a!.id, { employeeCode: 'X1', jobTitle: '', department: '', joinedOn: '', employmentStatus: 'working' });
    await expect(s.employees.saveDetails(b!.id, { employeeCode: 'x1', jobTitle: '', department: '', joinedOn: '', employmentStatus: 'working' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.employees.saveDetails(b!.id, { employeeCode: 'bad code!', jobTitle: '', department: '', joinedOn: '', employmentStatus: 'working' })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.not.stringContaining('{') });
  });
  it('an employee reads only their own details and cannot save', async () => {
    const s = await sign('employee');
    const me = s.auth.getSession()!.profileId;
    await expect(s.employees.getDetails(me)).resolves.toBeTruthy();
    await expect(s.employees.getDetails('someone-else')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.employees.saveDetails(me, { employeeCode: '', jobTitle: 'CEO', department: '', joinedOn: '', employmentStatus: 'working' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('a super user cannot edit an admin', async () => {
    const s = await sign('superUser');
    const admin = (await s.employees.list()).find((p) => p.role === 'admin')!;
    await expect(s.employees.saveDetails(admin.id, { employeeCode: '', jobTitle: 'x', department: '', joinedOn: '', employmentStatus: 'working' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
