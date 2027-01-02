import { describe, expect, it } from 'vitest';
import { addDays } from './schedule';
import { payCycleText, payPeriodAt, payPeriodFromNow, payPeriodsAfterChange, payPeriodTitle } from './payPeriod';

const from = (startDay: number) => [{ effectiveFrom: '2000-01-01', startDay }];

describe('pay periods', () => {
  it('from the 15th: 15 Dec to 14 Jan; the 15th starts the next one', () => {
    const p = { start: '2026-12-15', end: '2027-01-14', fullDays: 31 };
    expect(payPeriodAt(from(15), '2026-12-15')).toEqual(p);
    expect(payPeriodAt(from(15), '2027-01-02')).toEqual(p);
    expect(payPeriodAt(from(15), '2027-01-14')).toEqual(p);
    expect(payPeriodAt(from(15), '2027-01-15')).toEqual({ start: '2027-01-15', end: '2027-02-14', fullDays: 31 });
    expect(payPeriodAt(from(15), '2028-03-01').fullDays).toBe(29);
  });
  it('from the 1st: calendar months', () => expect(payPeriodAt(from(1), '2027-02-10')).toEqual({ start: '2027-02-01', end: '2027-02-28', fullDays: 28 }));
  it('a change leaves the running period alone and bridges the gap with one short period', () => {
    const cycles = [...from(15), { effectiveFrom: '2027-01-15', startDay: 1 }];
    expect(payPeriodAt(cycles, '2027-01-14').end).toBe('2027-01-14');
    expect(payPeriodAt(cycles, '2027-01-20')).toEqual({ start: '2027-01-15', end: '2027-01-31', fullDays: 31 });
    expect(payPeriodsAfterChange(1, '2027-01-14').map((p) => payPeriodTitle(p.start, p.end))).toEqual(['15 Jan 2027 to 31 Jan 2027', 'February 2027']);
    expect(payPeriodsAfterChange(15, '2027-01-14')).toHaveLength(1);
  });
  it('any day from 1 to 31: every day of three years is in exactly one period of its own start day', () => {
    for (let day = 1; day <= 31; day++) {
      let p = payPeriodAt(from(day), '2026-01-31');
      while (p.end < '2029-01-31') {
        const next = payPeriodAt(from(day), addDays(p.end, 1));
        const lastOfMonth = addDays(next.start, 1).endsWith('-01');
        expect(next.start).toBe(addDays(p.end, 1));
        expect(Number(next.start.slice(8)) === day || (lastOfMonth && Number(next.start.slice(8)) < day)).toBe(true);
        expect(payPeriodAt(from(day), next.end)).toEqual(next);
        expect(next.fullDays).toBeLessThanOrEqual(31);
        p = next;
      }
    }
  });
  it('a start day that applies at once: the latest such day up to today', () => {
    expect(payPeriodFromNow(15, '2027-01-02')).toMatchObject({ start: '2026-12-15', end: '2027-01-14' });
    expect(payPeriodFromNow(14, '2027-01-02')).toMatchObject({ start: '2026-12-14', end: '2027-01-13' });
    expect(payPeriodFromNow(10, '2027-01-12')).toMatchObject({ start: '2027-01-10', end: '2027-02-09' });
    expect(payPeriodFromNow(31, '2027-03-02')).toMatchObject({ start: '2027-02-28', end: '2027-03-30' });
  });
  it('the names people read are the same as the database writes (supabase/tests/pay_period.sql, A7)', () => {
    expect(payPeriodTitle('2026-12-15', '2027-01-14')).toBe('15 Dec 2026 to 14 Jan 2027');
    expect(payPeriodTitle('2026-12-01', '2026-12-31')).toBe('December 2026');
    expect(payPeriodTitle('2026-12-01', '2026-12-14')).toBe('1 Dec 2026 to 14 Dec 2026');
    expect([1, 2, 3, 4, 12, 15, 22, 24].map(payCycleText)).toEqual(['1st to the last day of the month', '2nd to 1st', '3rd to 2nd', '4th to 3rd', '12th to 11th', '15th to 14th', '22nd to 21st', '24th to 23rd']);
  });
});
