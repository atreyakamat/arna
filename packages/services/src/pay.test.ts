import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { toDayHours, toPayAdjustment, toSalaryDay, toSalaryLine, toUpcoming } from './supabase';

// Demo shift Mon-Sat 09:00-18:00; 19 Dec 2026 is a holiday (Goa Liberation Day); Sundays are off.
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const NEAR = { latitude: 15.594, longitude: 73.8081 };

async function world(start = at('2026-11-05', '09:00')) {
  let t = start;
  const s = createInMemoryServices({ requireCheckIn: false, seed: 'full', now: () => t });
  const as = async (who: 'admin' | 'superUser' | 'employee') => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
  };
  await as('superUser');
  const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  let n = 0;
  const punch = async (when: number, eventType: 'check_in' | 'check_out') => {
    t = when;
    await as('employee');
    const [shop] = await s.workplaces.listForEmployee(empId);
    return s.attendance.record({ workplaceId: shop!.id, eventType, gpsState: 'ok', ...NEAR, idempotencyKey: `pay-key-${++n}-pad`, note: eventType === 'check_out' ? 'Done for today' : undefined } as never);
  };
  return { s, as, empId, punch, setTime: (x: number) => { t = x; } };
}

describe('pay (in-memory adapter mirrors 0042/0043)', () => {
  it('monthly salary loses a day\'s pay per unpaid day; penalties after the employee answers, incentives at once; finalise freezes the month', async () => {
    const { s, as, empId, punch, setTime } = await world();
    await punch(at('2026-11-05', '09:00'), 'check_in');
    await punch(at('2026-11-05', '13:00'), 'check_out');
    await punch(at('2026-11-05', '14:00'), 'check_in');
    await punch(at('2026-11-05', '18:00'), 'check_out');
    await punch(at('2026-11-06', '09:00'), 'check_in'); // never checked out
    setTime(at('2026-12-16', '10:00'));

    await as('employee');
    await expect(s.pay.setRate({ employeeId: empId, basis: 'monthly', rupees: 30_000, effectiveFrom: '2026-11-01' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.pay.setSettings({ penaltyRupees: 300 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await as('superUser');
    await expect(s.pay.setRate({ employeeId: empId, rupees: 0.5, effectiveFrom: '2026-11-01' })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await s.pay.setRate({ employeeId: empId, rupees: 30_000, effectiveFrom: '2026-11-01' })).toMatchObject({ basis: 'monthly', amountPaise: 3_000_000 });

    // started 5 Nov (4 days before count as unpaid); 22 working days from 5 Nov (Mon-Sat), 2 present, so 20 absent
    let nov = await s.pay.salaryMonth('2026-11');
    expect(nov.status).toBe('draft');
    expect(nov.lines.find((l) => l.employeeId === empId)).toMatchObject({
      basis: 'monthly', dayBasis: 30, daysPresent: 2, absentDays: 20, unpaidDays: 24, workedMinutes: 480, openSessions: 1,
      deductionPaise: 2_400_000, basePaise: 600_000, totalPaise: 600_000,
    });

    expect((await s.pay.settings())).toMatchObject({ adjustmentPaise: 20_000, dayBasis: 0, annualLeaveDays: 15, casualLeaveDays: null });
    const pen = await s.pay.raise({ employeeId: empId, kind: 'penalty', workDate: '2026-11-06', reason: 'Did not check out' });
    expect(pen).toMatchObject({ status: 'pending', amountPaise: 20_000 });
    await expect(s.pay.raise({ employeeId: empId, kind: 'penalty', workDate: '2026-12-20', reason: 'Future' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.pay.raise({ employeeId: empId, kind: 'penalty', workDate: '2026-11-06', reason: ' ' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.pay.raise({ employeeId: empId, kind: 'incentive', workDate: '2026-11-05', reason: 'Stayed late' })).rejects.toMatchObject({ code: 'VALIDATION' });
    const inc = await s.pay.raise({ employeeId: empId, kind: 'incentive', workDate: '2026-11-05', reason: 'Stayed for the stock count', rupees: 500 });
    expect(inc).toMatchObject({ status: 'given', amountPaise: 50_000 });

    await as('employee');
    expect((await s.notifications.listMine()).map((x) => x.title)).toEqual(expect.arrayContaining(['Penalty of ₹200: sign it if you agree', 'Incentive of ₹500']));
    expect(await s.pay.myAdjustments()).toHaveLength(2);
    expect(await s.pay.listRates()).toHaveLength(1);
    await expect(s.pay.refuse({ id: pen.id, reason: ' ' })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await s.pay.refuse({ id: pen.id, reason: 'My phone died, I left at 6' })).toMatchObject({ status: 'disputed' });
    const shown = { id: pen.id, amountPaise: 20_000, workDate: '2026-11-06', reason: 'Did not check out' };
    await expect(s.pay.sign({ ...shown, name: 'Demo Employee' })).rejects.toMatchObject({ code: 'CONFLICT' });

    await as('superUser');
    await expect(s.pay.decideDispute({ id: pen.id, askAgain: true, note: 'Rules' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    nov = await s.pay.salaryMonth('2026-11');
    expect(nov.lines.find((l) => l.employeeId === empId)).toMatchObject({ pendingPenalties: 1, penaltyPaise: 0, incentivePaise: 50_000, totalPaise: 650_000 });
    await as('admin');
    expect((await s.notifications.listMine()).some((x) => x.kind === 'pay_dispute' && x.flagged)).toBe(true);
    expect(await s.pay.decideDispute({ id: pen.id, askAgain: true, note: 'Please fix it with a correction next time' })).toMatchObject({ status: 'pending' });
    // asked again is still not signed: nothing comes off and the month stays open
    expect((await s.pay.salaryMonth('2026-11')).lines.find((l) => l.employeeId === empId)).toMatchObject({ pendingPenalties: 1, penaltyPaise: 0 });
    await expect(s.pay.finalise('2026-11')).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.pay.sign({ ...shown, name: 'Demo Employee' })).rejects.toMatchObject({ code: 'NOT_FOUND' }); // a manager cannot sign
    await as('employee');
    await expect(s.pay.sign({ ...shown, name: 'Someone Else' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.pay.sign({ ...shown, name: 'Demo Employee', amountPaise: 10_000 })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.pay.sign({ ...shown, name: 'Demo Employee', reason: 'Other' })).rejects.toMatchObject({ code: 'VALIDATION' });
    const signed = await s.pay.sign({ ...shown, name: ' demo  EMPLOYEE ' });
    expect(signed).toMatchObject({ status: 'accepted', signature: { signedName: 'demo EMPLOYEE',
      statement: 'I agree to this penalty of ₹200.00 for 6 Nov 2026: "Did not check out". It will be taken from my November 2026 salary.' } });
    await expect(s.pay.sign({ ...shown, name: 'Demo Employee' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.pay.refuse({ id: pen.id, reason: 'Changed my mind' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await as('admin');
    expect(await s.pay.setSettings({ penaltyRupees: 250 })).toMatchObject({ adjustmentPaise: 25_000 });

    await expect(s.pay.finalise('2026-12')).rejects.toMatchObject({ code: 'VALIDATION' });
    nov = await s.pay.finalise('2026-11');
    expect(nov).toMatchObject({ status: 'final', finalisedByName: 'Demo Admin' });
    expect(nov.lines.find((l) => l.employeeId === empId)).toMatchObject({ penaltyPaise: 20_000, incentivePaise: 50_000, totalPaise: 630_000 });
    await expect(s.pay.finalise('2026-11')).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.pay.raise({ employeeId: empId, kind: 'penalty', workDate: '2026-11-20', reason: 'Late' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.pay.setRate({ employeeId: empId, rupees: 35_000, effectiveFrom: '2026-11-15' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.pay.cancel({ id: inc.id, note: 'Mistake' })).rejects.toMatchObject({ code: 'CONFLICT' });

    await as('employee');
    expect(await s.pay.mySalary()).toEqual([expect.objectContaining({ month: '2026-11-01', totalPaise: 630_000 })]);
    await as('superUser');
    await expect(s.pay.reopen('2026-11', '')).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await s.pay.reopen('2026-11', 'Rate was wrong')).toMatchObject({ status: 'draft', reopenReason: 'Rate was wrong' });
    expect((await s.pay.cancel({ id: inc.id, note: 'Counted twice' })).status).toBe('cancelled');
    await as('employee');
    expect(await s.pay.mySalary()).toEqual([]);
  });

  it('salary day by day adds up to the line, and stays as it was once the month is finalised', async () => {
    const { s, as, empId, punch, setTime } = await world();
    await punch(at('2026-11-05', '09:00'), 'check_in');
    await punch(at('2026-11-05', '18:00'), 'check_out');
    setTime(at('2026-12-16', '10:00'));
    await as('employee');
    await expect(s.pay.salaryDays(empId, '2026-11')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.reports.teamHours('2026-11-05', '2026-11-05')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await as('superUser');
    await s.pay.setRate({ employeeId: empId, rupees: 29_999.99, effectiveFrom: '2026-11-01' });
    const line = (await s.pay.salaryMonth('2026-11')).lines.find((l) => l.employeeId === empId)!;
    const days = await s.pay.salaryDays(empId, '2026-11');
    expect(days).toHaveLength(30);
    expect(days.slice(3, 8).map((d) => d.kind)).toEqual(['before_start', 'worked', 'absent', 'absent', 'day_off']);
    expect(line.basePaise + line.deductionPaise + days.reduce((t, d) => t + d.changePaise, 0)).toBe(line.totalPaise);
    await s.pay.finalise('2026-11');
    await s.leave.balances(2026);
    expect(await s.pay.salaryDays(empId, '2026-11')).toEqual(days);
    const [d] = await s.reports.teamHours('2026-11-05', '2026-11-05').then((x) => x.filter((y) => y.employeeId === empId));
    expect(d).toMatchObject({ fullName: 'Demo Employee', workedMinutes: 540, autoOut: false, openSession: false });
    await expect(s.reports.teamHours('2026-10-01', '2026-11-05')).rejects.toMatchObject({ code: 'VALIDATION' });
    const su = (await s.employees.list()).find((p) => p.role === 'super_user')!;
    await expect(s.pay.salaryDays(su.id, '2026-11')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('a day\'s pay is salary / days in the month, unless 30 or 26 is chosen', async () => {
    const { s, as, empId, setTime } = await world();
    setTime(at('2026-12-16', '10:00'));
    await as('superUser');
    await s.pay.setRate({ employeeId: empId, rupees: 30_000, effectiveFrom: '2026-11-01' });
    expect((await s.pay.salaryMonth('2026-11')).lines.find((l) => l.employeeId === empId)).toMatchObject({ dayBasis: 30, unpaidDays: 26 });
    expect((await s.pay.salaryMonth('2026-12')).lines.find((l) => l.employeeId === empId)).toMatchObject({ dayBasis: 31 });
    await s.pay.setSettings({ dayBasis: 30 });
    expect((await s.pay.salaryMonth('2026-12')).lines.find((l) => l.employeeId === empId)).toMatchObject({ dayBasis: 30 });
  });

  it('hourly pay: hours worked (no break taken off) x the rate that applied that day', async () => {
    const { s, as, empId, punch, setTime } = await world();
    await punch(at('2026-11-05', '09:00'), 'check_in');
    await punch(at('2026-11-05', '13:00'), 'check_out');
    await punch(at('2026-11-05', '14:00'), 'check_in');
    await punch(at('2026-11-05', '18:00'), 'check_out');
    await punch(at('2026-11-10', '09:00'), 'check_in');
    await punch(at('2026-11-10', '17:00'), 'check_out');
    setTime(at('2026-12-16', '10:00'));
    await as('superUser');
    await s.pay.setRate({ employeeId: empId, basis: 'hourly', rupees: 100, effectiveFrom: '2026-11-01' });
    await s.pay.setRate({ employeeId: empId, basis: 'hourly', rupees: 120.5, effectiveFrom: '2026-11-08' });
    expect((await s.pay.salaryMonth('2026-11-20')).lines.find((l) => l.employeeId === empId))
      .toMatchObject({ basis: 'hourly', basePaise: 80_000 + 96_400, deductionPaise: 0, amountPaise: 12_050, rateChanges: 1, missingRateDays: 0 });
    expect(await s.pay.listRates(empId)).toHaveLength(2);
  });
});

describe('hours (in-memory adapter mirrors 0043)', () => {
  it('a day 10 to 7 is late in and late out with the hours complete; the workplace grace decides lateness', async () => {
    const { s, as, empId, punch, setTime } = await world();
    await punch(at('2026-11-05', '10:00'), 'check_in');
    await punch(at('2026-11-05', '19:00'), 'check_out');
    await as('superUser');
    const [shop] = await s.workplaces.listForEmployee(empId);
    await s.workplaces.update(shop!.id, { graceMinutes: 15 });
    const ev = await punch(at('2026-11-06', '09:12'), 'check_in');
    expect([ev.isLate, ev.graceMinutes]).toEqual([false, 15]);
    await punch(at('2026-11-06', '20:00'), 'check_out');
    setTime(at('2026-11-07', '10:00'));
    await as('superUser');
    const days = await s.reports.employeeDays(empId, '2026-11-05', '2026-11-08');
    expect(days.map((d) => `${d.kind}/${d.workedMinutes}/${+d.lateIn}/${+d.lateOut}/${d.overtimeMinutes}`))
      .toEqual(['working/540/1/1/0', 'working/648/0/1/108', 'working/0/0/0/0', 'off/0/0/0/0']);
    await as('employee');
    await expect(s.reports.employeeDays(empId, '2026-11-05', '2026-11-06')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('leave types (in-memory adapter mirrors 0043)', () => {
  it('sick leave from today, casual with notice; days beyond the allowance are unpaid', async () => {
    const { s, as, empId, setTime } = await world();
    setTime(at('2026-12-16', '08:00'));
    await as('employee');
    await expect(s.leave.request({ startDate: '2026-12-16', endDate: '2026-12-16', reason: 'Errand', leaveType: 'casual' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.leave.request({ startDate: '2026-12-15', endDate: '2026-12-16', reason: 'Fever', leaveType: 'sick' })).rejects.toMatchObject({ code: 'VALIDATION' });
    const sick = await s.leave.request({ startDate: '2026-12-16', endDate: '2026-12-17', reason: 'Fever', leaveType: 'sick' });
    expect(sick).toMatchObject({ leaveType: 'sick', status: 'pending' });
    expect(await s.leave.balance()).toEqual([{ leaveType: 'any', allowance: 15, used: 0, remaining: 15 }]);
    await as('superUser');
    expect((await s.notifications.listMine()).some((n) => n.title === 'Demo Employee asked for sick leave')).toBe(true);
    await s.pay.setSettings({ annualLeaveDays: 1 });
    expect(await s.leave.decide({ id: sick.id, approve: true })).toMatchObject({ status: 'approved', paidDays: 1, unpaidDays: 1 });
    const days = await s.reports.employeeDays(empId, '2026-12-16', '2026-12-17');
    expect(days.map((d) => `${d.kind}/${d.leaveType}/${d.leavePaid}`)).toEqual(['leave/sick/true', 'leave/sick/false']);
    expect(await s.pay.setSettings({ splitLeave: true, casualLeaveDays: 8, sickLeaveDays: 7 })).toMatchObject({ annualLeaveDays: 15, casualLeaveDays: 8, sickLeaveDays: 7 });
    expect((await s.leave.balances(2026)).filter((b) => b.employeeId === empId))
      .toEqual([{ employeeId: empId, leaveType: 'casual', allowance: 8, used: 0, remaining: 8 }, { employeeId: empId, leaveType: 'sick', allowance: 7, used: 1, remaining: 6 }]);
    await as('employee');
    expect((await s.notifications.listMine()).find((n) => n.title === 'Your sick leave was approved')?.body).toContain('1 day is unpaid (no leave left)');
  });
});

describe('review fixes (in-memory adapter mirrors 0042/0043)', () => {
  it('a month cannot be finalised while a penalty waits for an answer', async () => {
    const { s, as, empId, setTime } = await world();
    setTime(at('2026-12-16', '10:00'));
    await as('superUser');
    await s.pay.setRate({ employeeId: empId, rupees: 30_000, effectiveFrom: '2026-11-01' });
    const pen = await s.pay.raise({ employeeId: empId, kind: 'penalty', workDate: '2026-11-20', reason: 'Late' });
    await expect(s.pay.finalise('2026-11')).rejects.toMatchObject({ code: 'CONFLICT' });
    await as('employee');
    await s.pay.sign({ id: pen.id, name: 'Demo Employee', amountPaise: pen.amountPaise, workDate: pen.workDate, reason: pen.reason });
    await as('superUser');
    expect((await s.pay.finalise('2026-11')).status).toBe('final');
  });

  it('the date of joining decides when pay starts', async () => {
    const { s, as, empId, setTime } = await world();
    setTime(at('2026-12-16', '10:00'));
    await as('superUser');
    await s.pay.setRate({ employeeId: empId, rupees: 30_000, effectiveFrom: '2026-11-01' });
    // account made 5 Nov: 4 days before it unpaid, 22 absent working days after it
    expect((await s.pay.salaryMonth('2026-11')).lines.find((l) => l.employeeId === empId)).toMatchObject({ unpaidDays: 26 });
    const d = await s.employees.getDetails(empId);
    await s.employees.saveDetails(empId, { ...d, joinedOn: '2025-04-01' } as never);
    expect((await s.pay.salaryMonth('2026-11')).lines.find((l) => l.employeeId === empId)).toMatchObject({ unpaidDays: 22, absentDays: 22 });
  });

  it('sick leave approved a day late covers its first day; withdrawn on its first day gives the day back', async () => {
    const { s, as, empId, setTime } = await world();
    setTime(at('2026-12-16', '08:00'));
    await as('employee');
    const late = await s.leave.request({ startDate: '2026-12-16', endDate: '2026-12-16', reason: 'Fever', leaveType: 'sick' });
    setTime(at('2026-12-17', '08:00'));
    await as('superUser');
    expect(await s.leave.decide({ id: late.id, approve: true })).toMatchObject({ status: 'approved', paidDays: 1 });
    expect((await s.reports.employeeDays(empId, '2026-12-16', '2026-12-16'))[0]).toMatchObject({ kind: 'leave', leaveType: 'sick' });

    await as('employee');
    const today = await s.leave.request({ startDate: '2026-12-17', endDate: '2026-12-18', reason: 'Still unwell', leaveType: 'sick' });
    await as('superUser');
    await s.leave.decide({ id: today.id, approve: true });
    setTime(at('2026-12-17', '09:00'));
    expect((await s.leave.cancel(today.id)).status).toBe('cancelled');
    expect((await s.reports.employeeDays(empId, '2026-12-17', '2026-12-18')).map((x) => x.kind)).toEqual(['working', 'working']);
  });

  it('only employees have a salary: no pay, penalties or salary line for an Admin or Super User', async () => {
    const { s, as, setTime } = await world();
    setTime(at('2026-12-16', '10:00'));
    await as('admin');
    const people = await s.employees.list();
    const su = people.find((p) => p.role === 'super_user')!;
    const admin = people.find((p) => p.role === 'admin')!;
    for (const id of [su.id, admin.id]) {
      await expect(s.pay.setRate({ employeeId: id, rupees: 30_000, effectiveFrom: '2026-11-01' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(s.pay.raise({ employeeId: id, kind: 'incentive', workDate: '2026-11-05', reason: 'Good month', rupees: 500 })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
    const lines = (await s.pay.salaryMonth('2026-11')).lines;
    expect(lines.some((l) => l.employeeId === su.id || l.employeeId === admin.id)).toBe(false);
    await expect(s.pay.mySalary()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await as('superUser');
    await expect(s.pay.mySalary()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.pay.myAdjustments()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('split leave over 60 days, or one total while split, is refused', async () => {
    const { s, as } = await world();
    await as('superUser');
    await expect(s.pay.setSettings({ splitLeave: true, casualLeaveDays: 40, sickLeaveDays: 30 })).rejects.toMatchObject({ code: 'VALIDATION' });
    await s.pay.setSettings({ splitLeave: true, casualLeaveDays: 8, sickLeaveDays: 7 });
    await expect(s.pay.setSettings({ annualLeaveDays: 20 })).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});

describe('task types (in-memory adapter mirrors 0041)', () => {
  it('"as required" goes on today\'s list only when a manager sends it, once a day', async () => {
    const { s, as, empId, setTime } = await world();
    setTime(at('2026-12-16', '10:00'));
    await as('superUser');
    const item = await s.checklists.saveItem({ title: 'Clean the spill', recurrence: { kind: 'as_required' }, isRequired: true });
    const daily = await s.checklists.saveItem({ title: 'Open shop', recurrence: { kind: 'daily' } });
    await expect(s.checklists.sendAsRequired({ itemId: daily.id, employeeIds: [empId] })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await s.checklists.sendAsRequired({ itemId: item.id, employeeIds: [empId, empId] })).toEqual({ sent: 1, notWorking: 0, already: 0 });
    expect(await s.checklists.sendAsRequired({ itemId: item.id, employeeIds: [empId] })).toEqual({ sent: 0, notWorking: 0, already: 1 });
    await as('employee');
    expect((await s.checklists.myChecklist()).find((o) => o.title === 'Clean the spill')).toMatchObject({ source: 'as_required', isRequired: false });
    setTime(at('2026-12-17', '10:00'));
    expect((await s.checklists.myChecklist()).some((o) => o.title === 'Clean the spill')).toBe(false);
    setTime(at('2026-12-20', '10:00')); // Sunday off
    await as('superUser');
    expect(await s.checklists.sendAsRequired({ itemId: item.id, employeeIds: [empId] })).toEqual({ sent: 0, notWorking: 1, already: 0 });
  });

  it('monthly: due 20 Dec (a Sunday) lands on Sat 19 Dec, a holiday that is a working day; reminders and early tick', async () => {
    const { s, as, empId, setTime } = await world();
    setTime(at('2026-12-16', '10:00'));
    await as('superUser');
    const item = await s.checklists.saveItem({ title: 'Pay the electricity bill', recurrence: { kind: 'monthly', day: 20 } });
    await s.checklists.setAssignment({ itemId: item.id, employeeId: empId, assigned: true });
    await as('employee');
    expect(await s.checklists.myUpcoming()).toEqual([expect.objectContaining({ title: 'Pay the electricity bill', dueDate: '2026-12-19', status: 'pending' })]);
    const reminders = (await s.notifications.listMine()).filter((n) => n.kind === 'monthly_due');
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.body).toContain('in 3 days');
    expect((await s.notifications.listMine()).filter((n) => n.kind === 'monthly_due')).toHaveLength(1); // once a day
    expect(await s.checklists.completeEarly(item.id, true)).toMatchObject({ status: 'completed', dueDate: '2026-12-19' });
    setTime(at('2026-12-17', '10:00'));
    expect((await s.notifications.listMine()).filter((n) => n.kind === 'monthly_due')).toHaveLength(1); // ticked: no new one
    setTime(at('2026-12-19', '10:00'));
    expect((await s.checklists.myChecklist()).filter((o) => o.title === 'Pay the electricity bill'))
      .toEqual([expect.objectContaining({ status: 'completed', source: 'monthly' })]);
    await expect(s.checklists.completeEarly(item.id, false)).rejects.toMatchObject({ code: 'CONFLICT' }); // today: use the list
  });
});

describe('row mappers', () => {
  it('map database rows', () => {
    expect(toUpcoming({ item_id: 'i', title: 'T', due_date: '2026-12-19', is_required: true, target_time: '10:00:00', status: null }))
      .toEqual({ itemId: 'i', title: 'T', dueDate: '2026-12-19', isRequired: true, targetTime: '10:00', status: 'pending' });
    expect(toSalaryLine({ employee_id: 'e', full_name: 'A', employee_code: null, basis: 'monthly', amount_paise: 3000000, day_basis: 30, days_present: 1,
      absent_days: 2, paid_leave_days: 0, unpaid_leave_days: 0, unpaid_days: 2, late_days: 1, worked_minutes: 60, overtime_minutes: 0, open_sessions: 0,
      missing_rate_days: 0, rate_changes: 0, deduction_paise: '200000', base_paise: '2800000', incentive_paise: '0', incentives: 0, penalty_paise: '20000',
      penalties: 1, pending_penalties: 0, total_paise: '2780000' }))
      .toMatchObject({ basis: 'monthly', deductionPaise: 200_000, basePaise: 2_800_000, penaltyPaise: 20_000, totalPaise: 2_780_000 });
    expect(toDayHours({ work_date: '2026-12-01', day_kind: 'working', leave_type: null, leave_paid: null, paid_minutes: 480, worked_minutes: 600,
      first_in: 'a', last_out: 'b', late_in: false, late_out: true, short_minutes: 0, overtime_minutes: 120, open_session: false }))
      .toMatchObject({ date: '2026-12-01', overtimeMinutes: 120, lateOut: true });
    expect(toPayAdjustment({ id: 'x', employee_id: 'e', kind: 'penalty', amount_paise: 20000, work_date: '2026-12-01', reason: 'Late', occurrence_id: null, item_id: null,
      status: 'pending', raised_by: 'm', created_at: 'c', responded_at: null, dispute_reason: null, decided_at: null, decision_note: null, raiser: { full_name: 'Boss' } }))
      .toMatchObject({ kind: 'penalty', amountPaise: 20_000, raisedByName: 'Boss', employeeName: null, signature: null });
    const row = { signed_name: 'A B', signed_at: 't', statement: 'I agree' };
    for (const signature of [row, [row]]) {
      expect(toPayAdjustment({ id: 'x', employee_id: 'e', kind: 'penalty', amount_paise: 1, work_date: 'd', reason: 'r', occurrence_id: null, item_id: null, status: 'accepted', raised_by: 'm',
        created_at: 'c', responded_at: 't', dispute_reason: null, decided_at: null, decision_note: null, signature }).signature).toEqual({ signedName: 'A B', signedAt: 't', statement: 'I agree' });
    }
    expect(toSalaryDay({ work_date: '2026-12-01', kind: 'absent', leave_type: null, basis: 'monthly', rate_paise: 3000000, day_paise: '100000', change_paise: '-100000', worked_minutes: 0,
      overtime_minutes: 0, first_in: null, last_out: null, late_in: false, open_session: false, auto_out: false })).toMatchObject({ date: '2026-12-01', kind: 'absent', dayPaise: 100_000, changePaise: -100_000 });
  });
});

describe('pay periods with their own dates (0085)', () => {
  const t0 = at('2027-01-02', '10:00');

  it('runs by calendar month until the Admin changes the day; the running period keeps its dates', async () => {
    const { s, as, empId, setTime } = await world(t0);
    await as('admin');
    expect(await s.pay.period()).toEqual({ start: '2027-01-01', end: '2027-01-31', fullDays: 31, startDay: 1, next: null });
    await expect(s.pay.setCycle({ startDay: 15, from: '2027-01-15' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.pay.setCycle({ startDay: 32, from: '2027-02-01' })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await s.pay.setCycle({ startDay: 15, from: '2027-02-01' })).toEqual({ start: '2027-02-01', end: '2027-02-14', fullDays: 31, told: 0 });
    expect(await s.pay.period()).toMatchObject({ start: '2027-01-01', end: '2027-01-31', startDay: 1, next: { from: '2027-02-01', startDay: 15 } });
    expect(await s.pay.period('2027-02-20')).toMatchObject({ start: '2027-02-15', end: '2027-03-14', fullDays: 28 });
    // 1 to 14 Feb is a short period: 14 of the 31 days from 15 Jan to 14 Feb
    await s.pay.setRate({ employeeId: empId, rupees: 31_000, effectiveFrom: '2027-01-01' });
    setTime(at('2027-02-20', '10:00'));
    const short = (await s.pay.salaryMonth('2027-02-05')).lines.find((l) => l.employeeId === empId)!;
    expect(short.basePaise + short.deductionPaise).toBe(1_400_000);
    const closed = await s.pay.finalise('2027-02-10');
    expect(closed).toMatchObject({ month: '2027-02-01', end: '2027-02-14', status: 'final' });
    await expect(s.pay.raise({ employeeId: empId, kind: 'incentive', workDate: '2027-02-14', reason: 'Too late', rupees: 100 })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.pay.raise({ employeeId: empId, kind: 'incentive', workDate: '2027-02-15', reason: 'In time', rupees: 100 })).resolves.toMatchObject({ status: 'given' });
    expect((await s.pay.reopen('2027-02-03', 'Wrong hours')).status).toBe('draft');
  });

  it('the Admin can start any day now: pay runs from the latest such day, and a closed period is never touched', async () => {
    const { s, as, setTime } = await world(t0);
    await expect(s.pay.setCycle({ startDay: 15, from: '2026-12-15' })).rejects.toMatchObject({ code: 'FORBIDDEN' }); // a Super User only looks
    expect(await s.pay.period()).toMatchObject({ startDay: 1 });
    await as('admin');
    expect(await s.pay.setCycle({ startDay: 15, from: '2026-12-15' })).toEqual({ start: '2026-12-15', end: '2027-01-14', fullDays: 31, told: 0 });
    expect(await s.pay.period()).toMatchObject({ start: '2026-12-15', end: '2027-01-14', startDay: 15, next: null });
    expect(await s.pay.period('2026-12-14')).toMatchObject({ start: '2026-12-01', end: '2026-12-14' });
    expect(await s.pay.setCycle({ startDay: 14, from: '2026-12-14' })).toMatchObject({ start: '2026-12-14', end: '2027-01-13' });
    expect(await s.pay.setCycle({ startDay: 10, from: '2026-12-10' })).toMatchObject({ start: '2026-12-10', end: '2027-01-09' });
    setTime(at('2027-01-12', '10:00'));
    await s.pay.finalise('2027-01-09');
    await expect(s.pay.setCycle({ startDay: 5, from: '2027-01-05' })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await s.pay.setCycle({ startDay: 11, from: '2027-01-11' })).toMatchObject({ start: '2027-01-11', end: '2027-02-10' });
    expect(await s.pay.period('2027-01-10')).toMatchObject({ start: '2027-01-10', end: '2027-01-10' });
  });

  it('a change is told to the test person only, until the Admin turns notices on; an employee can change nothing', async () => {
    const { s, as, empId } = await world(t0);
    await expect(s.pay.setNotice({ everyone: true, testPersonId: null })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await as('admin');
    expect(await s.pay.setNotice({ everyone: false, testPersonId: empId })).toMatchObject({ noticeEveryone: false, noticeTestPersonId: empId });
    expect((await s.pay.setCycle({ startDay: 15, from: '2027-02-01' })).told).toBe(1);
    expect((await s.notifications.listMine()).filter((n) => n.kind === 'pay_period')).toHaveLength(0);
    await as('superUser');
    expect((await s.notifications.listMine()).filter((n) => n.kind === 'pay_period')).toHaveLength(0);
    await as('employee');
    expect((await s.notifications.listMine()).filter((n) => n.kind === 'pay_period')).toHaveLength(1);
    await expect(s.pay.setCycle({ startDay: 20, from: '2027-02-01' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.pay.period()).rejects.toMatchObject({ code: 'FORBIDDEN' }); // staff do not see the pay dates
  });
});
