import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { toPayAdjustment, toSalaryLine, toUpcoming } from './supabase';

// Demo shift Mon-Sat 09:00-18:00; 19 Dec 2026 is a holiday (Goa Liberation Day); Sundays are off.
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const NEAR = { latitude: 15.594, longitude: 73.8081 };

async function world(start = at('2026-11-05', '09:00')) {
  let t = start;
  const s = createInMemoryServices({ seed: 'full', now: () => t });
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

describe('pay (in-memory adapter mirrors 0042)', () => {
  it('salary from hours x rate, penalties after the employee answers, incentives at once; finalise freezes and locks the month', async () => {
    const { s, as, empId, punch, setTime } = await world();
    await punch(at('2026-11-05', '09:00'), 'check_in');
    await punch(at('2026-11-05', '13:00'), 'check_out');
    await punch(at('2026-11-05', '14:00'), 'check_in');
    await punch(at('2026-11-05', '18:00'), 'check_out');
    await punch(at('2026-11-06', '09:00'), 'check_in'); // never checked out
    setTime(at('2026-12-16', '10:00'));

    await as('employee');
    await expect(s.pay.setRate({ employeeId: empId, rupeesPerHour: 100, effectiveFrom: '2026-11-01' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await as('superUser');
    await expect(s.pay.setRate({ employeeId: empId, rupeesPerHour: 0.5, effectiveFrom: '2026-11-01' })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await s.pay.setRate({ employeeId: empId, rupeesPerHour: 100, effectiveFrom: '2026-11-01' })).toMatchObject({ ratePaise: 10_000 });

    let nov = await s.pay.salaryMonth('2026-11');
    expect(nov.status).toBe('draft');
    expect(nov.lines.find((l) => l.employeeId === empId)).toMatchObject({ daysPresent: 2, workedMinutes: 480, openSessions: 1, basePaise: 80_000, totalPaise: 80_000 });

    expect((await s.pay.settings()).adjustmentPaise).toBe(20_000);
    const pen = await s.pay.raise({ employeeId: empId, kind: 'penalty', workDate: '2026-11-06', reason: 'Did not check out' });
    expect(pen).toMatchObject({ status: 'pending', amountPaise: 20_000 });
    await expect(s.pay.raise({ employeeId: empId, kind: 'penalty', workDate: '2026-12-20', reason: 'Future' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.pay.raise({ employeeId: empId, kind: 'penalty', workDate: '2026-11-06', reason: ' ' })).rejects.toMatchObject({ code: 'VALIDATION' });
    const inc = await s.pay.raise({ employeeId: empId, kind: 'incentive', workDate: '2026-11-05', reason: 'Stayed for the stock count' });
    expect(inc.status).toBe('given');
    await expect(s.pay.setAdjustmentAmount(250)).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await as('employee');
    expect((await s.notifications.listMine()).map((x) => x.title)).toEqual(expect.arrayContaining(['Penalty of ₹200: please accept or dispute', 'Incentive of ₹200']));
    expect(await s.pay.myAdjustments()).toHaveLength(2);
    expect(await s.pay.listRates()).toHaveLength(1);
    await expect(s.pay.respond({ id: pen.id, accept: false })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await s.pay.respond({ id: pen.id, accept: false, reason: 'My phone died, I left at 6' })).toMatchObject({ status: 'disputed' });
    await expect(s.pay.respond({ id: pen.id, accept: true })).rejects.toMatchObject({ code: 'CONFLICT' });

    await as('superUser');
    await expect(s.pay.decideDispute({ id: pen.id, uphold: true, note: 'Rules' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    nov = await s.pay.salaryMonth('2026-11');
    expect(nov.lines.find((l) => l.employeeId === empId)).toMatchObject({ pendingPenalties: 1, penaltyPaise: 0, incentivePaise: 20_000, totalPaise: 100_000 });
    await as('admin');
    expect((await s.notifications.listMine()).some((x) => x.kind === 'pay_dispute' && x.flagged)).toBe(true);
    expect(await s.pay.decideDispute({ id: pen.id, uphold: true, note: 'Please fix it with a correction next time' })).toMatchObject({ status: 'upheld' });
    expect(await s.pay.setAdjustmentAmount(250)).toEqual({ adjustmentPaise: 25_000 });

    await expect(s.pay.finalise('2026-12')).rejects.toMatchObject({ code: 'VALIDATION' });
    nov = await s.pay.finalise('2026-11');
    expect(nov).toMatchObject({ status: 'final', finalisedByName: 'Demo Admin' });
    expect(nov.lines.find((l) => l.employeeId === empId)).toMatchObject({ penaltyPaise: 20_000, incentivePaise: 20_000, totalPaise: 80_000 });
    await expect(s.pay.finalise('2026-11')).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.pay.raise({ employeeId: empId, kind: 'penalty', workDate: '2026-11-20', reason: 'Late' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.pay.setRate({ employeeId: empId, rupeesPerHour: 150, effectiveFrom: '2026-11-15' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.pay.cancel({ id: inc.id, note: 'Mistake' })).rejects.toMatchObject({ code: 'CONFLICT' });

    await as('employee');
    expect(await s.pay.mySalary()).toEqual([expect.objectContaining({ month: '2026-11-01', totalPaise: 80_000 })]);
    await as('superUser');
    await expect(s.pay.reopen('2026-11', '')).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await s.pay.reopen('2026-11', 'Rate was wrong')).toMatchObject({ status: 'draft', reopenReason: 'Rate was wrong' });
    expect((await s.pay.cancel({ id: inc.id, note: 'Counted twice' })).status).toBe('cancelled');
    await as('employee');
    expect(await s.pay.mySalary()).toEqual([]);
  });

  it('a raise mid-month splits the month at its start date', async () => {
    const { s, as, empId, punch, setTime } = await world();
    await punch(at('2026-11-05', '09:00'), 'check_in');
    await punch(at('2026-11-05', '17:00'), 'check_out');
    await punch(at('2026-11-10', '09:00'), 'check_in');
    await punch(at('2026-11-10', '17:00'), 'check_out');
    setTime(at('2026-12-16', '10:00'));
    await as('superUser');
    await s.pay.setRate({ employeeId: empId, rupeesPerHour: 100, effectiveFrom: '2026-11-01' });
    await s.pay.setRate({ employeeId: empId, rupeesPerHour: 120.5, effectiveFrom: '2026-11-08' });
    expect((await s.pay.salaryMonth('2026-11-20')).lines.find((l) => l.employeeId === empId))
      .toMatchObject({ basePaise: 80_000 + 96_400, ratePaise: 12_050, rateChanges: 1, missingRateDays: 0 });
    expect(await s.pay.listRates(empId)).toHaveLength(2);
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
    expect((await s.checklists.myChecklist()).find((o) => o.title === 'Clean the spill')).toMatchObject({ source: 'as_required', isRequired: true });
    setTime(at('2026-12-17', '10:00'));
    expect((await s.checklists.myChecklist()).some((o) => o.title === 'Clean the spill')).toBe(false);
    setTime(at('2026-12-20', '10:00')); // Sunday off
    await as('superUser');
    expect(await s.checklists.sendAsRequired({ itemId: item.id, employeeIds: [empId] })).toEqual({ sent: 0, notWorking: 1, already: 0 });
  });

  it('monthly: due 20 Dec (Sunday, and 19 Dec is a holiday) lands on Fri 18 Dec; reminders and early tick', async () => {
    const { s, as, empId, setTime } = await world();
    setTime(at('2026-12-16', '10:00'));
    await as('superUser');
    const item = await s.checklists.saveItem({ title: 'Pay the electricity bill', recurrence: { kind: 'monthly', day: 20 } });
    await s.checklists.setAssignment({ itemId: item.id, employeeId: empId, assigned: true });
    await as('employee');
    expect(await s.checklists.myUpcoming()).toEqual([expect.objectContaining({ title: 'Pay the electricity bill', dueDate: '2026-12-18', status: 'pending' })]);
    const reminders = (await s.notifications.listMine()).filter((n) => n.kind === 'monthly_due');
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.body).toContain('in 2 days');
    expect((await s.notifications.listMine()).filter((n) => n.kind === 'monthly_due')).toHaveLength(1); // once a day
    expect(await s.checklists.completeEarly(item.id, true)).toMatchObject({ status: 'completed', dueDate: '2026-12-18' });
    setTime(at('2026-12-17', '10:00'));
    expect((await s.notifications.listMine()).filter((n) => n.kind === 'monthly_due')).toHaveLength(1); // ticked: no new one
    setTime(at('2026-12-18', '10:00'));
    expect((await s.checklists.myChecklist()).filter((o) => o.title === 'Pay the electricity bill'))
      .toEqual([expect.objectContaining({ status: 'completed', source: 'monthly' })]);
    await expect(s.checklists.completeEarly(item.id, false)).rejects.toMatchObject({ code: 'CONFLICT' }); // today: use the list
  });
});

describe('row mappers', () => {
  it('map database rows', () => {
    expect(toUpcoming({ item_id: 'i', title: 'T', due_date: '2026-12-18', is_required: true, target_time: '10:00:00', status: null }))
      .toEqual({ itemId: 'i', title: 'T', dueDate: '2026-12-18', isRequired: true, targetTime: '10:00', status: 'pending' });
    expect(toSalaryLine({ employee_id: 'e', full_name: 'A', employee_code: null, days_present: 1, worked_minutes: 60, open_sessions: 0, missing_rate_days: 0,
      rate_paise: 10000, rate_changes: 0, base_paise: '10000', incentive_paise: '0', incentives: 0, penalty_paise: '20000', penalties: 1, pending_penalties: 0, total_paise: '-10000' }))
      .toMatchObject({ basePaise: 10_000, penaltyPaise: 20_000, totalPaise: -10_000 });
    expect(toPayAdjustment({ id: 'x', employee_id: 'e', kind: 'penalty', amount_paise: 20000, work_date: '2026-12-01', reason: 'Late', occurrence_id: null, item_id: null,
      status: 'pending', raised_by: 'm', created_at: 'c', responded_at: null, dispute_reason: null, decided_at: null, decision_note: null, raiser: { full_name: 'Boss' } }))
      .toMatchObject({ kind: 'penalty', amountPaise: 20_000, raisedByName: 'Boss', employeeName: null });
  });
});
