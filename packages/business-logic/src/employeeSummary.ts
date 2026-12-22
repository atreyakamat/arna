// One person's month in one place: the same numbers the statement shows, plus what the other pages know
// (lateness, checklists, tasks), worked out here so the web page and the phone screen cannot disagree.
import { daysInMonthOf, statementTotals, type StatementCode, type StatementDay, type StatementTotals } from './statement';

export interface SummaryStats {
  lateDays: number;
  exceptionDays: number;
  workedMinutes: number;
  avgMinutesPerPresentDay: number;
  attendanceRate: number | null;
  punctualityRate: number | null;
}

export interface SummaryReport {
  checklistDue: number;
  checklistDone: number;
  checklistMissed: number;
  checklistOnTime: number;
  tasksGiven: number;
  doneOnTime: number;
  doneLate: number;
  stillOpen: number;
}

export interface SummaryInput {
  /** First day of the month, YYYY-MM-DD. */
  month: string;
  today: string;
  /** Flexible hours: no schedule, so no attendance rate or lateness; the days and hours they worked are what count. */
  flexible?: boolean;
  /** One statement code per day of the month (blank = not employed that day, or the day has not come). */
  codes: readonly StatementCode[];
  days: readonly StatementDay[];
  stats: SummaryStats | null;
  report: SummaryReport | null;
  leave: readonly { leaveType: string; allowance: number; used: number; remaining: number }[];
}

export interface EmployeeSummary {
  flexible: boolean;
  totals: StatementTotals;
  halfDays: number;
  /** Days the person was on the books and the day had come. */
  employedDays: number;
  unpaidLeaveDays: number;
  absentDates: string[];
  checklistShare: number | null;
  stats: SummaryStats | null;
  report: SummaryReport | null;
  flags: string[];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function employeeSummary(input: SummaryInput): EmployeeSummary {
  const days = daysInMonthOf(input.month);
  const codes = Array.from({ length: days }, (_, i) => input.codes[i] ?? '');
  const totals = statementTotals(codes, days);
  const stamp = (i: number) => `${input.month.slice(0, 8)}${String(i + 1).padStart(2, '0')}`;
  const absentDates = codes.flatMap((c, i) => (c === 'A' ? [stamp(i)] : []));
  const report = input.report;
  const checklistShare = report && report.checklistDue > 0 ? report.checklistDone / report.checklistDue : null;
  const open = input.days.filter((d) => d.openSession).length;
  const late = input.stats?.lateDays ?? 0;

  // Only what needs a look; a clean month says nothing.
  const flags: string[] = [];
  // a flexible person is never late or absent: nothing was expected of them
  if (!input.flexible && absentDates.length >= 3) flags.push(`Absent ${absentDates.length} days`);
  if (!input.flexible && late >= 3) flags.push(`Late ${late} times`);
  if (open > 0) flags.push(`Never checked out on ${plural(open, 'day', 'days')}`);
  if (report && report.checklistMissed >= 3) flags.push(`Missed ${report.checklistMissed} checklist items`);

  return {
    flexible: input.flexible === true,
    totals,
    halfDays: codes.filter((c) => c === 'HD').length,
    employedDays: codes.filter((c) => c !== '').length,
    unpaidLeaveDays: codes.filter((c) => c === 'L').length,
    absentDates,
    checklistShare,
    stats: input.stats,
    report,
    flags,
  };
}

export interface TrendPoint { month: string; presentDays: number; absentDays: number; workingDaysConsidered: number }

/** Present, absent and working days for each month given, in the order given. */
export function monthTrend(months: readonly { month: string; codes: readonly StatementCode[] }[]): TrendPoint[] {
  return months.map(({ month, codes }) => {
    const t = statementTotals(codes, daysInMonthOf(month));
    return { month, presentDays: t.presentDays, absentDays: t.absentLeaves, workingDaysConsidered: t.workingDaysConsidered };
  });
}
