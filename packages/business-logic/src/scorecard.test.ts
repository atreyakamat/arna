import { describe, expect, it } from 'vitest';
import type { DayHours } from './hours';
import { DEFAULT_SCORECARD_LEVELS, scorecard, scorecardVerdict, type ScorecardInput, scorecardMeaning } from './scorecard';

const day = (n: number, over: Partial<DayHours> = {}): DayHours => ({
  date: `2026-12-${String(n).padStart(2, '0')}`, kind: 'working', leaveType: null, leavePaid: null, paidMinutes: 540, workedMinutes: 540,
  firstIn: '2026-12-01T03:30:00Z', lastOut: '2026-12-01T12:30:00Z', lateIn: false, lateOut: false, shortMinutes: 0, overtimeMinutes: 0,
  openSession: false, autoOut: false, openSince: null, ...over,
});
const absent = (n: number, over: Partial<DayHours> = {}) => day(n, { firstIn: null, lastOut: null, workedMinutes: 0, ...over });
const run = (days: DayHours[], over: Partial<ScorecardInput> = {}) => scorecard({
  days, today: '2026-12-31', countsFrom: '2026-01-01', flexible: false, checklist: { due: 0, onTime: 0 }, tasks: { onTime: 0, late: 0, overdue: 0 },
  levels: DEFAULT_SCORECARD_LEVELS, ...over,
});
const month = (n: number) => Array.from({ length: n }, (_, i) => day(i + 1));

describe('scorecardVerdict', () => {
  it('follows the levels at their edges', () => {
    const v = (p: number) => scorecardVerdict('attendance', p, DEFAULT_SCORECARD_LEVELS);
    expect([v(95), v(94), v(90), v(89)]).toEqual(['good', 'between', 'between', 'watch']);
  });
  it('reads hours as how far short of the shift they are; working longer is never a problem', () => {
    const v = (p: number) => scorecardVerdict('hours', p, DEFAULT_SCORECARD_LEVELS);
    expect([v(130), v(95), v(94), v(91), v(90), v(50)]).toEqual(['good', 'good', 'between', 'between', 'watch', 'watch']);
  });
  it('says nothing when there is nothing to measure', () => expect(scorecardVerdict('tasks', null, DEFAULT_SCORECARD_LEVELS)).toBeNull());
});

describe('scorecard', () => {
  it('a clean month is green, with no reasons', () => {
    const c = run(month(20), { checklist: { due: 100, onTime: 95 }, tasks: { onTime: 9, late: 1, overdue: 0 } });
    expect(c.colour).toBe('green');
    expect(c.reasons).toEqual([]);
    expect(c.numbers.attendance).toMatchObject({ percent: 100, part: 20, whole: 20 });
    expect(c.numbers.tasks.percent).toBe(90);
  });
  it('one absence with no leave is red even when attendance is otherwise good', () => {
    const c = run([...month(29), absent(30)]);
    expect(c.numbers.attendance.percent).toBe(97);
    expect(c.colour).toBe('red');
    expect(c.reasons).toEqual(['Absent 1 day with no leave']);
  });
  it('approved leave and days off are not held against anyone', () => {
    const c = run([...month(10), absent(11, { kind: 'leave' }), absent(12, { kind: 'off', paidMinutes: 0 })]);
    expect(c.numbers.attendance).toMatchObject({ part: 10, whole: 10 });
    expect(c.colour).toBe('green');
  });
  it('days before the person started do not count, but a day they did come in does', () => {
    const c = run([absent(1), day(2), absent(3), day(5)], { countsFrom: '2026-12-05' });
    expect(c.absentDates).toEqual([]);
    expect(c.numbers.attendance).toMatchObject({ part: 2, whole: 2 });
  });
  it('one Watch is amber, two are red', () => {
    const late = month(10).map((d, i) => (i < 3 ? { ...d, lateIn: true } : d));
    expect(run(late).colour).toBe('amber');
    expect(run(late).reasons).toEqual(['Late on 3 of 10 days']);
    expect(run(late, { tasks: { onTime: 1, late: 1, overdue: 1 } }).colour).toBe('red');
  });
  it('between Good and Watch is amber, not green', () => {
    const c = run(month(10), { checklist: { due: 100, onTime: 85 } });
    expect(c.numbers.checklist.verdict).toBe('between');
    expect(c.colour).toBe('amber');
  });
  it('today counts once they are in, is never an absence, and its hours wait until the day is over', () => {
    const today = '2026-12-02';
    expect(run([day(1), absent(2)], { today }).numbers.attendance).toMatchObject({ part: 1, whole: 1 });
    const c = run([day(1), day(2, { workedMinutes: 10 })], { today });
    expect(c.numbers.attendance).toMatchObject({ part: 2, whole: 2 });
    expect(c.numbers.hours.percent).toBe(100);
  });
  it('a day never checked out is left out of the hours and counted apart', () => {
    const c = run([day(1), day(2, { openSession: true, workedMinutes: 0, lastOut: null })]);
    expect(c.numbers.hours).toMatchObject({ part: 540, whole: 540, percent: 100 });
    expect(c.openDays).toBe(1);
  });
  it('flexible hours: only tasks and checklist are measured', () => {
    const c = run([day(1), absent(2)], { flexible: true, tasks: { onTime: 1, late: 0, overdue: 0 } });
    expect(c.absentDates).toEqual([]);
    expect(c.numbers.attendance.percent).toBeNull();
    expect(c.colour).toBe('green');
  });
  it('nothing to measure yet is neither good nor bad', () => expect(run([], {}).colour).toBe('none'));
});

describe('scorecardMeaning', () => {
  const L = DEFAULT_SCORECARD_LEVELS;
  it('says what the number counts and what good looks like', () => {
    expect(scorecardMeaning('attendance', { part: 24, whole: 26, percent: 92 }, L)).toBe('Came in on 24 of 26 working days. Good is 95% or more.');
    expect(scorecardMeaning('onTime', { part: 1, whole: 1, percent: 100 }, L)).toBe('On time on 1 of the 1 day they came in. Good is 90% or more.');
    expect(scorecardMeaning('hours', { part: 172 * 60, whole: 207 * 60, percent: 83 }, L)).toBe('Worked 172 of the 207 hours in their shifts. Good is at most 5% short.');
  });
  it('says why there is no number', () => {
    const none = { part: 0, whole: 0, percent: null };
    expect(scorecardMeaning('hours', none, L, true)).toBe('No fixed hours, so this is not measured.');
    expect(scorecardMeaning('tasks', none, L)).toBe('No task has been finished or passed its deadline yet.');
  });
});
