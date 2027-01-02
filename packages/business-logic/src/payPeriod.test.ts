import { describe, expect, it } from 'vitest';
import { payPeriod, payPeriodDates, payPeriodOf, recentPayPeriods } from './payPeriod';

describe('pay periods', () => {
  it('calendar months', () => {
    expect(payPeriod('2026-12', 1)).toEqual({ key: '2026-12', from: '2026-12-01', to: '2026-12-31', name: 'December 2026', shortName: 'Dec 2026' });
    expect(payPeriodOf('2026-02-28', 1).to).toBe('2026-02-28');
  });
  it('the 15th to the 14th drops in, across a year end and a short month', () => {
    expect(payPeriod('2026-12', 15)).toEqual({ key: '2026-12', from: '2026-12-15', to: '2027-01-14', name: '15 Dec 2026 to 14 Jan 2027', shortName: '15 Dec to 14 Jan' });
    expect(payPeriodOf('2027-01-14', 15).key).toBe('2026-12');
    expect(payPeriodOf('2027-01-15', 15).key).toBe('2027-01');
    expect(payPeriodDates(payPeriod('2027-02', 15))).toHaveLength(28);
  });
  it('lists the running one first', () => {
    expect(recentPayPeriods('2027-01-02', 3, 15).map((p) => p.shortName)).toEqual(['15 Dec to 14 Jan', '15 Nov to 14 Dec', '15 Oct to 14 Nov']);
    expect(recentPayPeriods('2027-01-02', 2, 1).map((p) => p.name)).toEqual(['January 2027', 'December 2026']);
  });
});
