import { beforeEach, describe, expect, it } from 'vitest';
import { addDays } from '@arna/business-logic';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { onboardEmployee } from './onboarding';
import type { Services } from './types';

let s: Services;
const TODAY = '2026-12-17';
beforeEach(async () => {
  s = createInMemoryServices({ tempPassword: () => 'Temp-Pass-1', now: () => Date.parse('2026-12-17T10:00:00+05:30') });
  await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
});

describe('onboardEmployee', () => {
  it('creates the account, auto ID, department, workplace, work days and duties in one go', async () => {
    const shift = (await s.schedules.listShifts())[0] ?? (await s.schedules.createShift({ name: 'Day', startTime: '09:00', endTime: '17:00' }));
    const item = await s.checklists.saveItem({ title: 'Open the shop', recurrence: { kind: 'daily' } } as never);
    const wp = (await s.workplaces.list())[0];
    const r = await onboardEmployee(s, {
      fullName: 'New Person', phone: '+919811111111', jobTitle: 'Cashier', department: 'Front desk',
      workplaceIds: wp ? [wp.id] : [], weekly: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, shiftId: shift.id })), checklistItemIds: [item.id],
    }, TODAY);
    expect(r.warnings).toEqual([]);
    expect(r.effectiveFrom).toBe(addDays(TODAY, 1));
    expect(r.details?.employeeCode).toMatch(/^E-\d{3,}$/);
    expect(r.details?.department).toBe('Front desk');
    expect(await s.departments.list()).toContain('Front desk');
    const rows = await s.schedules.listWeekly(r.profile.id);
    expect(rows).toHaveLength(5);
    expect(r.startsOn).toBe(TODAY);
    expect(rows.every((x) => x.validFrom === r.startsOn)).toBe(true);
    expect((await s.checklists.listAssignments()).some((a) => a.employeeId === r.profile.id && a.itemId === item.id)).toBe(true);
  });

  it('a failing part is a warning; the account still exists', async () => {
    const r = await onboardEmployee(s, { fullName: 'Half Done', phone: '+919822222222', weekly: [{ weekday: 1, shiftId: 'missing-shift' }] }, TODAY);
    expect(r.profile.fullName).toBe('Half Done');
    expect(r.warnings.some((w) => w.startsWith('Work days not saved'))).toBe(true);
  });

  it('a duplicate phone creates nothing', async () => {
    await expect(onboardEmployee(s, { fullName: 'Dup', phone: DEMO_ACCOUNTS.employee.phone }, TODAY)).rejects.toBeTruthy();
  });

  it('a Super User adds employees only; the Admin adds Super Users (20 Dec 2026); nobody adds an Admin', async () => {
    await expect(onboardEmployee(s, { fullName: 'Second SU', phone: '+919833333333', role: 'super_user' }, TODAY)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(onboardEmployee(s, { fullName: 'Second Admin', phone: '+919844444444', role: 'admin' }, TODAY)).rejects.toBeTruthy();
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
    const ok = await onboardEmployee(s, { fullName: 'Second SU', phone: '+919833333333', role: 'super_user' }, TODAY);
    expect(ok.profile.role).toBe('super_user');
  });
});
