import { beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { ServiceError, type Services } from './types';

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof ServiceError ? e.code : 'OTHER';
  }
};

let s: Services;
const asAdmin = () => s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
const asSuper = () => s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
const asEmployee = () => s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
const employeeId = async () => {
  await asAdmin();
  const e = (await s.employees.list()).find((p) => p.role === 'employee')!;
  await s.auth.signOut();
  return e.id;
};

beforeEach(() => {
  s = createInMemoryServices({ tempPassword: () => 'Temp-Pass-1', now: () => Date.UTC(2025, 11, 1, 6) });
});

describe('auth', () => {
  it('signs in with any +91 format', async () => {
    expect((await s.auth.signIn('90000 00003', DEMO_ACCOUNTS.employee.password)).role).toBe('employee');
  });
  it('gives one error for wrong password and unknown phone', async () => {
    expect(await code(s.auth.signIn(DEMO_ACCOUNTS.employee.phone, 'nope'))).toBe('INVALID_CREDENTIALS');
    expect(await code(s.auth.signIn('9111111111', 'x'))).toBe('INVALID_CREDENTIALS');
  });
  it('blocks every service until the first-login password change is done', async () => {
    await asAdmin();
    await s.employees.provision({ fullName: 'New Hire', phone: '9876543210' });
    await s.auth.signOut();
    const session = await s.auth.signIn('9876543210', 'Temp-Pass-1');
    expect(session.mustChangePassword).toBe(true);
    expect(await code(s.workplaces.list())).toBe('PASSWORD_CHANGE_REQUIRED');
    expect(await code(s.schedules.listShifts())).toBe('PASSWORD_CHANGE_REQUIRED');
    expect(await code(s.auth.changePassword('short'))).toBe('VALIDATION');
    expect(await code(s.auth.changePassword('Temp-Pass-1'))).toBe('VALIDATION'); // must differ
    await s.auth.changePassword('Brand-New-9');
    expect(await code(s.workplaces.list())).toBe('OK');
    await s.auth.signOut();
    expect(await code(s.auth.signIn('9876543210', 'Temp-Pass-1'))).toBe('INVALID_CREDENTIALS');
  });
  it('requires a session', async () => {
    expect(await code(s.employees.list())).toBe('UNAUTHENTICATED');
  });
});

describe('employees', () => {
  it('employee cannot list or read others, can read self', async () => {
    const id = await employeeId();
    await asEmployee();
    expect(await code(s.employees.list())).toBe('FORBIDDEN');
    expect(await code(s.employees.get(id))).toBe('OK');
    expect(await code(s.employees.get('someone-else'))).toBe('FORBIDDEN');
    expect(await code(s.employees.provision({ fullName: 'X', phone: '9876543210' }))).toBe('FORBIDDEN');
  });
  it('rejects bad phone and duplicates', async () => {
    await asSuper();
    expect(await code(s.employees.provision({ fullName: 'X', phone: '12345' }))).toBe('VALIDATION');
    await s.employees.provision({ fullName: 'A', phone: '9876543210' });
    expect(await code(s.employees.provision({ fullName: 'B', phone: '+91 98765 43210' }))).toBe('CONFLICT');
  });
  it('only the Admin creates Super Users (20 Dec 2026); nobody can create a second Admin', async () => {
    await asSuper();
    expect(await code(s.employees.provision({ fullName: 'M', phone: '9876543211', role: 'super_user' }))).toBe('FORBIDDEN');
    expect(await code(s.employees.provision({ fullName: 'E', phone: '9876543213', role: 'employee' }))).toBe('OK');
    expect(await code(s.employees.provision({ fullName: 'A', phone: '9876543299', role: 'admin' }))).toBe('VALIDATION');
    await asAdmin();
    expect(await code(s.employees.provision({ fullName: 'M2', phone: '9876543212', role: 'super_user' }))).toBe('OK');
    expect(await code(s.employees.provision({ fullName: 'A', phone: '9876543298', role: 'admin' }))).toBe('VALIDATION');
  });
  it('deactivated users cannot sign in', async () => {
    const id = await employeeId();
    await asEmployee();
    await asSuper();
    await s.employees.setActive(id, false);
    expect(await code(s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password))).toBe('INVALID_CREDENTIALS');
  });
  it('cannot deactivate yourself; super user cannot deactivate an admin', async () => {
    const me = await asSuper();
    expect(await code(s.employees.setActive(me.profileId, false))).toBe('VALIDATION');
    await s.auth.signOut();
    await asAdmin();
    const adminId = (await s.auth.getSession())!.profileId;
    await asSuper();
    expect(await code(s.employees.setActive(adminId, false))).toBe('FORBIDDEN');
  });
});

describe('workplaces', () => {
  const wp = { name: 'Shop', latitude: 15.49, longitude: 73.83 };
  it('defaults radius to 200 m and validates coordinates', async () => {
    await asSuper();
    expect((await s.workplaces.create(wp)).geofenceRadiusM).toBe(200);
    expect(await code(s.workplaces.create({ ...wp, latitude: 95 }))).toBe('VALIDATION');
    expect(await code(s.workplaces.create({ ...wp, geofenceRadiusM: 0 }))).toBe('VALIDATION');
  });
  it('employee sees only assigned workplaces, many allowed, cannot manage', async () => {
    const id = await employeeId();
    await asSuper();
    const a = await s.workplaces.create({ ...wp, name: 'A' });
    const b = await s.workplaces.create({ ...wp, name: 'B' });
    await s.workplaces.create({ ...wp, name: 'C' });
    await s.workplaces.assign(id, a.id);
    await s.workplaces.assign(id, b.id);
    await asEmployee();
    expect((await s.workplaces.list()).map((w) => w.name).sort()).toEqual(['A', 'B']);
    expect(await code(s.workplaces.create(wp))).toBe('FORBIDDEN');
    expect(await code(s.workplaces.assign(id, a.id))).toBe('FORBIDDEN');
  });
  it('lists assignments for management only', async () => {
    const id = await employeeId();
    await asSuper();
    const a = await s.workplaces.create(wp);
    await s.workplaces.assign(id, a.id);
    expect(await s.workplaces.listAssignments()).toContainEqual({ employeeId: id, workplaceId: a.id });
    await asEmployee();
    expect(await code(s.workplaces.listAssignments())).toBe('FORBIDDEN');
  });
  it('update keeps validation and can deactivate', async () => {
    await asSuper();
    const w = await s.workplaces.create(wp);
    expect((await s.workplaces.update(w.id, { geofenceRadiusM: 350 })).geofenceRadiusM).toBe(350);
    expect(await code(s.workplaces.update(w.id, { longitude: 999 }))).toBe('VALIDATION');
    expect((await s.workplaces.update(w.id, { isActive: false })).isActive).toBe(false);
  });
});

describe('schedules', () => {
  it('weekly pattern, holiday and override resolve for an employee', async () => {
    const id = await employeeId();
    await asSuper();
    const day = await s.schedules.createShift({ name: 'Day', startTime: '09:00', endTime: '18:00' });
    await s.schedules.setWeekly(id, [1, 2, 3, 4, 5].map((weekday) => ({ weekday, shiftId: day.id })), '2025-12-02');
    await s.schedules.addHoliday({ date: '2026-01-26', name: 'Republic Day' });
    await s.schedules.setOverride({ employeeId: id, date: '2026-01-13', isOff: true, shiftId: null });
    expect(await s.schedules.resolve(id, '2026-01-12')).toMatchObject({ kind: 'working' });
    expect(await s.schedules.resolve(id, '2026-01-13')).toEqual({ kind: 'off', reason: 'override' });
    expect(await s.schedules.resolve(id, '2026-01-26')).toEqual({ kind: 'off', reason: 'holiday' });
    expect(await s.schedules.resolve(id, '2026-01-17')).toEqual({ kind: 'off', reason: 'weekly_off' });
  });
  it('schedule change applies going forward and keeps history', async () => {
    const id = await employeeId();
    await asSuper();
    const day = await s.schedules.createShift({ name: 'Day', startTime: '09:00', endTime: '18:00' });
    const late = await s.schedules.createShift({ name: 'Late', startTime: '12:00', endTime: '20:00' });
    await s.schedules.setWeekly(id, [{ weekday: 1, shiftId: day.id }], '2025-12-02');
    await s.schedules.setWeekly(id, [{ weekday: 1, shiftId: late.id }], '2025-12-15');
    expect(await s.schedules.resolve(id, '2025-12-08')).toMatchObject({ shiftId: day.id });
    expect(await s.schedules.resolve(id, '2025-12-15')).toMatchObject({ shiftId: late.id });
  });
  it('lists overrides for self or management, replaces on the same date', async () => {
    const id = await employeeId();
    await asSuper();
    await s.schedules.setOverride({ employeeId: id, date: '2026-03-02', isOff: true, shiftId: null });
    const day = await s.schedules.createShift({ name: 'Day', startTime: '09:00', endTime: '18:00' });
    await s.schedules.setOverride({ employeeId: id, date: '2026-03-02', isOff: false, shiftId: day.id });
    expect(await s.schedules.listOverrides(id)).toEqual([{ employeeId: id, date: '2026-03-02', isOff: false, shiftId: day.id }]);
    await asEmployee();
    expect(await code(s.schedules.listOverrides(id))).toBe('OK');
    expect(await code(s.schedules.listOverrides('other'))).toBe('FORBIDDEN');
  });
  it('rejects overnight shifts, duplicate weekdays, unknown shifts', async () => {
    const id = await employeeId();
    await asSuper();
    expect(await code(s.schedules.createShift({ name: 'N', startTime: '22:00', endTime: '06:00' }))).toBe('VALIDATION');
    const day = await s.schedules.createShift({ name: 'Day', startTime: '09:00', endTime: '18:00' });
    expect(await code(s.schedules.setWeekly(id, [{ weekday: 1, shiftId: day.id }, { weekday: 1, shiftId: day.id }], '2025-12-02'))).toBe('VALIDATION');
    expect(await code(s.schedules.setWeekly(id, [{ weekday: 1, shiftId: 'nope' }], '2025-12-02'))).toBe('NOT_FOUND');
  });
  it("employee can resolve own day but not another's, and cannot edit", async () => {
    const id = await employeeId();
    await asEmployee();
    expect(await code(s.schedules.resolve(id, '2026-01-12'))).toBe('OK');
    expect(await code(s.schedules.resolve('other', '2026-01-12'))).toBe('FORBIDDEN');
    expect(await code(s.schedules.createShift({ name: 'D', startTime: '09:00', endTime: '18:00' }))).toBe('FORBIDDEN');
    expect(await code(s.schedules.addHoliday({ date: '2026-01-26', name: 'x' }))).toBe('FORBIDDEN');
  });
});
