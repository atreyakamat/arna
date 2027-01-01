import { describe, expect, it } from 'vitest';
import { dayHours, daySessions, type DayHours, type HoursEvent } from './hours';
import { minutesSoFar, penaltyStatement, salaryDayLabel, salaryMonthDays, unpaidDaysText, type SalaryMonthInput } from './salary';

const SHIFT = { startTime: '09:00', endTime: '18:00', graceMinutes: 15, breakMinutes: 0 };
const iso = (d: string, t: string) => new Date(`${d}T${t}:00+05:30`).toISOString();
const ev = (d: string, t: string, eventType: HoursEvent['eventType'], more: Partial<HoursEvent> = {}): HoursEvent => ({ eventType, occurredAt: iso(d, t), isCorrection: false, ...more });
const dates = (m: string, n: number) => Array.from({ length: n }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`);
const worked = (d: string): DayHours => dayHours({ date: d, kind: 'working', shift: SHIFT, events: [ev(d, '09:00', 'check_in'), ev(d, '18:00', 'check_out')] });
const idle = (d: string, kind: DayHours['kind'] = 'working', leavePaid: boolean | null = null): DayHours =>
  dayHours({ date: d, kind, shift: kind === 'working' ? SHIFT : null, leaveType: 'sick', leavePaid, events: [] });
const month = (over: Partial<SalaryMonthInput> & { day?: (d: string) => DayHours } = {}) => {
  const ds = over.dates ?? dates('2026-12', 31);
  const { day = worked, ...rest } = over;
  return salaryMonthDays({ dates: ds, hours: ds.filter((d) => d <= (over.today ?? '2027-01-05')).map(day), today: '2027-01-05', started: '2025-01-01', created: '2025-01-01',
    rates: [{ basis: 'monthly', amountPaise: 3_000_000, effectiveFrom: '2026-01-01' }], dayBasis: 30, ...rest });
};
const pay = (m: ReturnType<typeof month>) => m.monthPaise + m.days.reduce((t, d) => t + d.changePaise, 0);

describe('salary day by day', () => {
  it('30,000 / 30 = 1,000 a day; only unpaid days take anything', () => {
    const m = month({ day: (d) => d.endsWith('-02') ? idle(d) : d.endsWith('-03') ? idle(d, 'leave', false) : d.endsWith('-04') ? idle(d, 'leave', true) : d.endsWith('-05') ? idle(d, 'off') : worked(d) });
    expect(m.days.slice(0, 5).map((d) => [d.kind, d.changePaise])).toEqual([['worked', 0], ['absent', -100_000], ['unpaid_leave', -100_000], ['paid_leave', 0], ['day_off', 0]]);
    expect(pay(m)).toBe(2_800_000);
    expect(m.days.slice(1, 4).map(salaryDayLabel)).toEqual(['Absent', 'Sick leave, unpaid', 'Sick leave, paid']);
  });
  it('by the days in the month a full month away is exactly 0; by 30 it never goes below 0', () => {
    expect(pay(month({ dayBasis: 0, day: (d) => idle(d) }))).toBe(0);
    expect(pay(month({ day: (d) => idle(d) }))).toBe(0);
    expect(pay(month({ dates: dates('2026-02', 28), dayBasis: 0, day: (d) => idle(d) }))).toBe(0);
  });
  it('an amount that does not divide evenly still adds up to the paisa', () => {
    const m = month({ dayBasis: 0, rates: [{ basis: 'monthly', amountPaise: 1_000_001, effectiveFrom: '2026-01-01' }], day: (d) => Number(d.slice(8)) <= 7 ? idle(d) : worked(d) });
    expect(pay(m)).toBe(1_000_001 - Math.round((1_000_001 * 7) / 31));
  });
  it('days before joining are unpaid; days before the account was made are not absent', () => {
    expect(month({ started: '2026-12-11' }).days.filter((d) => d.kind === 'before_start')).toHaveLength(10);
    const m = month({ created: '2026-12-28', day: (d) => idle(d) });
    expect(m.days.filter((d) => d.kind === 'not_tracked')).toHaveLength(27);
    expect(m.days.filter((d) => d.kind === 'absent')).toHaveLength(4);
    expect(pay(m)).toBe(3_000_000 - 400_000);
  });
  it('a raise from the 16th pays each part at its own salary; a first salary set mid-month covers the whole month', () => {
    const rates = [{ basis: 'monthly' as const, amountPaise: 3_000_000, effectiveFrom: '2026-01-01' }, { basis: 'monthly' as const, amountPaise: 6_000_000, effectiveFrom: '2026-12-16' }];
    expect(pay(month({ rates }))).toBe(Math.round((3_000_000 * 15 + 6_000_000 * 16) / 31));
    expect(pay(month({ rates: [rates[1]!] }))).toBe(6_000_000);
  });
  it('by the hour each day adds hours x that day\'s rate, thirds of a rupee included', () => {
    const m = month({ rates: [{ basis: 'hourly', amountPaise: 10_001, effectiveFrom: '2026-01-01' }], day: (d) => ({ ...worked(d), workedMinutes: 20 }) });
    expect(pay(m)).toBe(Math.round((10_001 * 20 * 31) / 60));
  });
  it('a half day takes half: half the shift or less, closed, not today, not the day the account was made', () => {
    const until = (d: string, t: string | null) => dayHours({ date: d, kind: 'working', shift: SHIFT, events: [ev(d, '09:00', 'check_in'), ...(t ? [ev(d, t, 'check_out')] : [])] });
    const ends: Record<string, string | null> = { '2026-12-02': '13:30', '2026-12-03': '13:31', '2026-12-04': null, '2026-12-06': '10:00', '2026-12-20': '10:00' };
    const day = (d: string) => d === '2026-12-05' ? idle(d) : d in ends ? until(d, ends[d]!) : worked(d);
    const m = month({ dayBasis: 0, day, created: '2026-12-06' });
    expect(m.days.slice(1, 6).map((d) => d.kind)).toEqual(['worked', 'worked', 'worked', 'not_tracked', 'worked']); // all up to the account's first day
    const old = month({ dayBasis: 0, day });
    expect(old.days.slice(1, 6).map((d) => d.kind)).toEqual(['half_day', 'worked', 'worked', 'absent', 'half_day']);
    expect(pay(old)).toBe(3_000_000 - Math.round((3_000_000 * 2.5) / 31));
    expect(month({ day, today: '2026-12-20' }).days[19]).toMatchObject({ kind: 'worked', changePaise: 0 });
    expect(salaryDayLabel(old.days[1]!)).toBe('Half day');
  });
  it('a whole month of half days pays half', () => {
    const half = (d: string) => dayHours({ date: d, kind: 'working', shift: SHIFT, events: [ev(d, '09:00', 'check_in'), ev(d, '12:00', 'check_out')] });
    expect(pay(month({ dayBasis: 0, day: half }))).toBe(1_500_000);
  });
  it('says the days that take something off', () => {
    expect([[0, 0], [1, 0], [0, 1], [2, 3]].map(([u, h]) => unpaidDaysText({ unpaidDays: u!, halfDays: h! })))
      .toEqual([null, '1 unpaid day', '1 half day', '2 unpaid days, 3 half days']);
  });
  it('no pay set pays nothing, and today and later days take nothing', () => {
    expect(pay(month({ rates: [], day: (d) => idle(d) }))).toBe(0);
    const m = month({ today: '2026-12-10', day: (d) => idle(d) });
    expect(m.days[9]).toMatchObject({ kind: 'today', changePaise: 0 });
    expect(m.days[10]).toMatchObject({ kind: 'upcoming', changePaise: 0 });
    expect(pay(m)).toBe(3_000_000 - 900_000);
  });
});

describe('hours: automatic check-outs and first days', () => {
  const D = '2026-12-10';
  it('marks a day the system closed, until a correction replaces it', () => {
    const auto = [ev(D, '08:00', 'check_in'), ev(D, '18:00', 'check_out', { isAutomatic: true })];
    expect(dayHours({ date: D, kind: 'working', shift: SHIFT, events: auto })).toMatchObject({ workedMinutes: 600, autoOut: true });
    expect(dayHours({ date: D, kind: 'working', shift: SHIFT, events: [...auto, ev(D, '19:00', 'check_out', { isCorrection: true })] })).toMatchObject({ workedMinutes: 660, autoOut: false });
    expect(daySessions([ev(D, '09:00', 'check_in'), ev(D, '12:00', 'check_out')])).toMatchObject({ autoOut: false, openSince: null });
  });
  it('a first check-in ever is not late', () => {
    const events = (first: boolean) => [ev(D, '10:30', 'check_in', { isFirstEver: first })];
    expect(dayHours({ date: D, kind: 'working', shift: SHIFT, events: events(true) }).lateIn).toBe(false);
    expect(dayHours({ date: D, kind: 'working', shift: SHIFT, events: events(false) }).lateIn).toBe(true);
  });
  it('counts the open session up to now, only for today', () => {
    const d = dayHours({ date: D, kind: 'working', shift: SHIFT, events: [ev(D, '09:00', 'check_in'), ev(D, '10:00', 'check_out'), ev(D, '11:00', 'check_in')] });
    expect(d.workedMinutes).toBe(60);
    expect(minutesSoFar(d, D, Date.parse(iso(D, '11:30')))).toBe(90);
    expect(minutesSoFar(d, '2026-12-11', Date.parse(iso('2026-12-11', '11:30')))).toBe(60);
  });
});

it('the words signed for a penalty are the same as the database writes (supabase/tests/salary_days.sql, P27b)', () => {
  expect(penaltyStatement({ amountPaise: 1_234_550, workDate: '2026-12-05', reason: 'Shop "A" opened late' }))
    .toBe('I agree to this penalty of ₹12345.50 for 5 Dec 2026: "Shop "A" opened late". It will be taken from my December 2026 salary.');
});
