import { formatRupees } from '@arna/business-logic';
import type { PayBasis, SalaryLine } from '@arna/validation';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a manager still has to fix on one person's salary line, in plain words. Empty when it is right. */
export function salaryWarnings(l: SalaryLine): string[] {
  return [
    l.basis === null ? 'No pay set (nothing to pay)' : null,
    l.openSessions > 0 ? `${plural(l.openSessions, 'check-in')} never checked out (counted 0)` : null,
    l.missingRateDays > 0 && l.basis !== null ? `${plural(l.missingRateDays, 'day')} not covered by this pay (no rate, or a different pay type that month; counted 0)` : null,
    l.pendingPenalties > 0 ? `${plural(l.pendingPenalties, 'penalty', 'penalties')} not signed (not counted)` : null,
  ].filter((x): x is string => x !== null);
}

export const payText = (basis: PayBasis | null, paise: number | null): string =>
  basis === null || paise === null ? 'No pay set' : basis === 'monthly' ? `${formatRupees(paise)} a month` : `${formatRupees(paise)} an hour`;

/** Why the unpaid days are unpaid: "2 absent, 1 half day". Empty when there are none. */
export function unpaidWhy(l: SalaryLine): string {
  const before = l.unpaidDays - l.absentDays - l.unpaidLeaveDays;
  return [
    l.absentDays > 0 ? `${l.absentDays} absent` : '', l.unpaidLeaveDays > 0 ? `${l.unpaidLeaveDays} unpaid leave` : '',
    before > 0 ? `${before} before starting` : '', l.halfDays > 0 ? plural(l.halfDays, 'half day') : '',
  ].filter(Boolean).join(', ');
}

export interface SalaryTotals { deductionPaise: number; basePaise: number; incentivePaise: number; penaltyPaise: number; totalPaise: number }
export const salaryTotals = (lines: readonly SalaryLine[]): SalaryTotals => lines.reduce((t, l) => ({
  deductionPaise: t.deductionPaise + l.deductionPaise, basePaise: t.basePaise + l.basePaise, incentivePaise: t.incentivePaise + l.incentivePaise,
  penaltyPaise: t.penaltyPaise + l.penaltyPaise, totalPaise: t.totalPaise + l.totalPaise,
}), { deductionPaise: 0, basePaise: 0, incentivePaise: 0, penaltyPaise: 0, totalPaise: 0 });
