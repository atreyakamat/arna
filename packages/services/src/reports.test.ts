import { describe, expect, it } from 'vitest';
import { describeRecurrence, monthStart, taskLogCsv, tickedText } from '@arna/validation';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { camelRow, toDailyRow } from './supabase';

// Wed 16 Dec 2026. Demo shift Mon-Sat 09:00-18:00; 19 Dec is a holiday; Sunday 20 Dec is off.
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const NEAR = { latitude: 15.5940, longitude: 73.8081 };

async function world(start = at('2026-12-16', '09:05')) {
  let t = start;
  const s = createInMemoryServices({ seed: 'full', now: () => t });
  const as = async (who: 'admin' | 'superUser' | 'employee') => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
  };
  await as('admin');
  const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  let n = 0;
  const punch = async (eventType: 'check_in' | 'check_out', extra: Record<string, unknown> = {}) => {
    const [shop] = await s.workplaces.listForEmployee(empId);
    return s.attendance.record({ workplaceId: shop!.id, eventType, gpsState: 'ok', ...NEAR, idempotencyKey: `rep-key-${++n}-pad`, ...extra } as never);
  };
  /** Two daily duties in force from 15 Dec (assigned the day before). */
  const duties = async () => {
    const back = t; t = at('2026-12-14', '10:00');
    try {
      for (const title of ['Open the shutters', 'Count the cash']) {
        const item = await s.checklists.saveItem({ title, recurrence: { kind: 'daily' } } as never);
        await s.checklists.setAssignment({ itemId: item.id, employeeId: empId, assigned: true });
      }
    } finally { t = back; }
  };
  const me = <T extends { employeeId: string }>(rows: T[]): T => rows.find((r) => r.employeeId === empId)!;
  return { s, empId, as, punch, duties, me, setTime: (x: number) => { t = x; } };
}

describe('work reports (in-memory adapter mirrors 0033)', () => {
  it('only Admin and Super User can open reports; employees are refused everywhere', async () => {
    const w = await world();
    expect(Array.isArray(await w.s.reports.daily('2026-12-16'))).toBe(true);
    await w.as('superUser');
    expect(Array.isArray(await w.s.reports.monthly('2026-12'))).toBe(true);
    await w.as('employee');
    for (const call of [
      () => w.s.reports.daily('2026-12-16'), () => w.s.reports.monthly('2026-12'),
      () => w.s.reports.checklistBreakdown('2026-12'), () => w.s.reports.tasks('2026-12'),
    ]) await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await w.s.auth.signOut();
    await expect(w.s.reports.daily('2026-12-16')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('lists each task with the time it was ticked, and "Not done" otherwise', async () => {
    const w = await world();
    await w.duties();
    await w.as('employee');
    await w.punch('check_in');
    const first = (await w.s.checklists.myChecklist()).find((o) => o.title === 'Count the cash')!;
    w.setTime(at('2026-12-16', '11:30'));
    await w.s.checklists.complete(first.id, true);
    await expect(w.s.reports.taskLog('2026-12-16', '2026-12-16')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await w.as('admin');
    const rows = (await w.s.reports.taskLog('2026-12-16', '2026-12-16')).filter((r) => r.employeeId === w.empId);
    const ticked = rows.find((r) => r.title === 'Count the cash')!;
    expect(tickedText(ticked)).toMatch(/11:30\s?am/i);
    expect(tickedText(rows.find((r) => r.title === 'Open the shutters')!)).toBe('Not done');
    expect(taskLogCsv([{ ...ticked, title: '=1+1' }])).toContain('"\'=1+1"');
    await expect(w.s.reports.taskLog('2026-10-01', '2026-12-16')).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('refuses future days, bad dates and anything older than a year', async () => {
    const w = await world();
    await expect(w.s.reports.daily('2026-12-17')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.reports.daily('not a date')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.reports.daily('2025-12-01')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.reports.monthly('2027-01')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.reports.monthly('2025-11')).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(Array.isArray(await w.s.reports.monthly('2025-12'))).toBe(true);
  });

  it('daily: today, before the shift ends, nobody who has not checked in is "Not in yet" - never "Absent"; after the shift ends they are Absent', async () => {
    const w = await world(at('2026-12-16', '09:05'));
    expect(w.me(await w.s.reports.daily('2026-12-16'))).toMatchObject({ status: 'not_in_yet', dayKind: 'working' });
    w.setTime(at('2026-12-16', '17:59'));
    expect(w.me(await w.s.reports.daily('2026-12-16'))).toMatchObject({ status: 'not_in_yet' });
    w.setTime(at('2026-12-16', '18:01'));
    expect(w.me(await w.s.reports.daily('2026-12-16'))).toMatchObject({ status: 'absent' });
    // a day that is already over is Absent, whatever the time now
    w.setTime(at('2026-12-17', '09:05'));
    expect(w.me(await w.s.reports.daily('2026-12-16'))).toMatchObject({ status: 'absent' });
    // someone who did check in is never "Not in yet"
    await w.as('employee'); w.setTime(at('2026-12-17', '09:10')); await w.punch('check_in');
    await w.as('admin');
    expect(w.me(await w.s.reports.daily('2026-12-17')).status).not.toBe('not_in_yet');
    // the monthly count of absent days does not count a day that is still going
    w.setTime(at('2026-12-18', '09:05'));
    const m1 = (await w.s.reports.monthly('2026-12')).find((r) => r.employeeId === w.empId)!;
    w.setTime(at('2026-12-18', '19:00'));
    const m2 = (await w.s.reports.monthly('2026-12')).find((r) => r.employeeId === w.empId)!;
    expect(m2.absentDays).toBe(m1.absentDays + 1); // 18 Dec only becomes an absent day once the shift has ended
  });

  it('daily: absent before check-in, then partial with what is missing, then complete', async () => {
    const w = await world();
    await w.duties();
    expect(w.me(await w.s.reports.daily('2026-12-16'))).toMatchObject({ status: 'not_in_yet', dayKind: 'working', shiftName: 'Day', checklistDue: 2 });
    await w.as('employee');
    await w.punch('check_in');
    const [a, b] = await w.s.checklists.myChecklist();
    await w.s.checklists.complete(a!.id, true);
    await w.as('admin');
    const mid = w.me(await w.s.reports.daily('2026-12-16'));
    expect(mid).toMatchObject({ status: 'partial', checklistDue: 2, checklistDone: 1, missed: [b!.title] });
    expect(mid.firstIn).not.toBeNull();
    await w.as('employee');
    await w.s.checklists.complete(b!.id, true);
    await w.as('admin');
    expect(w.me(await w.s.reports.daily('2026-12-16'))).toMatchObject({ status: 'complete', checklistDone: 2, missed: [] });
  });

  it('a day nobody opened still counts: duties are made and shown as missed; a holiday is a working day', async () => {
    const w = await world(at('2026-12-21', '10:00'));
    await w.duties();
    const tue = w.me(await w.s.reports.daily('2026-12-15'));
    expect(tue).toMatchObject({ status: 'absent', checklistDue: 2, checklistDone: 0 });
    expect(tue.missed).toEqual(['Count the cash', 'Open the shutters']);
    expect(w.me(await w.s.reports.daily('2026-12-19'))).toMatchObject({ status: 'absent', dayKind: 'working', checklistDue: 2 });
    expect(w.me(await w.s.reports.daily('2026-12-20'))).toMatchObject({ status: 'off', dayKind: 'off' });
  });

  it('carry-forward: yesterday\'s unticked duty shows the next day, can be ticked, and counts as done late', async () => {
    const w = await world();
    await w.duties();
    await w.as('employee');
    await w.punch('check_in');
    const [a] = await w.s.checklists.myChecklist();
    await w.s.checklists.complete(a!.id, true);
    w.setTime(at('2026-12-16', '18:05'));
    await w.punch('check_out', { note: 'Ran out of time', exceptionReason: 'Shutter was jammed' });
    // next morning
    w.setTime(at('2026-12-17', '09:10'));
    const missed = await w.s.checklists.myMissed();
    // newest first: yesterday's one, then both from the 15th (a day she never opened)
    expect(missed.map((m) => [m.date, m.title])).toEqual([
      ['2026-12-16', 'Open the shutters'], ['2026-12-15', 'Count the cash'], ['2026-12-15', 'Open the shutters'],
    ]);
    // it does not stop check-in
    expect((await w.punch('check_in')).eventType).toBe('check_in');
    const ticked = await w.s.checklists.completeMissed(missed[0]!.id);
    expect(ticked.status).toBe('completed');
    expect((await w.s.checklists.completeMissed(missed[0]!.id)).completedAt).toBe(ticked.completedAt); // twice is fine
    expect(await w.s.checklists.myMissed()).toHaveLength(2);
    // today's items go through today's list, not here
    const [today] = await w.s.checklists.myChecklist();
    await expect(w.s.checklists.completeMissed(today!.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    await w.as('admin');
    await expect(w.s.checklists.myMissed()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const wed = w.me(await w.s.reports.daily('2026-12-16'));
    expect(wed).toMatchObject({ status: 'partial', checklistDone: 1, checklistDoneLate: 1, missed: ['Open the shutters'], checkoutNote: 'Ran out of time' });
  });

  it('carry-forward stops after 7 days', async () => {
    const w = await world(at('2026-12-24', '09:10'));
    await w.duties();
    await w.as('employee');
    const missed = await w.s.checklists.myMissed();
    expect(new Set(missed.map((m) => m.date))).toEqual(new Set(['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-21', '2026-12-22', '2026-12-23']));
    w.setTime(at('2026-12-26', '09:10'));
    await expect(w.s.checklists.completeMissed(missed.find((m) => m.date === '2026-12-17')!.id)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('monthly: totals match the daily rows; tasks split into one-time, follow-ups, waiting for approval and closed', async () => {
    const w = await world();
    await w.duties();
    const [t1] = await w.s.assigned.create({ kind: 'task', title: 'Fix the sign', assigneeIds: [w.empId], dueDate: '2026-12-16', requiresApproval: true });
    await w.s.assigned.create({ kind: 'follow_up', title: 'Call the supplier', assigneeIds: [w.empId] });
    const [t3] = await w.s.assigned.create({ kind: 'task', title: 'Old job', assigneeIds: [w.empId] });
    await w.s.assigned.create({ kind: 'info', title: 'New price list', assigneeIds: [w.empId] });
    await w.s.assigned.cancel(t3!.id);
    await w.as('employee');
    await w.punch('check_in');
    await w.s.assigned.complete({ id: t1!.id });
    await w.as('admin');
    const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-07', '2026-12-08', '2026-12-09',
      '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-14', '2026-12-15', '2026-12-16'];
    const daily = await Promise.all(days.map((d) => w.s.reports.daily(d)));
    const mine = daily.map((r) => w.me(r));
    const m = w.me(await w.s.reports.monthly('2026-12-16'));
    expect(m.checklistDue).toBe(mine.reduce((n, r) => n + r.checklistDue, 0));
    expect(m.checklistDone).toBe(mine.reduce((n, r) => n + r.checklistDone, 0));
    expect(m.absentDays).toBe(mine.filter((r) => r.status === 'absent').length);
    expect(m.presentDays).toBe(1);
    expect(m).toMatchObject({ tasksGiven: 2, followUpsGiven: 1, infoGiven: 1, awaitingApproval: 1, closedByManagement: 1, stillOpen: 1, checklistMissed: m.checklistDue - m.checklistDone - m.checklistDoneLate });
    // the task handed in counts as done for that day's report
    expect(w.me(await w.s.reports.daily('2026-12-16'))).toMatchObject({ tasksDue: 1, tasksDone: 1 });
    const list = await w.s.reports.tasks('2026-12');
    expect(list.map((x) => [x.title, x.status, x.onTime])).toEqual([
      ['Fix the sign', 'submitted', null], ['Call the supplier', 'open', null], ['Old job', 'cancelled', null],
    ]);
    await w.s.assigned.decide({ id: t1!.id, approve: true });
    expect((await w.s.reports.tasks('2026-12'))[0]).toMatchObject({ status: 'done', onTime: true });
  });

  it('checklist breakdown: per duty, how it repeats and how often it was missed', async () => {
    const w = await world();
    await w.duties();
    const rows = (await w.s.reports.checklistBreakdown('2026-12')).filter((r) => r.employeeId === w.empId);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ due: 2, done: 0, missed: 2, recurrence: { kind: 'daily' } });
    expect(describeRecurrence(rows[0]!.recurrence)).toBe('Daily');
  });
});

describe('report helpers', () => {
  it('month start and plain-words recurrence', () => {
    expect(monthStart('2026-12')).toBe('2026-12-01');
    expect(monthStart('2026-12-18')).toBe('2026-12-01');
    expect(describeRecurrence({ kind: 'weekdays', days: [5, 1] })).toBe('Mon, Fri');
    expect(describeRecurrence({ kind: 'weekly', day: 0 })).toBe('Weekly, Sun');
    expect(describeRecurrence({ kind: 'monthly', day: 15 })).toBe('Monthly, day 15');
    expect(describeRecurrence(null)).toBe('Daily');
  });
  it('maps database rows', () => {
    expect(camelRow({ employee_id: 'x', checklist_done_late: 2, full_name: 'A' })).toEqual({ employeeId: 'x', checklistDoneLate: 2, fullName: 'A' });
    const r = toDailyRow({
      employee_id: 'e', full_name: 'A', employee_code: null, department: null, shift_name: 'Day', shift_start: '09:00:00', shift_end: '18:00:00',
      day_kind: 'working', first_in: null, last_out: null, is_late: false, checkout_note: null, checklist_due: 1, checklist_done: 0,
      checklist_done_late: 0, checklist_on_time: 0, tasks_due: 0, tasks_done: 0, missed: null, status: 'absent',
    });
    expect(r).toMatchObject({ shiftStart: '09:00', shiftEnd: '18:00', missed: [], status: 'absent' });
  });
});
