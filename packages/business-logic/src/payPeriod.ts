import { addDays } from './schedule';

/**
 * Pay periods with their own dates (0085). Mirrors pay_period_at() and pay_period_label().
 *  - A period starts on a chosen day of the month (1 to 31) and ends the day before the next one starts. In a month without
 *    that day it starts on the month's last day.
 *  - A change of that day starts now or after the running period ends. Where the old and new dates do not meet there is one
 *    short period, paid for its share of a full one.
 */
export interface PayCycle { effectiveFrom: string; startDay: number }
export interface PayPeriodDates {
  start: string;
  end: string;
  /** The days of a whole period of this cycle: the same as the period's own, except in the short one after a change. */
  fullDays: number;
}

const iso = (y: number, m: number, d: number): string => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
/** The chosen day in a month (0 = January; may run past the year), or the month's last day when it has no such day. */
const dayIn = (y: number, m: number, day: number): string => iso(y, m, Math.min(day, new Date(Date.UTC(y, m + 1, 0)).getUTCDate()));
const between = (a: string, b: string): number => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export function payPeriodAt(cycles: readonly PayCycle[], date: string): PayPeriodDates {
  const sorted = [...cycles].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const at = sorted.filter((c) => c.effectiveFrom <= date).length - 1;
  const cycle = sorted[at];
  if (!cycle) throw new RangeError('No pay period covers this date');
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7)) - 1;
  const back = dayIn(y, m, cycle.startDay) <= date ? 0 : 1;
  const fullStart = dayIn(y, m - back, cycle.startDay);
  const nextStart = dayIn(y, m - back + 1, cycle.startDay);
  const nextCycle = sorted[at + 1]?.effectiveFrom;
  return {
    start: fullStart < cycle.effectiveFrom ? cycle.effectiveFrom : fullStart,
    end: addDays(nextCycle !== undefined && nextCycle < nextStart ? nextCycle : nextStart, -1),
    fullDays: between(fullStart, nextStart),
  };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayTitle = (d: string, year = true): string => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]!.slice(0, 3)}${year ? ` ${d.slice(0, 4)}` : ''}`;

/** "December 2026" for a calendar month, otherwise "15 Dec 2026 to 14 Jan 2027". */
export function payPeriodTitle(start: string, end: string): string {
  const wholeMonth = start.endsWith('-01') && addDays(end, 1) === iso(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 1);
  return wholeMonth ? `${MONTHS[Number(start.slice(5, 7)) - 1]!} ${start.slice(0, 4)}` : `${dayTitle(start)} to ${dayTitle(end)}`;
}

/** What a new start day would do, before anyone saves it: the first period on the new dates, and the one after when that one is short. */
export function payPeriodsAfterChange(startDay: number, runningEnd: string): PayPeriodDates[] {
  const from = addDays(runningEnd, 1);
  const cycles = [{ effectiveFrom: from, startDay }];
  const first = payPeriodAt(cycles, from);
  const short = between(first.start, first.end) + 1 < first.fullDays;
  return short ? [first, payPeriodAt(cycles, addDays(first.end, 1))] : [first];
}

/** The period today is in when a new start day applies at once. */
export const payPeriodFromNow = (startDay: number, today: string): PayPeriodDates => payPeriodAt([{ effectiveFrom: '2000-01-01', startDay }], today);

/** "15th to 14th", "1st to the last day of the month". */
export function payCycleText(startDay: number): string {
  const nth = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
  if (startDay === 1) return '1st to the last day of the month';
  return `${nth(startDay)} to ${nth(startDay - 1)}${startDay > 28 ? ' (in a shorter month, from its last day)' : ''}`;
}
