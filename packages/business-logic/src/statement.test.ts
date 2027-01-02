import { describe, expect, it } from 'vitest';
import { datesBetween } from './insights';
import { daysInMonthOf, statementDayCode, statementTotals, weekdayLetter, type StatementCode, type StatementContext, type StatementDay } from './statement';

const ctx: StatementContext = { today: '2026-12-20', started: '2026-01-01', leftAfter: null };
const day = (over: Partial<StatementDay> = {}): StatementDay => ({
  date: '2026-12-10', kind: 'working', leaveType: null, leavePaid: null, paidMinutes: 480, workedMinutes: 480,
  firstIn: '2026-12-10T03:30:00Z', openSession: false, ...over,
});
const absent = (over: Partial<StatementDay> = {}) => day({ firstIn: null, workedMinutes: 0, ...over });

describe('statementDayCode: one test per rule', () => {
  it('blank before the start date', () => expect(statementDayCode(day({ date: '2025-12-31' }), ctx)).toBe(''));
  it('the day of joining counts', () => expect(statementDayCode(day({ date: '2026-01-01' }), ctx)).toBe('P'));
  it('blank after today', () => expect(statementDayCode(absent({ date: '2026-12-21' }), ctx)).toBe(''));
  it('blank after the last check-in of a person who left', () => {
    expect(statementDayCode(absent({ date: '2026-12-12' }), { ...ctx, leftAfter: '2026-12-11' })).toBe('');
    expect(statementDayCode(day({ date: '2026-12-11' }), { ...ctx, leftAfter: '2026-12-11' })).toBe('P');
  });
  it('paid casual leave is CL, paid sick leave is SL, unpaid leave is L', () => {
    expect(statementDayCode(day({ kind: 'leave', firstIn: null, leaveType: 'casual', leavePaid: true }), ctx)).toBe('CL');
    expect(statementDayCode(day({ kind: 'leave', firstIn: null, leaveType: 'sick', leavePaid: true }), ctx)).toBe('SL');
    expect(statementDayCode(day({ kind: 'leave', firstIn: null, leaveType: 'sick', leavePaid: false }), ctx)).toBe('L');
    expect(statementDayCode(day({ kind: 'leave', firstIn: null, leaveType: 'casual', leavePaid: false }), ctx)).toBe('L');
  });
  it('a full day is P', () => expect(statementDayCode(day(), ctx)).toBe('P'));
  it('exactly half of the paid hours is a half day', () => expect(statementDayCode(day({ workedMinutes: 240 }), ctx)).toBe('HD'));
  it('a little over half is P', () => expect(statementDayCode(day({ workedMinutes: 241 }), ctx)).toBe('P'));
  it('a short day that is still open is P (the person forgot to check out)', () =>
    expect(statementDayCode(day({ workedMinutes: 0, openSession: true }), ctx)).toBe('P'));
  it('weekly off is WO and a public holiday is H', () => {
    expect(statementDayCode(absent({ kind: 'off', paidMinutes: 0 }), ctx)).toBe('WO');
    expect(statementDayCode(absent({ kind: 'holiday', paidMinutes: 0 }), ctx)).toBe('H');
  });
  it('a working day with no check-in is A', () => expect(statementDayCode(absent(), ctx)).toBe('A'));
});

describe('statementDayCode: edge cases', () => {
  it('work on a weekly off is P, never a half day (there are no paid hours to compare with)', () =>
    expect(statementDayCode(day({ kind: 'off', paidMinutes: 0, workedMinutes: 120 }), ctx)).toBe('P'));
  it('work on a public holiday is P', () => expect(statementDayCode(day({ kind: 'holiday', paidMinutes: 0 }), ctx)).toBe('P'));
  it('today without a check-in is blank, not absent (the shift may not have started)', () =>
    expect(statementDayCode(absent({ date: '2026-12-20' }), ctx)).toBe(''));
  it('today with a check-in is P', () => expect(statementDayCode(day({ date: '2026-12-20', openSession: true }), ctx)).toBe('P'));
  it('leave wins over an attendance row on the same day', () =>
    expect(statementDayCode(day({ kind: 'leave', leaveType: 'casual', leavePaid: true }), ctx)).toBe('CL'));
  it('leave in the future is blank', () =>
    expect(statementDayCode(absent({ kind: 'leave', date: '2026-12-28', leaveType: 'casual', leavePaid: true }), ctx)).toBe(''));
});

const seq = (s: string): StatementCode[] => s.split(' ').map((c) => (c === '-' ? '' : (c as StatementCode)));

describe('statementTotals', () => {
  it('counts each code', () => {
    const t = statementTotals(seq('P P P WO A CL SL L H - -'), 31);
    expect(t).toEqual({ presentDays: 3, weeklyOffs: 1, absentLeaves: 2, leavesCL: 1, leavesSL: 1, totalDays: 31, workingDaysConsidered: 3 + 1 + 1 + 1 + 1 });
  });
  it('a half day is half present and half absent', () => {
    const t = statementTotals(seq('P HD HD'), 30);
    expect(t.presentDays).toBe(2);
    expect(t.absentLeaves).toBe(1);
    expect(t.workingDaysConsidered).toBe(2);
  });
  it('blank days count nowhere but the month still has its days', () => {
    const t = statementTotals(seq('- - -'), 28);
    expect(t.workingDaysConsidered).toBe(0);
    expect(t.totalDays).toBe(28);
  });
  it('present plus absent plus offs plus leaves plus holidays never exceeds the days with a code', () => {
    const codes = seq('P P HD WO A CL H L SL P');
    const t = statementTotals(codes, 31);
    expect(t.presentDays + t.absentLeaves + t.weeklyOffs + t.leavesCL + t.leavesSL + 1 /* H */).toBe(codes.length);
  });
});

describe('month helpers', () => {
  it('every date of a pay period, across months and the year end', () => {
    expect(datesBetween('2026-02-01', '2026-02-28')).toHaveLength(28);
    expect(datesBetween('2028-02-01', '2028-02-29')).toHaveLength(29);
    expect(datesBetween('2026-12-15', '2027-01-14').filter((_, i) => i === 0 || i === 16 || i === 17 || i === 30)).toEqual(['2026-12-15', '2026-12-31', '2027-01-01', '2027-01-14']);
    expect(datesBetween('2026-12-01', '2026-12-01')).toEqual(['2026-12-01']);
  });
  it('days in 28, 29, 30 and 31 day months', () => {
    expect(daysInMonthOf('2026-02-01')).toBe(28);
    expect(daysInMonthOf('2028-02-01')).toBe(29);
    expect(daysInMonthOf('2026-04-01')).toBe(30);
    expect(daysInMonthOf('2026-12-01')).toBe(31);
  });
  it('weekday letters (1 Dec 2026 is a Tuesday)', () => {
    expect(['2026-12-01', '2026-12-02', '2026-12-05', '2026-12-06', '2026-12-07'].map(weekdayLetter).join('')).toBe('TWSSM');
  });
});

describe('statementDayCode: flexible people (no fixed schedule; Arna records the hours they work)', () => {
  const flex: StatementContext = { ...ctx, flexible: true };
  const offDay = (over: Partial<StatementDay> = {}) => day({ kind: 'off', paidMinutes: 0, ...over });
  it('any hours worked is P, whatever the hours', () => {
    expect(statementDayCode(offDay({ workedMinutes: 480 }), flex)).toBe('P');
    expect(statementDayCode(offDay({ workedMinutes: 30 }), flex)).toBe('P');
  });
  it('a day with no check-in is blank, never absent and never a paid weekly off', () => {
    expect(statementDayCode(offDay({ firstIn: null, workedMinutes: 0 }), flex)).toBe('');
    expect(statementDayCode(absent({ kind: 'working' }), flex)).toBe('');
  });
  it('a public holiday is still H, and approved leave is still leave', () => {
    expect(statementDayCode(absent({ kind: 'holiday', paidMinutes: 0 }), flex)).toBe('H');
    expect(statementDayCode(day({ kind: 'leave', firstIn: null, leaveType: 'casual', leavePaid: true }), flex)).toBe('CL');
  });
  it('the same quiet day for a fixed person stays WO, so the difference is the mode and nothing else', () => {
    expect(statementDayCode(offDay({ firstIn: null, workedMinutes: 0 }), ctx)).toBe('WO');
  });
  it('flexible people never get a half day', () => {
    expect(statementDayCode(offDay({ workedMinutes: 120 }), flex)).toBe('P');
  });
  it('the totals count only the days they worked, so 30 quiet days is 0 working days considered, not 30', () => {
    const codes = Array.from({ length: 30 }, (_, i) => statementDayCode(offDay({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, ...(i < 12 ? { workedMinutes: 400 } : { firstIn: null, workedMinutes: 0 }) }), { ...flex, today: '2026-12-20' }));
    const t = statementTotals(codes, 30);
    expect(t.presentDays).toBe(12);
    expect(t.workingDaysConsidered).toBe(12);
    expect(t.absentLeaves).toBe(0);
  });
});
