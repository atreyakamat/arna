import { beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import type { Services } from './types';

let s: Services;
const NOW = Date.parse('2026-12-16T10:00:00+05:30');
beforeEach(async () => {
  s = createInMemoryServices({ seed: 'full', now: () => NOW });
  await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
});

describe('editing shifts and holidays (M15)', () => {
  it('a shift can be renamed and its times changed', async () => {
    const sh = await s.schedules.createShift({ name: 'Evening', startTime: '12:00', endTime: '20:00', graceMinutes: 5 });
    const out = await s.schedules.updateShift(sh.id, { name: 'Late evening', startTime: '14:00', endTime: '22:00', graceMinutes: 15 });
    expect(out).toMatchObject({ id: sh.id, name: 'Late evening', startTime: '14:00', graceMinutes: 15 });
    expect((await s.schedules.listShifts()).find((x) => x.id === sh.id)?.name).toBe('Late evening');
  });
  it('an overnight shift edit is refused with the same plain message', async () => {
    const sh = await s.schedules.createShift({ name: 'Evening', startTime: '12:00', endTime: '20:00', graceMinutes: 5 });
    await expect(s.schedules.updateShift(sh.id, { name: 'Night', startTime: '22:00', endTime: '06:00', graceMinutes: 5 })).rejects.toMatchObject({ code: 'VALIDATION' });
  });
  it('an unused shift is removed; one still on someone\'s work days is refused', async () => {
    const spare = await s.schedules.createShift({ name: 'Spare', startTime: '12:00', endTime: '20:00', graceMinutes: 5 });
    await s.schedules.removeShift(spare.id);
    expect((await s.schedules.listShifts()).some((x) => x.id === spare.id)).toBe(false);
    const day = (await s.schedules.listShifts()).find((x) => x.name === 'Day')!;
    await expect(s.schedules.removeShift(day.id)).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('still used by 1 person') });
  });
  it('a shift used only by a future one-off change is also protected', async () => {
    const odd = await s.schedules.createShift({ name: 'Odd', startTime: '12:00', endTime: '20:00', graceMinutes: 5 });
    const emp = (await s.employees.list()).find((p) => p.role === 'employee')!;
    await s.schedules.setOverride({ employeeId: emp.id, date: '2026-12-22', isOff: false, shiftId: odd.id });
    await expect(s.schedules.removeShift(odd.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.schedules.removeOverride(emp.id, '2026-12-22');
    await s.schedules.removeShift(odd.id);
  });
  it('an employee cannot edit or remove shifts', async () => {
    const day = (await s.schedules.listShifts())[0]!;
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    await expect(s.schedules.updateShift(day.id, { name: 'x', startTime: '09:00', endTime: '10:00', graceMinutes: 0 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.schedules.removeShift(day.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.schedules.updateHoliday('2026-12-19', { date: '2026-12-19', name: 'x' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('a holiday can change name and date; moving onto another holiday is a conflict', async () => {
    const out = await s.schedules.updateHoliday('2026-12-19', { date: '2026-12-20', name: 'Goa Liberation Day (moved)' });
    expect(out.date).toBe('2026-12-20');
    const list = await s.schedules.listHolidays();
    expect(list.some((h) => h.date === '2026-12-19')).toBe(false);
    expect(list.find((h) => h.date === '2026-12-20')?.name).toBe('Goa Liberation Day (moved)');
    await expect(s.schedules.updateHoliday('2026-12-20', { date: '2026-01-26', name: 'x' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.schedules.updateHoliday('2030-01-01', { date: '2030-01-02', name: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('edits are audited', async () => {
    const sh = await s.schedules.createShift({ name: 'Evening', startTime: '12:00', endTime: '20:00', graceMinutes: 5 });
    await s.schedules.updateShift(sh.id, { name: 'Evening 2', startTime: '12:00', endTime: '20:00', graceMinutes: 5 });
    await s.schedules.updateHoliday('2026-12-19', { date: '2026-12-19', name: 'Renamed' });
    const actions = (await s.audit.list()).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['shift.update', 'holiday.update']));
  });
});

describe('contact email (M9)', () => {
  it('management saves it with the details; saving details without it keeps it', async () => {
    const emp = (await s.employees.list()).find((p) => p.role === 'employee')!;
    const base = { employeeCode: '', jobTitle: '', department: '', joinedOn: '', employmentStatus: 'working' as const };
    const a = await s.employees.saveDetails(emp.id, { ...base, contactEmail: '  Asha@Example.COM ' });
    expect(a.contactEmail).toBe('asha@example.com');
    const b = await s.employees.saveDetails(emp.id, { ...base, jobTitle: 'Cashier' });
    expect(b.contactEmail).toBe('asha@example.com');
    const c = await s.employees.saveDetails(emp.id, { ...base, contactEmail: '' });
    expect(c.contactEmail).toBeNull();
  });
  it('a bad address is refused with a plain message', async () => {
    const emp = (await s.employees.list()).find((p) => p.role === 'employee')!;
    await expect(s.employees.saveDetails(emp.id, { employeeCode: '', jobTitle: '', department: '', joinedOn: '', employmentStatus: 'working', contactEmail: 'not-an-email' })).rejects.toMatchObject({ code: 'VALIDATION' });
  });
  it('a person adds, changes and removes their own email', async () => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    const me = s.auth.getSession()!.profileId;
    expect(await s.employees.setMyEmail('Me@Example.com')).toBe('me@example.com');
    expect((await s.employees.getDetails(me)).contactEmail).toBe('me@example.com');
    await expect(s.employees.setMyEmail('nope')).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await s.employees.setMyEmail('')).toBeNull();
  });
});
