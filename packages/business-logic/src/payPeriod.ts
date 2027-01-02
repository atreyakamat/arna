// The days one salary covers. This is the only place that knows where a pay period starts and ends and what it is called:
// the Pay tab, the person page and the Excel file all ask here, so a period from the 15th to the 14th is a change to
// PAY_PERIOD_START_DAY (and to the calculation itself, which lives in the services), not to the screens.
import { addDays } from './schedule';

/** The day of the month a pay period starts on. 1 = calendar months. */
export const PAY_PERIOD_START_DAY: number = 1;

export interface PayPeriod {
  /** The month the period starts in, YYYY-MM. This is what the pay services are asked for. */
  key: string;
  /** First and last day, both included, YYYY-MM-DD. */
  from: string;
  to: string;
  /** "December 2026", or "15 Dec 2026 to 14 Jan 2027". */
  name: string;
  /** For a small button: "Dec 2026", or "15 Dec to 14 Jan". */
  shortName: string;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const shift = (key: string, by: number): string => {
  const d = new Date(`${key}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
};
const dayText = (date: string, year: boolean) => `${Number(date.slice(8))} ${MONTHS[Number(date.slice(5, 7)) - 1]!.slice(0, 3)}${year ? ` ${date.slice(0, 4)}` : ''}`;

export function payPeriod(monthOrDay: string, startDay = PAY_PERIOD_START_DAY): PayPeriod {
  const key = monthOrDay.slice(0, 7);
  const dd = String(startDay).padStart(2, '0');
  const from = `${key}-${dd}`;
  const to = addDays(`${shift(key, 1)}-${dd}`, -1);
  const month = MONTHS[Number(key.slice(5)) - 1]!;
  return startDay === 1
    ? { key, from, to, name: `${month} ${key.slice(0, 4)}`, shortName: `${month.slice(0, 3)} ${key.slice(0, 4)}` }
    : { key, from, to, name: `${dayText(from, true)} to ${dayText(to, true)}`, shortName: `${dayText(from, false)} to ${dayText(to, false)}` };
}

/** The period a day falls in. */
export const payPeriodOf = (date: string, startDay = PAY_PERIOD_START_DAY): PayPeriod =>
  payPeriod(Number(date.slice(8, 10)) >= startDay ? date : shift(date.slice(0, 7), -1), startDay);

/** The period running today and the ones before it, newest first. */
export const recentPayPeriods = (today: string, count: number, startDay = PAY_PERIOD_START_DAY): PayPeriod[] => {
  const now = payPeriodOf(today, startDay).key;
  return Array.from({ length: count }, (_, i) => payPeriod(shift(now, -i), startDay));
};

/** Every day of the period, first to last. */
export function payPeriodDates(p: Pick<PayPeriod, 'from' | 'to'>): string[] {
  const out: string[] = [];
  for (let d = p.from; d <= p.to; d = addDays(d, 1)) out.push(d);
  return out;
}
