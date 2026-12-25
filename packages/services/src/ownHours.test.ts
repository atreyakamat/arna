import { beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { onboardEmployee } from './onboarding';
import { hoursLabel, newWeek, saveWeek, weekFromSchedule, weekHours } from './ownHours';
import { EMPLOYEE_IMPORT_SAMPLE, planEmployeeImport } from './bulkImport';
import type { Services } from './types';

let s: Services;
beforeEach(async () => {
  s = createInMemoryServices({ tempPassword: () => 'Temp-Pass-1' });
  await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
});
const add = (name: string, phone: string, week = weekHours(newWeek())) => onboardEmployee(s, { fullName: name, phone, week });
const hoursOf = async (id: string) => {
  const shifts = await s.schedules.listShifts();
  return (await s.schedules.listWeekly(id)).filter((r) => r.validTo === null)
    .sort((a, b) => a.weekday - b.weekday)
    .map((r) => `${r.weekday} ${hoursLabel(shifts.find((x) => x.id === r.shiftId)!)}`);
};

describe('work hours belong to the person', () => {
  it('a new person gets their hours without anyone naming a shift', async () => {
    const week = { ...newWeek(), days: [1, 2], start: '10:00', end: '19:00' };
    const r = await add('Asha Naik', '98111 00010', weekHours(week));
    expect(r.warnings).toEqual([]);
    expect(await hoursOf(r.profile.id)).toEqual(['1 10:00–19:00', '2 10:00–19:00']);
  });

  it('a day can have its own hours', async () => {
    const week = { ...newWeek(), days: [1, 6], own: { 6: { start: '09:00', end: '13:00' } } };
    const r = await add('Asha Naik', '98111 00010', weekHours(week));
    expect(await hoursOf(r.profile.id)).toEqual(['1 09:00–18:00', '6 09:00–13:00']);
  });

  it('changing one person never changes another with the same hours', async () => {
    const a = await add('Asha Naik', '98111 00010');
    const b = await add('Ravi Kamat', '98111 00011');
    const before = await hoursOf(b.profile.id);
    await saveWeek(s.schedules, a.profile.id, weekHours({ ...newWeek(), days: [3], start: '12:00', end: '20:00' }), a.effectiveFrom);
    expect(await hoursOf(a.profile.id)).toEqual(['3 12:00–20:00']);
    expect(await hoursOf(b.profile.id)).toEqual(before);
  });

  it('the same hours are stored once, not once per person', async () => {
    await add('Asha Naik', '98111 00010');
    const count = (await s.schedules.listShifts()).length;
    await add('Ravi Kamat', '98111 00011');
    expect(await s.schedules.listShifts()).toHaveLength(count);
  });

  it('reads a saved week back, with the odd day kept apart', async () => {
    const r = await add('Asha Naik', '98111 00010', weekHours({ ...newWeek(), days: [1, 2, 6], own: { 6: { start: '09:00', end: '13:00' } } }));
    const d = weekFromSchedule(await s.schedules.listWeekly(r.profile.id), await s.schedules.listShifts());
    expect([d.days, d.start, d.end, d.own]).toEqual([[1, 2, 6], '09:00', '18:00', { 6: { start: '09:00', end: '13:00' } }]);
  });

  it('wrong times are refused before an account is made', async () => {
    const people = (await s.employees.list()).length;
    await expect(add('Asha Naik', '98111 00010', weekHours({ ...newWeek(), start: '18:00', end: '09:00' }))).rejects.toThrow(/end after it starts/);
    await expect(add('Asha Naik', '98111 00010', weekHours({ ...newWeek(), start: '9am' }))).rejects.toThrow(/HH:MM/);
    expect(await s.employees.list()).toHaveLength(people);
  });

  it('a person with no hours reads as every day off', () => {
    expect(weekFromSchedule([], []).days).toEqual([]);
  });
});

describe('import takes hours instead of a shift name', () => {
  const plan = async (row: object) => planEmployeeImport(JSON.stringify([{ fullName: 'X', phone: '98111 00020', ...row }]), {
    shifts: await s.schedules.listShifts(), workplaces: [], items: [], existingPhones: [],
  }).rows[0]!;

  it('accepts "10:00-19:00" for the given days', async () => {
    const r = await plan({ shift: '10:00-19:00', workDays: ['Mon'] });
    expect(r.issues).toEqual([]);
    expect(r.input!.week).toMatchObject([{ weekday: 1, startTime: '10:00', endTime: '19:00' }]);
  });
  it('refuses hours that end before they start', async () => {
    expect((await plan({ shift: '19:00-10:00' })).issues.join()).toMatch(/end after it starts/);
  });
  it('the sample file uses hours, not a name', () => {
    expect(EMPLOYEE_IMPORT_SAMPLE).toContain('"09:00-18:00"');
  });
});
