import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { onboardEmployee } from './onboarding';
import { loadEmployeeSummary, personCodes } from './employeeSummary';
import { loadTeamToday } from './teamToday';

const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);

async function world() {
  const s = createInMemoryServices({ seed: 'full', now: () => at('2026-12-16', '19:00') });
  const as = async (who: 'admin' | 'superUser' | 'employee') => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
  };
  await as('admin');
  const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  const shiftId = (await s.schedules.listShifts())[0]!.id;
  return { s, as, empId, shiftId };
}

describe('two kinds of employee: fixed schedule, or flexible hours', () => {
  it('everyone is fixed unless someone says otherwise', async () => {
    const w = await world();
    expect((await w.s.employees.getDetails(w.empId)).scheduleMode).toBe('fixed');
    const o = await onboardEmployee(w.s, { fullName: 'Fixed Fiona', phone: '+919000000101' });
    expect(o.details?.scheduleMode).toBe('fixed');
  });

  it('a flexible person is added with no schedule, even if one is sent along', async () => {
    const w = await world();
    const o = await onboardEmployee(w.s, { fullName: 'Flex Farid', phone: '+919000000102', scheduleMode: 'flexible', weekly: [{ weekday: 1, shiftId: w.shiftId }] });
    expect(o.details?.scheduleMode).toBe('flexible');
    expect(await w.s.schedules.listWeekly(o.profile.id)).toEqual([]);
    expect(o.warnings).toEqual([]);
  });

  it('a flexible person can never be given a schedule', async () => {
    const w = await world();
    const o = await onboardEmployee(w.s, { fullName: 'Flex Farid', phone: '+919000000102', scheduleMode: 'flexible' });
    await expect(w.s.schedules.setWeekly(o.profile.id, [{ weekday: 2, shiftId: w.shiftId }], '2026-12-20')).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('nobody becomes flexible while a schedule is in force', async () => {
    const w = await world();
    const d = await w.s.employees.getDetails(w.empId);
    await expect(w.s.employees.saveDetails(w.empId, { ...d, scheduleMode: 'flexible' })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect((await w.s.employees.getDetails(w.empId)).scheduleMode).toBe('fixed');
  });

  it('a Super User cannot change how a person works once they have a schedule or attendance; the Admin can, when no schedule is in force', async () => {
    const w = await world();
    const o = await onboardEmployee(w.s, { fullName: 'Fixed Fiona', phone: '+919000000103', weekly: [{ weekday: 1, shiftId: w.shiftId }] });
    await w.as('superUser');
    const d = await w.s.employees.getDetails(o.profile.id);
    // a schedule starts tomorrow, so there is no history yet: the Super User may still correct a mistake made at creation
    expect((await w.s.employees.saveDetails(o.profile.id, { ...d, scheduleMode: 'fixed' })).scheduleMode).toBe('fixed');
    // the demo employee has worked: only the Admin may change them, and not while their schedule is in force
    const dd = await w.s.employees.getDetails(w.empId);
    await expect(w.s.employees.saveDetails(w.empId, { ...dd, scheduleMode: 'flexible' })).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|VALIDATION/) });
    expect((await w.s.employees.getDetails(w.empId)).scheduleMode).toBe('fixed');
  });

  it('an employee cannot change their own mode', async () => {
    const w = await world();
    await w.as('employee');
    await expect(w.s.employees.saveDetails(w.empId, { employeeCode: '', jobTitle: '', department: '', joinedOn: '', employmentStatus: 'working', scheduleMode: 'flexible' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('the statement says who is flexible, and a quiet day is blank for them, not a paid weekly off', async () => {
    const w = await world();
    const o = await onboardEmployee(w.s, { fullName: 'Flex Farid', phone: '+919000000102', scheduleMode: 'flexible', joinedOn: '2026-12-01' });
    const st = await w.s.pay.monthlyStatement('2026-12');
    const p = st.people.find((x) => x.employeeId === o.profile.id)!;
    expect(p.scheduleMode).toBe('flexible');
    const codes = personCodes('2026-12-01', st.today, p).map((d) => d.code);
    expect(codes.filter((c) => c === 'WO' || c === 'A')).toEqual([]);
    const fixed = st.people.find((x) => x.employeeId === w.empId)!;
    expect(fixed.scheduleMode).toBe('fixed');
  });

  it('the Summary labels a flexible person by days worked', async () => {
    const w = await world();
    const o = await onboardEmployee(w.s, { fullName: 'Flex Farid', phone: '+919000000102', scheduleMode: 'flexible', joinedOn: '2026-12-01' });
    const v = await loadEmployeeSummary(w.s, { employeeId: o.profile.id, month: '2026-12-01' });
    expect(v.summary.flexible).toBe(true);
    expect(v.summary.totals.absentLeaves).toBe(0);
  });

  it('on Today a flexible person who has not come in is "Flexible hours", not "Day off" and not "Not in yet"', async () => {
    const w = await world();
    const o = await onboardEmployee(w.s, { fullName: 'Flex Farid', phone: '+919000000102', scheduleMode: 'flexible' });
    const team = await loadTeamToday(w.s, at('2026-12-16', '11:00'));
    const row = team.rows.find((r) => r.employee.id === o.profile.id)!;
    expect(row.status).toBe('flexible');
    expect(team.counts.notIn).toBe(team.rows.filter((r) => r.status === 'not_in').length);
    expect(team.counts.off).toBe(team.rows.filter((r) => r.status === 'off').length);
  });
});
