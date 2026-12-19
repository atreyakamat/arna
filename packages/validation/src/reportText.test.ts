import { describe, expect, it } from 'vitest';
import { dailyReportText, monthlyReportText } from './reportText';
import type { DailyReportRow, MonthlyReportRow } from './domain';

const day = (over: Partial<DailyReportRow>): DailyReportRow => ({
  employeeId: 'e', fullName: 'Asha', employeeCode: null, department: null, shiftName: 'Day', shiftStart: '09:00', shiftEnd: '18:00',
  dayKind: 'working', firstIn: '2026-12-16T03:40:00Z', lastOut: null, isLate: true, checkoutNote: null, sentLater: false, checklistDue: 2, checklistDone: 1,
  checklistDoneLate: 0, checklistOnTime: 1, tasksDue: 0, tasksDone: 0, missed: ['Count the cash'], status: 'partial', ...over,
});

describe('report text for sharing', () => {
  it('daily: says when the times were sent later from the phone', () => {
    expect(dailyReportText('2026-12-16', [day({ sentLater: true })])).toContain('(late), out - (sent later from the phone, no signal)');
    expect(dailyReportText('2026-12-16', [day({})])).not.toContain('sent later');
  });
  it('daily: status, times, duties and what was not done', () => {
    const txt = dailyReportText('2026-12-16', [day({}), day({ fullName: 'Ravi', status: 'absent', firstIn: null, missed: [] })]);
    expect(txt).toMatch(/^Arna daily work report, Wed, 16 Dec,? 2026/);
    expect(txt).toContain('Asha: Some done');
    expect(txt).toMatch(/In 9:10\s?am \(late\), out -/i);
    expect(txt).toContain('Duties 1/2');
    expect(txt).toContain('Not done: Count the cash');
    expect(txt).toContain('Ravi: Absent');
    expect(txt).not.toContain('Ravi: Absent\n  In');
  });
  it('monthly: lists who fell short only when someone did', () => {
    const row = { employeeId: 'e', fullName: 'Asha', employeeCode: null, department: null, workingDays: 20, presentDays: 19, lateDays: 2, absentDays: 1,
      completeDays: 15, partialDays: 4, notDoneDays: 0, checklistDue: 40, checklistDone: 36, checklistDoneLate: 1, checklistOnTime: 30, checklistMissed: 3,
      tasksGiven: 3, followUpsGiven: 1, infoGiven: 0, doneOnTime: 2, doneLate: 1, stillOpen: 1, awaitingApproval: 0, closedByManagement: 0 } satisfies MonthlyReportRow;
    const clean = monthlyReportText('2026-12', [row], [], []);
    expect(clean).toContain('Arna monthly work report, December 2026');
    expect(clean).toContain('present 19/20 days');
    expect(clean).not.toContain('Who fell short');
    const short = monthlyReportText('2026-12-05', [row], [{ employeeId: 'e', fullName: 'Asha', itemId: 'i', title: 'Count the cash', recurrence: { kind: 'weekdays', days: [1, 3] }, isRequired: true, due: 8, done: 5, doneLate: 0, missed: 3 }],
      [{ id: 't', employeeId: 'e', fullName: 'Asha', kind: 'task', title: 'Fix the sign', dueDate: '2026-12-03', status: 'done', requiresApproval: false, completedAt: '2026-12-05T05:00:00Z', onTime: false }]);
    expect(short).toContain('- Asha: Count the cash (Mon, Wed) missed 3 of 8');
    expect(short).toContain('- Asha: Fix the sign done late');
  });
});
