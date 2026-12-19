import { describe, expect, it } from 'vitest';
import { basePayPaise, formatHours, formatRupees, paidMinutesByDay, rateOn, type PayEvent } from './pay';
import { isChecklistDue, monthlyEffectiveDue, monthlyNominalOnOrAfter } from './schedule';

const at = (date: string, hhmm: string) => new Date(Date.parse(`${date}T${hhmm}:00+05:30`)).toISOString();
const ev = (date: string, hhmm: string, eventType: PayEvent['eventType'], isCorrection = false): PayEvent => ({ istDate: date, eventType, occurredAt: at(date, hhmm), isCorrection });

describe('paidMinutesByDay (mirrors attendance_day_minutes)', () => {
  it('adds up several sessions in a day', () => {
    expect(paidMinutesByDay([ev('2026-11-05', '09:00', 'check_in'), ev('2026-11-05', '13:00', 'check_out'), ev('2026-11-05', '14:00', 'check_in'), ev('2026-11-05', '18:00', 'check_out')]))
      .toEqual([{ date: '2026-11-05', minutes: 480, openSessions: 0 }]);
  });
  it('a day never checked out counts 0 and is reported', () => {
    expect(paidMinutesByDay([ev('2026-11-06', '09:00', 'check_in')])).toEqual([{ date: '2026-11-06', minutes: 0, openSessions: 1 }]);
  });
  it('a later session left open still pays the closed one before it', () => {
    expect(paidMinutesByDay([ev('2026-11-06', '09:00', 'check_in'), ev('2026-11-06', '12:00', 'check_out'), ev('2026-11-06', '13:00', 'check_in')]))
      .toEqual([{ date: '2026-11-06', minutes: 180, openSessions: 1 }]);
  });
  it('a corrected check-out wins, later or earlier', () => {
    expect(paidMinutesByDay([ev('2026-11-07', '09:00', 'check_in'), ev('2026-11-07', '17:00', 'check_out'), ev('2026-11-07', '18:00', 'check_out', true)])[0]!.minutes).toBe(540);
    expect(paidMinutesByDay([ev('2026-11-07', '09:30', 'check_in'), ev('2026-11-07', '18:00', 'check_out'), ev('2026-11-07', '09:00', 'check_in', true), ev('2026-11-07', '17:00', 'check_out', true)])[0]!.minutes).toBe(480);
  });
  it('keeps days apart, in date order', () => {
    const r = paidMinutesByDay([ev('2026-11-08', '10:00', 'check_in'), ev('2026-11-07', '10:00', 'check_in'), ev('2026-11-07', '11:30', 'check_out'), ev('2026-11-08', '10:45', 'check_out')]);
    expect(r.map((d) => `${d.date}:${d.minutes}`)).toEqual(['2026-11-07:90', '2026-11-08:45']);
  });
  it('a stray check-out with nothing open is ignored', () => {
    expect(paidMinutesByDay([ev('2026-11-09', '08:00', 'check_out')])).toEqual([{ date: '2026-11-09', minutes: 0, openSessions: 0 }]);
  });
});

describe('rates and base pay', () => {
  const rates = [{ effectiveFrom: '2026-11-01', ratePaise: 10_000 }, { effectiveFrom: '2026-11-07', ratePaise: 12_000 }];
  it('picks the latest rate starting on or before the day', () => {
    expect(rateOn(rates, '2026-10-31')).toBeNull();
    expect(rateOn(rates, '2026-11-06')).toBe(10_000);
    expect(rateOn(rates, '2026-11-07')).toBe(12_000);
  });
  it('splits the month at a raise and reports days with no rate', () => {
    const r = basePayPaise([{ date: '2026-10-31', minutes: 60, openSessions: 0 }, { date: '2026-11-05', minutes: 480, openSessions: 0 }, { date: '2026-11-07', minutes: 540, openSessions: 0 }], rates);
    expect(r).toEqual({ basePaise: 80_000 + 108_000, missingRateDays: 1 });
  });
});

describe('formatting', () => {
  it('rupees in Indian grouping', () => {
    expect(formatRupees(20_000)).toBe('₹200');
    expect(formatRupees(12_345_678)).toBe('₹1,23,456.78');
    expect(formatRupees(-20_000)).toBe('−₹200');
  });
  it('hours', () => {
    expect(formatHours(1020)).toBe('17 h');
    expect(formatHours(1050)).toBe('17 h 30 min');
    expect(formatHours(45)).toBe('45 min');
  });
});

describe('monthly due dates (mirror 0041)', () => {
  it('day 31 is the last day of a shorter month; a passed day goes to next month', () => {
    expect(monthlyNominalOnOrAfter(31, '2027-02-10')).toBe('2027-02-28');
    expect(monthlyNominalOnOrAfter(24, '2026-12-25')).toBe('2027-01-24');
    expect(monthlyNominalOnOrAfter(24, '2026-12-24')).toBe('2026-12-24');
    expect(monthlyNominalOnOrAfter(5, '2026-12-31')).toBe('2027-01-05');
  });
  it('a due day off moves to the last working day before it, up to 7 days', () => {
    expect(monthlyEffectiveDue('2026-12-24', () => true)).toBe('2026-12-24');
    expect(monthlyEffectiveDue('2026-12-27', (d) => d !== '2026-12-27')).toBe('2026-12-26');
    expect(monthlyEffectiveDue('2026-12-27', () => false)).toBeNull();
  });
  it('"as required" is never due by itself', () => {
    expect(isChecklistDue({ kind: 'as_required' }, '2026-12-24')).toBe(false);
  });
});
