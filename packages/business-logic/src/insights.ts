import { summarizeDay, type DaySummary, type PunchLike } from './dayview';
import { addDays } from './schedule';

/** One recorded punch plus who and where; the extra fields let the dashboard filter without another query. */
export interface InsightEvent extends PunchLike {
  employeeId: string;
  workplaceId: string | null;
}

export interface InsightInput {
  /** Inclusive IST dates. */
  from: string;
  to: string;
  /** Today in IST. Days after today are ignored; today counts as present or pending, never absent. */
  today: string;
  nowMs: number;
  /** startDate (IST) = first day the person can be expected to work; earlier days are never counted as absent. */
  employees: { id: string; name: string; startDate?: string | null }[];
  events: InsightEvent[];
  /** Is the employee scheduled to work that date (override > holiday > weekly)? */
  isScheduled: (employeeId: string, date: string) => boolean;
}

export type DayOutcome = 'off' | 'pending' | 'absent' | 'present' | 'extra';

export interface EmployeeDay {
  date: string;
  scheduled: boolean;
  outcome: DayOutcome;
  summary: DaySummary;
}

export interface EmployeeStats {
  employeeId: string;
  name: string;
  scheduledDays: number;
  presentDays: number;
  absentDays: number;
  /** Worked on a day they were not scheduled. */
  extraDays: number;
  lateDays: number;
  exceptionDays: number;
  workedMinutes: number;
  avgMinutesPerPresentDay: number;
  /** present / scheduled (past and today with a punch); null when nothing was scheduled. */
  attendanceRate: number | null;
  /** (present - late) / present; null when never present. */
  punctualityRate: number | null;
  days: EmployeeDay[];
}

export interface DayPoint {
  date: string;
  scheduled: number;
  present: number;
  late: number;
  absent: number;
}

export interface Insights {
  from: string;
  to: string;
  perEmployee: EmployeeStats[];
  series: DayPoint[];
  totals: {
    scheduledDays: number; presentDays: number; absentDays: number; lateDays: number; exceptionDays: number;
    workedMinutes: number; attendanceRate: number | null; punctualityRate: number | null;
  };
}

/** Longest range the dashboard will analyse; keeps the page fast and the queries bounded. */
export const MAX_INSIGHT_DAYS = 92;

export function datesBetween(from: string, to: string): string[] {
  if (from > to) return [];
  const out: string[] = [];
  for (let d = from; d <= to && out.length <= MAX_INSIGHT_DAYS; d = addDays(d, 1)) out.push(d);
  return out;
}

const ratio = (a: number, b: number): number | null => (b === 0 ? null : a / b);

/**
 * Turn raw punches and schedules into attendance statistics. Pure and deterministic.
 * Rules: absent = scheduled, day already over, no check-in. Today with no punch yet is "pending", not absent.
 * Someone who punches on an unscheduled day is "extra" (counted as worked time, not as attendance rate).
 */
export function computeInsights(input: InsightInput): Insights {
  const dates = datesBetween(input.from, input.to).filter((d) => d <= input.today);
  const byEmpDate = new Map<string, InsightEvent[]>();
  for (const e of input.events) {
    const k = `${e.employeeId}|${e.istDate}`;
    const list = byEmpDate.get(k);
    if (list) list.push(e);
    else byEmpDate.set(k, [e]);
  }
  const series: DayPoint[] = dates.map((date) => ({ date, scheduled: 0, present: 0, late: 0, absent: 0 }));
  const perEmployee: EmployeeStats[] = input.employees.map((emp) => {
    const days: EmployeeDay[] = dates.map((date) => {
      const scheduled = (!emp.startDate || date >= emp.startDate) && input.isScheduled(emp.id, date);
      // a past day never checked out counts 0 (as salary does), not the hours from then until now
      const summary = summarizeDay(byEmpDate.get(`${emp.id}|${date}`) ?? [], date < input.today ? 0 : input.nowMs);
      const punched = summary.status !== 'not_in';
      const outcome: DayOutcome = punched
        ? scheduled ? 'present' : 'extra'
        : !scheduled ? 'off' : date < input.today ? 'absent' : 'pending';
      return { date, scheduled, outcome, summary };
    });
    const present = days.filter((d) => d.outcome === 'present');
    const scheduledDays = days.filter((d) => d.scheduled && d.outcome !== 'pending').length;
    const lateDays = days.filter((d) => d.summary.late && d.outcome !== 'off').length;
    const workedMinutes = days.reduce((s, d) => s + d.summary.workedMinutes, 0);
    const workedDays = days.filter((d) => d.outcome === 'present' || d.outcome === 'extra').length;
    days.forEach((d, i) => {
      const p = series[i]!;
      if (d.scheduled && d.outcome !== 'pending') p.scheduled++;
      if (d.outcome === 'present') p.present++;
      if (d.outcome === 'absent') p.absent++;
      if (d.summary.late) p.late++;
    });
    return {
      employeeId: emp.id,
      name: emp.name,
      scheduledDays,
      presentDays: present.length,
      absentDays: days.filter((d) => d.outcome === 'absent').length,
      extraDays: days.filter((d) => d.outcome === 'extra').length,
      lateDays,
      exceptionDays: days.filter((d) => d.summary.needsReview).length,
      workedMinutes,
      avgMinutesPerPresentDay: workedDays === 0 ? 0 : Math.round(workedMinutes / workedDays),
      attendanceRate: ratio(present.length, scheduledDays),
      punctualityRate: ratio(present.length - days.filter((d) => d.outcome === 'present' && d.summary.late).length, present.length),
      days,
    };
  });
  const sum = (f: (s: EmployeeStats) => number) => perEmployee.reduce((a, s) => a + f(s), 0);
  const presentDays = sum((s) => s.presentDays);
  const scheduledDays = sum((s) => s.scheduledDays);
  const latePresent = perEmployee.reduce((a, s) => a + s.days.filter((d) => d.outcome === 'present' && d.summary.late).length, 0);
  return {
    from: input.from,
    to: input.to,
    perEmployee,
    series,
    totals: {
      scheduledDays, presentDays, absentDays: sum((s) => s.absentDays), lateDays: sum((s) => s.lateDays),
      exceptionDays: sum((s) => s.exceptionDays), workedMinutes: sum((s) => s.workedMinutes),
      attendanceRate: ratio(presentDays, scheduledDays), punctualityRate: ratio(presentDays - latePresent, presentDays),
    },
  };
}

/** 0.923 -> "92%"; null -> "–". */
export function formatPercent(r: number | null): string {
  return r === null || !Number.isFinite(r) ? '–' : `${Math.round(r * 100)}%`;
}

/** Spreadsheet-safe CSV: quotes, commas, newlines and formula-trigger characters are neutralised. */
export function toCsv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    let s = v === null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && typeof v === 'string') s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

/** Date-range shortcuts used by the web dashboard and the mobile Reports tab. */
export function insightPresets(today: string): { id: 'today' | '7' | '30' | 'month'; label: string; from: string; to: string }[] {
  return [
    { id: 'today', label: 'Today', from: today, to: today },
    { id: '7', label: 'Last 7 days', from: addDays(today, -6), to: today },
    { id: '30', label: 'Last 30 days', from: addDays(today, -29), to: today },
    { id: 'month', label: 'This month', from: `${today.slice(0, 7)}-01`, to: today },
  ];
}

export interface AttentionItem { employeeId: string; name: string; text: string }

/**
 * Up to `limit` people worth a conversation: any absence, two or more late days, or a location exception.
 * Absences weigh most. `text` is plain language, e.g. "2 absent · 1 late".
 */
export function needsAttention(rows: readonly EmployeeStats[], limit = 5): AttentionItem[] {
  const score = (r: EmployeeStats) => r.absentDays * 3 + r.lateDays + r.exceptionDays;
  return rows
    .filter((r) => r.absentDays > 0 || r.lateDays >= 2 || r.exceptionDays > 0)
    .sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((r) => ({
      employeeId: r.employeeId,
      name: r.name,
      text: [
        r.absentDays > 0 ? `${r.absentDays} absent` : '',
        r.lateDays > 0 ? `${r.lateDays} late` : '',
        r.exceptionDays > 0 ? `${r.exceptionDays} not confirmed by GPS` : '',
      ].filter(Boolean).join(' · '),
    }));
}
