import { addDays, daysInMonthOf, employeeSummary, monthTrend, statementDayCode, type EmployeeSummary, type StatementCode, type TrendPoint } from '@arna/business-logic';
import { loadInsights } from './insights';
import { loadFlagged, type FlaggedItem } from './flagged';
import type { LeaveBalance } from '@arna/validation';
import { ServiceError, type Services, type StatementPerson } from './types';

export interface EmployeeSummaryView {
  person: StatementPerson;
  month: string;
  /** One statement code per day, with its date, for the day strip. */
  strip: { date: string; code: StatementCode }[];
  summary: EmployeeSummary;
  /** The three months before this one (and this one last), oldest first. Months that cannot be read are left out. */
  trend: TrendPoint[];
  /** Leave left this year for this person. */
  leave: LeaveBalance[];
  /** This month's flagged check-ins and check-outs, newest first. */
  flagged: FlaggedItem[];
  /** Past days of this month that were never checked out. */
  openDays: string[];
}

/** The statement codes for one person, one per day of the month. Same rules as the Excel statement. */
export function personCodes(month: string, today: string, p: StatementPerson): { date: string; code: StatementCode }[] {
  const ctx = {
    today,
    started: p.started,
    leftAfter: !p.isActive || p.employmentStatus === 'left' ? p.lastAttended ?? '0000-00-00' : null,
    flexible: p.scheduleMode === 'flexible',
  };
  const byDate = new Map(p.days.map((d) => [d.date, statementDayCode(d, ctx)]));
  return Array.from({ length: daysInMonthOf(month) }, (_, i) => {
    const date = `${month.slice(0, 8)}${String(i + 1).padStart(2, '0')}`;
    return { date, code: (byDate.get(date) ?? '') as StatementCode };
  });
}

const prevMonth = (month: string): string => addDays(month, -1).slice(0, 7) + '-01';

/**
 * One person's month for management: the statement row, the attendance numbers, checklists and tasks, leave left,
 * and the last three months. Built from ordinary Services calls, so who may read it is decided by them (management
 * only) and it behaves the same on both adapters.
 */
export async function loadEmployeeSummary(services: Services, q: { employeeId: string; month: string }): Promise<EmployeeSummaryView> {
  if (!/^\d{4}-\d{2}-01$/.test(q.month)) throw new ServiceError('VALIDATION', 'Choose a valid month');
  const statement = await services.pay.monthlyStatement(q.month.slice(0, 7));
  const person = statement.people.find((p) => p.employeeId === q.employeeId);
  if (!person) throw new ServiceError('NOT_FOUND', 'No one with that id on this month\u2019s statement');
  const today = statement.today;
  const monthEnd = addDays(`${q.month.slice(0, 8)}${String(daysInMonthOf(q.month)).padStart(2, '0')}`, 0);
  const to = monthEnd < today ? monthEnd : today;

  const year = Number(q.month.slice(0, 4));
  const [insights, report, balances, flagged] = await Promise.all([
    q.month <= to ? loadInsights(services, { from: q.month, to, employeeId: q.employeeId }) : Promise.resolve(null),
    q.month <= today ? services.reports.monthly(q.month.slice(0, 7)) : Promise.resolve([]),
    services.leave.balances(year),
    q.month <= to ? loadFlagged(services, { from: q.month, to, employeeId: q.employeeId }) : Promise.resolve([]),
  ]);
  const strip = personCodes(q.month, today, person);
  const mine = report.find((r) => r.employeeId === q.employeeId) ?? null;
  const stats = insights?.perEmployee.find((e) => e.employeeId === q.employeeId) ?? null;
  const myLeave = balances.filter((b) => b.employeeId === q.employeeId);
  const summary = employeeSummary({
    month: q.month,
    today,
    codes: strip.map((s) => s.code),
    flexible: person.scheduleMode === 'flexible',
    days: person.days,
    stats,
    report: mine,
    leave: myLeave,
  });

  // The months before, each read on its own: one that cannot be read (too old, before they joined) is skipped.
  const earlier: string[] = [];
  for (let m = prevMonth(q.month), i = 0; i < 3; i += 1, m = prevMonth(m)) earlier.unshift(m);
  const trend: TrendPoint[] = [];
  for (const m of [...earlier, q.month]) {
    try {
      const st = m === q.month ? statement : await services.pay.monthlyStatement(m.slice(0, 7));
      const p = st.people.find((x) => x.employeeId === q.employeeId);
      if (!p || m < `${p.started.slice(0, 7)}-01`) continue;
      trend.push(...monthTrend([{ month: m, codes: personCodes(m, st.today, p).map((s) => s.code) }]));
    } catch (e) {
      if (!(e instanceof ServiceError) || e.code !== 'VALIDATION') throw e;
    }
  }
  const openDays = person.days.filter((d) => d.openSession && d.date < today).map((d) => d.date);
  return { person, month: q.month, strip, summary, trend, leave: myLeave, flagged, openDays };
}
