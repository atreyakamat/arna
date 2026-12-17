import { describe, expect, it } from 'vitest';
import { isChecklistDue, lastDayOfMonth } from './schedule';

// These cases are the same ones asserted against checklist_due() in supabase/tests/rls.sql (parity with the database).
describe('isChecklistDue (parity with checklist_due in SQL)', () => {
  it('daily, weekdays, weekly, monthly', () => {
    expect(isChecklistDue({ kind: 'daily' }, '2026-12-16')).toBe(true);
    expect(isChecklistDue({ kind: 'weekdays', days: [1, 3] }, '2026-12-16')).toBe(true); // Wednesday
    expect(isChecklistDue({ kind: 'weekdays', days: [1, 2] }, '2026-12-16')).toBe(false);
    expect(isChecklistDue({ kind: 'weekly', day: 3 }, '2026-12-16')).toBe(true);
    expect(isChecklistDue({ kind: 'weekly', day: 4 }, '2026-12-16')).toBe(false);
    expect(isChecklistDue({ kind: 'monthly', day: 16 }, '2026-12-16')).toBe(true);
    expect(isChecklistDue({ kind: 'monthly', day: 17 }, '2026-12-16')).toBe(false);
  });
  it('monthly 29-31 falls on the last day of shorter months, and only then', () => {
    const m = (day: number, date: string) => isChecklistDue({ kind: 'monthly', day }, date);
    expect(m(31, '2026-02-28')).toBe(true);
    expect(m(31, '2026-02-27')).toBe(false);
    expect(m(31, '2026-04-30')).toBe(true);
    expect(m(31, '2026-12-31')).toBe(true);
    expect(m(30, '2026-02-28')).toBe(true);
    expect(m(29, '2028-02-29')).toBe(true);
    expect(m(29, '2028-02-28')).toBe(false);
    expect(m(29, '2026-02-28')).toBe(true);
    expect(m(31, '2026-01-30')).toBe(false); // January has 31 days
  });
  it('a monthly item is due exactly once in every month of a year', () => {
    for (const day of [1, 15, 28, 29, 30, 31]) {
      for (let month = 1; month <= 12; month++) {
        const mm = String(month).padStart(2, '0');
        let due = 0;
        for (let d = 1; d <= lastDayOfMonth(`2026-${mm}-01`); d++) {
          if (isChecklistDue({ kind: 'monthly', day }, `2026-${mm}-${String(d).padStart(2, '0')}`)) due++;
        }
        expect(due, `day ${day} month ${month}`).toBe(1);
      }
    }
  });
  it('lastDayOfMonth handles leap years and century rules', () => {
    expect(lastDayOfMonth('2028-02-10')).toBe(29);
    expect(lastDayOfMonth('2026-02-10')).toBe(28);
    expect(lastDayOfMonth('2100-02-10')).toBe(28);
    expect(lastDayOfMonth('2000-02-10')).toBe(29);
    expect(lastDayOfMonth('2026-12-31')).toBe(31);
  });
  it('weekdays covering all seven days is due every day', () => {
    for (let d = 14; d <= 20; d++) expect(isChecklistDue({ kind: 'weekdays', days: [0, 1, 2, 3, 4, 5, 6] }, `2026-12-${d}`)).toBe(true);
  });
});
