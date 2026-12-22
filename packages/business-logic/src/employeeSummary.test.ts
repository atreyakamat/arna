import { describe, expect, it } from 'vitest';
import { employeeSummary, monthTrend } from './employeeSummary';
import type { StatementCode } from './statement';

const rep = (n: number, c: StatementCode) => Array.from({ length: n }, () => c);
const base = { month: '2026-11-01', today: '2026-12-22', days: [], stats: null, report: null, leave: [] } as const;

describe('employeeSummary: the numbers on the statement, for one person', () => {
  it('Gunja (November): 24 present, 5 weekly offs, 1 absent → 29 working days considered', () => {
    const codes = [...rep(24, 'P'), ...rep(5, 'WO'), 'A'] as StatementCode[];
    const s = employeeSummary({ ...base, codes });
    expect(s.totals).toMatchObject({ presentDays: 24, weeklyOffs: 5, absentLeaves: 1, totalDays: 30, workingDaysConsidered: 29 });
    expect(s.absentDates).toEqual(['2026-11-30']);
  });

  it('Sanjeev: 16 present and 14 days on unpaid leave → 16 working days considered', () => {
    const s = employeeSummary({ ...base, codes: [...rep(16, 'P'), ...rep(14, 'L')] });
    expect(s.totals.presentDays).toBe(16);
    expect(s.totals.workingDaysConsidered).toBe(16);
    expect(s.unpaidLeaveDays).toBe(14);
  });

  it('Raju: six blank days before joining are not absences and are not counted as employed', () => {
    const s = employeeSummary({ ...base, codes: [...rep(6, ''), ...rep(24, 'P')] });
    expect(s.totals.presentDays).toBe(24);
    expect(s.totals.workingDaysConsidered).toBe(24);
    expect(s.employedDays).toBe(24);
    expect(s.absentDates).toEqual([]);
  });

  it('half days count half present and half absent, and are listed', () => {
    const s = employeeSummary({ ...base, codes: ['HD', 'P', 'HD', ...rep(27, 'P')] });
    expect(s.halfDays).toBe(2);
    expect(s.totals.presentDays).toBe(29);
    expect(s.totals.absentLeaves).toBe(1);
  });

  it('in a 31-day month the dates line up with the codes', () => {
    const s = employeeSummary({ ...base, month: '2026-12-01', codes: [...rep(30, 'P'), 'A'] });
    expect(s.absentDates).toEqual(['2026-12-31']);
    expect(s.totals.totalDays).toBe(31);
  });

  it('checklist share is done over due, and null when nothing was due', () => {
    const r = { checklistDue: 40, checklistDone: 30, checklistMissed: 10, checklistOnTime: 25, tasksGiven: 4, doneOnTime: 2, doneLate: 1, stillOpen: 1 };
    expect(employeeSummary({ ...base, codes: rep(30, 'P'), report: r }).checklistShare).toBe(0.75);
    expect(employeeSummary({ ...base, codes: rep(30, 'P'), report: { ...r, checklistDue: 0, checklistDone: 0, checklistMissed: 0 } }).checklistShare).toBeNull();
    expect(employeeSummary({ ...base, codes: rep(30, 'P'), report: null }).checklistShare).toBeNull();
  });

  it('flags only what needs a look, and says nothing for a clean month', () => {
    expect(employeeSummary({ ...base, codes: rep(30, 'P') }).flags).toEqual([]);
    const f = employeeSummary({
      ...base, codes: [...rep(3, 'A'), ...rep(27, 'P')],
      stats: { lateDays: 4, exceptionDays: 0, workedMinutes: 0, avgMinutesPerPresentDay: 0, attendanceRate: 0.9, punctualityRate: 0.8 },
      days: [{ date: '2026-11-04', kind: 'working', leaveType: null, leavePaid: null, paidMinutes: 480, workedMinutes: 0, firstIn: null, openSession: true }],
    }).flags;
    expect(f).toEqual(['Absent 3 days', 'Late 4 times', 'Never checked out on 1 day']);
  });

  it('an empty month never divides by zero', () => {
    const s = employeeSummary({ ...base, codes: rep(30, '') });
    expect(s.employedDays).toBe(0);
    expect(s.totals.presentDays).toBe(0);
    expect(s.flags).toEqual([]);
  });
});

describe('monthTrend', () => {
  it('gives present, absent and working days for each month, oldest first', () => {
    const t = monthTrend([
      { month: '2026-10-01', codes: [...rep(29, 'P'), 'A', 'P'] },
      { month: '2026-11-01', codes: [...rep(30, 'P')] },
    ]);
    expect(t.map((x) => x.month)).toEqual(['2026-10-01', '2026-11-01']);
    expect(t[0]).toMatchObject({ presentDays: 30, absentDays: 1 });
    expect(t[1]).toMatchObject({ presentDays: 30, absentDays: 0 });
  });
});
