import type { DayHours, LeaveKind } from './hours';
import { STATEMENT_RULES } from './statement';

/**
 * Salary for one person and one month, day by day (0082). Mirrors salary_day_rows() and salary_month_paise(), so the total
 * is always the sum of lines a person can check.
 *  - Monthly salary: a day is worth salary / divisor (30, 26 or the days in that month). Absent days, unpaid leave and days
 *    before the person started each take one day off, a half day takes half. Paid leave and days off take nothing.
 *  - By the hour: each day adds its hours x that day's rate.
 *  - A raise inside the month pays each part of the month at its own salary.
 */
export const SALARY_DAY_KINDS = [
  'before_start', 'worked', 'half_day', 'worked_off', 'paid_leave', 'unpaid_leave', 'day_off', 'absent', 'not_tracked', 'today', 'upcoming',
] as const;
export type SalaryDayKind = (typeof SALARY_DAY_KINDS)[number];

export interface SalaryDay {
  date: string;
  kind: SalaryDayKind;
  leaveType: LeaveKind | null;
  /** The kind of pay in force that day; null when none is set. */
  basis: 'monthly' | 'hourly' | null;
  ratePaise: number | null;
  /** What one day is worth. */
  dayPaise: number | null;
  /** What this day adds to the pay (by the hour) or takes from it (monthly, so 0 or negative). */
  changePaise: number;
  workedMinutes: number;
  overtimeMinutes: number;
  firstIn: string | null;
  lastOut: string | null;
  lateIn: boolean;
  openSession: boolean;
  /** Checked out by the system, not by the person. */
  autoOut: boolean;
}
export interface SalaryRate { basis: 'monthly' | 'hourly'; amountPaise: number; effectiveFrom: string }
export interface SalaryMonthInput {
  /** Every date of the pay period, in order. */
  dates: readonly string[];
  /** The person's days up to today. */
  hours: readonly DayHours[];
  today: string;
  /** Date of joining, or the day the account was made. */
  started: string;
  /** The day the account was made: a day before it is never held against the person. */
  created: string;
  rates: readonly SalaryRate[];
  /** 30, 26, or 0 for the days in the pay period. */
  dayBasis: number;
  /** The days of a whole pay period, when these dates are only part of one (0085). */
  fullDays?: number;
}

export function salaryMonthDays(input: SalaryMonthInput): { days: SalaryDay[]; monthPaise: number; basis: 'monthly' | 'hourly' | null; amountPaise: number | null } {
  const { dates, today, started } = input;
  const m1 = dates.at(-1)!;
  const upto = m1 < today ? m1 : today;
  const tracked = started > input.created ? started : input.created;
  const fullDays = input.fullDays ?? dates.length;
  const divisor = input.dayBasis === 0 ? fullDays : input.dayBasis;
  const rates = input.rates.filter((r) => r.effectiveFrom <= upto).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const line = rates.at(-1) ?? null;
  const own = (d: string) => rates.filter((r) => r.effectiveFrom <= d).at(-1) ?? null;
  const monthRate = (d: string): number => {
    const r = own(d);
    if (r?.basis === 'monthly') return r.amountPaise;
    // a monthly salary set after the month began also covers the days before it
    return rates.find((x) => x.basis === 'monthly' && x.effectiveFrom > d)?.amountPaise ?? line!.amountPaise;
  };
  const monthly = line?.basis === 'monthly';
  const monthPaise = monthly ? Math.round(dates.reduce((t, d) => t + monthRate(d), 0) / fullDays) : 0;
  const byDate = new Map(input.hours.map((h) => [h.date, h]));

  let running = 0; // counted in halves and divided once, so paise are shared out exactly
  let given = 0;
  const days = dates.map((date): SalaryDay => {
    const h = date <= upto ? byDate.get(date) : undefined;
    const kind = ((): SalaryDayKind => {
      if (date < started) return 'before_start';
      if (date > upto) return 'upcoming';
      if (h?.kind === 'leave') return h.leavePaid === false ? 'unpaid_leave' : 'paid_leave';
      if (h?.firstIn) {
        if (h.kind !== 'working') return 'worked_off';
        // the same rule as HD on the monthly sheet; not today (still running), nor the day the account was made
        const half = date < today && date > input.created && !h.openSession && h.paidMinutes > 0
          && h.workedMinutes <= h.paidMinutes * STATEMENT_RULES.halfDayUpToShare;
        return half ? 'half_day' : 'worked';
      }
      if (h?.kind !== 'working') return 'day_off';
      if (date < tracked) return 'not_tracked';
      return date >= today ? 'today' : 'absent';
    })();
    const rate = own(date);
    let changePaise = 0;
    let ratePaise = rate?.amountPaise ?? null;
    let dayPaise: number;
    if (monthly) {
      ratePaise = monthRate(date);
      dayPaise = Math.round(ratePaise / divisor);
      if (date <= upto && (kind === 'before_start' || kind === 'absent' || kind === 'unpaid_leave' || kind === 'half_day')) {
        running += ratePaise * (kind === 'half_day' ? 1 : 2);
        const total = Math.min(monthPaise, Math.round(running / (2 * divisor)));
        changePaise = given - total;
        given = total;
      }
    } else {
      if (rate?.basis === 'hourly') {
        running += (h?.workedMinutes ?? 0) * rate.amountPaise;
        const total = Math.round(running / 60);
        changePaise = total - given;
        given = total;
      }
      dayPaise = changePaise;
    }
    return {
      date, kind, leaveType: h?.leaveType ?? null, basis: rate?.basis ?? null, ratePaise, dayPaise, changePaise: changePaise || 0,
      workedMinutes: h?.workedMinutes ?? 0, overtimeMinutes: h?.overtimeMinutes ?? 0, firstIn: h?.firstIn ?? null, lastOut: h?.lastOut ?? null,
      lateIn: h?.lateIn ?? false, openSession: h?.openSession ?? false, autoOut: h?.autoOut ?? false,
    };
  });
  return { days, monthPaise, basis: line?.basis ?? null, amountPaise: line?.amountPaise ?? null };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** The exact words a person signs for a penalty. penalty_statement() in the database writes the same ones and keeps them. */
export function penaltyStatement(p: { amountPaise: number; workDate: string; reason: string }): string {
  const month = MONTHS[Number(p.workDate.slice(5, 7)) - 1]!;
  const year = p.workDate.slice(0, 4);
  return `I agree to this penalty of ₹${(p.amountPaise / 100).toFixed(2)} for ${Number(p.workDate.slice(8, 10))} ${month.slice(0, 3)} ${year}: "${p.reason}". `
    + `It will be taken from my ${month} ${year} salary.`;
}

/** What a day was, in plain words. Leave names its kind separately. */
export const SALARY_DAY_LABEL: Record<SalaryDayKind, string> = {
  before_start: 'Before joining', worked: 'Worked', half_day: 'Half day', worked_off: 'Worked on a day off', paid_leave: 'Paid leave', unpaid_leave: 'Unpaid leave',
  day_off: 'Day off', absent: 'Absent', not_tracked: 'Before they were in the app', today: 'Not in yet', upcoming: 'Still to come',
};
export function salaryDayLabel(d: Pick<SalaryDay, 'kind' | 'leaveType'>): string {
  if (d.leaveType === null || (d.kind !== 'paid_leave' && d.kind !== 'unpaid_leave')) return SALARY_DAY_LABEL[d.kind];
  const type = d.leaveType === 'sick' ? 'Sick' : 'Casual';
  return `${type} leave, ${d.kind === 'paid_leave' ? 'paid' : 'unpaid'}`;
}

/** "2 unpaid days, 1 half day": the days that take something off a monthly salary. Null when there are none. */
export function unpaidDaysText(l: { unpaidDays: number; halfDays: number }): string | null {
  const parts = [l.unpaidDays > 0 ? `${l.unpaidDays} unpaid ${l.unpaidDays === 1 ? 'day' : 'days'}` : null,
    l.halfDays > 0 ? `${l.halfDays} half ${l.halfDays === 1 ? 'day' : 'days'}` : null].filter((x) => x !== null);
  return parts.length > 0 ? parts.join(', ') : null;
}

/** Minutes worked so far: the closed sessions, plus the open one up to now when the day is today. */
export function minutesSoFar(d: Pick<DayHours, 'date' | 'workedMinutes' | 'openSince'>, today: string, now: number): number {
  return d.openSince !== null && d.date === today ? d.workedMinutes + Math.max(0, Math.floor((now - Date.parse(d.openSince)) / 60_000)) : d.workedMinutes;
}
