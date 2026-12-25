import { beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { EMPLOYEE_IMPORT_SAMPLE, parseImportDate, planEmployeeImport, planHolidayImport, runEmployeeImport, runHolidayImport, type EmployeeImportContext } from './bulkImport';
import type { Services } from './types';

let s: Services;
const asAdmin = () => s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
const asSuper = () => s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
beforeEach(() => { s = createInMemoryServices({ tempPassword: () => 'Temp-Pass-1' }); });

async function ctx(): Promise<EmployeeImportContext> {
  return {
    shifts: await s.schedules.listShifts(), workplaces: await s.workplaces.list(), items: await s.checklists.listItems(),
    existingPhones: (await s.employees.list()).map((p) => p.phone),
  };
}

describe('dates', () => {
  it.each([['2027-01-26', '2027-01-26'], ['26/01/2027', '2027-01-26'], ['6-1-2027', '2027-01-06'], ['2027-1-6', '2027-01-06']])('accepts %s', (i, o) => expect(parseImportDate(i)).toBe(o));
  it.each(['2027-02-30', '31/04/2027', 'tomorrow', '', '2027/01/26'])('rejects %s', (i) => expect(parseImportDate(i)).toBeNull());
});

describe('holiday CSV', () => {
  it('reads header, quotes, blank lines and Indian dates', () => {
    const p = planHolidayImport('\uFEFFdate,name\n2027-01-26,Republic Day\n\n15/08/2027,"Independence Day, India"\n');
    expect(p.issues).toEqual([]);
    expect(p.add).toEqual([{ date: '2027-01-26', name: 'Republic Day' }, { date: '2027-08-15', name: 'Independence Day, India' }]);
  });
  it('reports bad rows with line numbers and keeps the good ones', () => {
    const p = planHolidayImport('date,name\n2027-02-30,Nope\n2027-03-01,\n2027-03-02,Ok\n2027-03-02,Again\n');
    expect(p.add).toEqual([{ date: '2027-03-02', name: 'Ok' }]);
    expect(p.issues.map((i) => i.row)).toEqual([2, 3, 5]);
  });
  it('separates dates already in the calendar; an empty file is an issue', () => {
    expect(planHolidayImport('2027-01-26,X', ['2027-01-26'])).toMatchObject({ add: [], existing: [{ date: '2027-01-26' }] });
    expect(planHolidayImport('  \n').issues).toHaveLength(1);
  });
  it('only the Admin can import; a Super User is refused and nothing is written', async () => {
    const plan = planHolidayImport('2027-01-26,Republic Day');
    await asSuper();
    await expect(runHolidayImport(s, plan)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await s.schedules.listHolidays()).toEqual([]);
    await s.auth.signOut(); await asAdmin();
    expect(await runHolidayImport(s, plan)).toEqual({ added: 1, failed: [] });
    expect(await s.schedules.listHolidays()).toHaveLength(1);
    // running it again: the date exists, reported as a failure, never a crash
    expect((await runHolidayImport(s, plan)).failed).toHaveLength(1);
  });
});

describe('employee JSON', () => {
  it('rejects broken JSON and wrong shapes in plain words', async () => {
    await asAdmin();
    expect(planEmployeeImport('{oops', await ctx()).fatal).toMatch(/not valid JSON/);
    expect(planEmployeeImport('{"people":[]}', await ctx()).fatal).toMatch(/list of people/);
    expect(planEmployeeImport('[]', await ctx()).fatal).toMatch(/empty/);
  });
  it('validates every row and names the problem', async () => {
    await asAdmin();
    const c = await ctx();
    const p = planEmployeeImport(JSON.stringify([
      { fullName: 'A', phone: '12345' },
      { fullName: 'B', phone: '98111 00001', role: 'admin' },
      { fullName: 'C', phone: DEMO_ACCOUNTS.employee.phone },
      { fullName: 'D', phone: '98111 00002', phne: 'typo' },
      { fullName: 'E', phone: '98111 00003', workplaces: ['Nowhere'], duties: ['Nothing'] },
      { fullName: 'F', phone: '98111 00004', role: 'super_user', duties: [] },
      { fullName: 'G', phone: '98111 00005' }, { fullName: 'G2', phone: '+91 98111 00005' },
    ]), c);
    const msgs = p.rows.map((r) => r.issues.join('|'));
    expect(msgs[0]).toMatch(/phone/);
    expect(msgs[1]).toMatch(/only one Admin/);
    expect(msgs[2]).toMatch(/already has an account/);
    expect(msgs[3]).toMatch(/Unknown field "phne"/);
    expect(msgs[4]).toMatch(/Unknown workplace "Nowhere"/);
    expect(msgs[4]).toMatch(/Unknown duty "Nothing"/);
    expect(msgs[5]).toMatch(/employees only/);
    expect(p.rows[6]!.input).not.toBeNull();
    expect(msgs[7]).toMatch(/appears twice/);
  });
  it('imports valid rows, skips bad ones, and Super Users are refused', async () => {
    await asAdmin();
    await s.schedules.createShift({ name: 'Morning', startTime: '09:00', endTime: '17:00' } as never);
    const wp = await s.workplaces.create({ name: 'Main Shop', latitude: 15.5, longitude: 73.8 });
    const item = await s.checklists.saveItem({ title: 'Open the shop', recurrence: { kind: 'daily' } } as never);
    const c = await ctx();
    const json = JSON.stringify({ employees: [
      { fullName: 'Asha Naik', phone: '98111 00010', jobTitle: 'Cashier', department: 'Front desk', joinedOn: '01/01/2027', workplaces: [wp.name.toUpperCase()], workDays: ['mon', 'Tue', 3], shift: 'morning', duties: ['open the shop'] },
      { fullName: 'Bad Row', phone: 'x' },
      { fullName: 'Second SU', phone: '98111 00011', role: 'super_user' },
    ] });
    const plan = planEmployeeImport(json, c);
    await s.auth.signOut(); await asSuper();
    await expect(runEmployeeImport(s, plan)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.auth.signOut(); await asAdmin();
    const out = await runEmployeeImport(s, plan);
    expect(out.map((o) => !!o.result)).toEqual([true, false, true]);
    expect(out[1]!.error).toMatch(/phone/);
    const asha = out[0]!.result!;
    expect(asha.warnings).toEqual([]);
    expect(asha.details).toMatchObject({ department: 'Front desk', joinedOn: '2027-01-01' });
    expect((await s.schedules.listWeekly(asha.profile.id)).map((r) => r.weekday).sort()).toEqual([1, 2, 3]);
    expect((await s.checklists.listAssignments()).some((a) => a.employeeId === asha.profile.id && a.itemId === item.id)).toBe(true);
    expect(out[2]!.result!.profile.role).toBe('super_user');
  });
  it('hours are required when there is more than one; the sample file is valid', async () => {
    await asAdmin();
    await s.schedules.createShift({ name: 'A', startTime: '06:00', endTime: '12:00' } as never);
    await s.schedules.createShift({ name: 'B', startTime: '12:00', endTime: '18:00' } as never);
    expect(planEmployeeImport(JSON.stringify([{ fullName: 'X', phone: '98111 00020', workDays: ['Mon'] }]), await ctx()).rows[0]!.issues[0]).toMatch(/Say which hours/);
    const sample = planEmployeeImport(EMPLOYEE_IMPORT_SAMPLE, await ctx());
    expect(sample.fatal).toBeNull(); // sample parses; its names may not exist in this workspace, which is reported per row
  });

  it('email must be valid and a joining date cannot be in the future (when today is known)', async () => {
    await asAdmin();
    const base = { existingPhones: [] as string[], shifts: [], workplaces: [], items: [] };
    const json = JSON.stringify([
      { fullName: 'A', phone: '98111 00021', email: 'a@example.com', joinedOn: '2026-12-01' },
      { fullName: 'B', phone: '98111 00022', email: 'nope' },
      { fullName: 'C', phone: '98111 00023', joinedOn: '2027-03-01' },
    ]);
    const p = planEmployeeImport(json, { ...base, today: '2026-12-18' });
    expect(p.rows[0]!.input).toMatchObject({ email: 'a@example.com' });
    expect(p.rows[1]!.issues.join()).toMatch(/email is not a valid/);
    expect(p.rows[2]!.issues.join()).toMatch(/cannot be in the future/);
  });
});
