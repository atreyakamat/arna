import { describe, expect, it } from 'vitest';
import { formatHours, formatRupees } from './pay';
import { isChecklistDue, monthlyEffectiveDue, monthlyNominalOnOrAfter } from './schedule';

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
