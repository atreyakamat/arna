import { addDays, daysInMonthOf, istDate, scorecard, type Scorecard, type ScorecardLevels } from '@arna/business-logic';
import { isItemActive } from '@arna/validation';
import { ServiceError, type Services } from './types';

export interface ScorecardRow {
  employeeId: string;
  fullName: string;
  jobTitle: string | null;
  card: Scorecard;
}
export interface TeamScorecard {
  /** First day of the month, YYYY-MM-DD. */
  month: string;
  /** The last day counted: the end of the month, or today. */
  upto: string;
  levels: ScorecardLevels;
  /** Who needs a look first, then by name. */
  rows: ScorecardRow[];
}

const ORDER = { red: 0, amber: 1, none: 2, green: 3 } as const;

/**
 * Everyone's month on one screen, or one person's. Built from ordinary Services calls (management only), so the web and the
 * phone show the same numbers, and the same ones as the salary and the work reports.
 */
export async function loadScorecard(services: Services, q: { month: string; employeeId?: string; nowMs?: number }): Promise<TeamScorecard> {
  if (!/^\d{4}-\d{2}/.test(q.month)) throw new ServiceError('VALIDATION', 'Choose a valid month');
  const month = `${q.month.slice(0, 7)}-01`;
  const today = istDate(new Date(q.nowMs ?? Date.now()));
  if (month > today) throw new ServiceError('VALIDATION', 'That month has not started');
  const end = addDays(month, daysInMonthOf(month) - 1);
  const upto = end < today ? end : today;
  const [people, details, hours, report, tasks, levels] = await Promise.all([
    services.employees.list(), services.employees.listDetails(), services.reports.teamHours(month, upto),
    services.reports.monthly(month.slice(0, 7)), services.reports.tasks(month.slice(0, 7)), services.reports.scorecardLevels(),
  ]);
  // Checklist items still to be ticked today are not late yet: take today out.
  const open = upto === today ? await services.reports.daily(today) : [];
  const rows = people
    .filter((p) => p.role === 'employee' && (q.employeeId ? p.id === q.employeeId : p.isActive))
    .map((p): ScorecardRow => {
      const d = details[p.id];
      const created = p.createdAt ? istDate(new Date(p.createdAt)) : '0000-00-00';
      const joined = d?.joinedOn ?? created;
      const r = report.find((x) => x.employeeId === p.id);
      const mine = tasks.filter((t) => t.employeeId === p.id);
      const now = open.find((d) => d.employeeId === p.id);
      const less = (f: 'checklistDue' | 'checklistOnTime') => Math.max(0, (r?.[f] ?? 0) - (now?.[f] ?? 0));
      return {
        employeeId: p.id,
        fullName: p.fullName,
        jobTitle: d?.jobTitle ?? null,
        card: scorecard({
          days: hours.filter((h) => h.employeeId === p.id), today, countsFrom: joined > created ? joined : created, flexible: d?.scheduleMode === 'flexible',
          checklist: { due: less('checklistDue'), onTime: less('checklistOnTime') },
          tasks: {
            onTime: mine.filter((t) => t.onTime === true).length,
            late: mine.filter((t) => t.onTime === false).length,
            // waiting for a manager's approval is not the employee's delay
            overdue: mine.filter((t) => isItemActive(t.status) && t.dueDate !== null && t.dueDate < today).length,
          },
          levels,
        }),
      };
    })
    .sort((a, b) => ORDER[a.card.colour] - ORDER[b.card.colour] || a.fullName.localeCompare(b.fullName));
  return { month, upto, levels, rows };
}
