import type { EmployeeScheduleRow, Holiday, ScheduleOverride } from '@arna/validation';

export type ResolvedDay =
  | { kind: 'working'; shiftId: string; source: 'override' | 'weekly' }
  | { kind: 'off'; reason: 'override' | 'holiday' | 'weekly_off' };

export interface ScheduleInputs {
  employeeId: string;
  weekly: readonly EmployeeScheduleRow[];
  holidays: readonly Holiday[];
  overrides: readonly ScheduleOverride[];
}

/** Weekday (0 = Sunday) of a YYYY-MM-DD calendar date. Timezone-independent. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/**
 * What is the employee's day? Order: employee override, then holiday, then weekly pattern.
 * No weekly row for the weekday means a weekly off. Overrides win even over holidays
 * (management can schedule someone to work on a holiday).
 */
export function resolveDay(date: string, input: ScheduleInputs): ResolvedDay {
  const override = input.overrides.find((o) => o.employeeId === input.employeeId && o.date === date);
  if (override) {
    return override.isOff
      ? { kind: 'off', reason: 'override' }
      : { kind: 'working', shiftId: override.shiftId as string, source: 'override' };
  }
  if (input.holidays.some((h) => h.date === date)) return { kind: 'off', reason: 'holiday' };

  const weekday = weekdayOf(date);
  const row = input.weekly
    .filter(
      (r) =>
        r.employeeId === input.employeeId &&
        r.weekday === weekday &&
        r.validFrom <= date &&
        (r.validTo === null || date <= r.validTo),
    )
    .sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0]; // latest validFrom wins
  return row
    ? { kind: 'working', shiftId: row.shiftId, source: 'weekly' }
    : { kind: 'off', reason: 'weekly_off' };
}

/** Adds `days` (may be negative) to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
/** Display order for weekly grids: Monday first. */
export const WEEKDAY_DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

/** The rule shapes of SOW 4.1. Kept structural so this package does not depend on the validation package's types. */
export type RecurrenceRule =
  | { kind: 'daily' }
  | { kind: 'weekdays'; days: readonly number[] }
  | { kind: 'weekly'; day: number }
  | { kind: 'monthly'; day: number }
  | { kind: 'as_required' };

/**
 * Is a recurring item due on an IST calendar date? Mirrors checklist_due() in migration 0011.
 * A monthly item on day 29-31 falls on the last day of shorter months, and only then.
 */
export function isChecklistDue(rule: RecurrenceRule, date: string): boolean {
  const weekday = weekdayOf(date);
  switch (rule.kind) {
    case 'daily':
      return true;
    case 'as_required':
      return false;
    case 'weekdays':
      return rule.days.includes(weekday);
    case 'weekly':
      return rule.day === weekday;
    case 'monthly': {
      const dom = Number(date.slice(8, 10));
      const lastDom = lastDayOfMonth(date);
      return rule.day === dom || (rule.day > lastDom && dom === lastDom);
    }
  }
}

/** Last day-of-month number of the month containing a YYYY-MM-DD date. */
export function lastDayOfMonth(date: string): number {
  const [y, m] = [Number(date.slice(0, 4)), Number(date.slice(5, 7))];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** The month's due date on or after `date` for a monthly duty on `day` (29-31 = last day of shorter months).
 *  Mirrors monthly_nominal_on_or_after() in migration 0041. */
export function monthlyNominalOnOrAfter(day: number, date: string): string {
  const inMonth = (m0: string) => `${m0.slice(0, 8)}${String(Math.min(day, lastDayOfMonth(m0))).padStart(2, '0')}`;
  const thisMonth = inMonth(`${date.slice(0, 8)}01`);
  if (thisMonth >= date) return thisMonth;
  const [y, m] = [Number(date.slice(0, 4)), Number(date.slice(5, 7))];
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  return inMonth(next);
}

/** When the person really does a monthly duty: the due date if they work that day, otherwise their last working day
 *  before it, up to 7 days back. Null when none of those 8 days is a working day. Mirrors monthly_effective_due(). */
export function monthlyEffectiveDue(nominal: string, isWorking: (date: string) => boolean): string | null {
  for (let i = 0; i <= 7; i++) {
    const d = addDays(nominal, -i);
    if (isWorking(d)) return d;
  }
  return null;
}
