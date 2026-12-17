import type { AttendanceEvent } from '@arna/validation';
import { loadFlagged, type FlaggedItem } from './flagged';
import { loadReviewQueue, type ReviewQueue } from './reviewQueue';
import { loadTeamToday, type TeamToday, type TeamTodayRow } from './teamToday';
import type { Services } from './types';

export interface DepartmentGroup {
  /** "No department" is the empty string. */
  department: string;
  rows: TeamTodayRow[];
  counts: { total: number; in: number; notIn: number; late: number };
}

export interface FeedItem { event: AttendanceEvent; name: string; department: string }

export interface Dashboard {
  team: TeamToday;
  queue: ReviewQueue;
  flagged: FlaggedItem[];
  groups: DepartmentGroup[];
  /** Newest first. */
  feed: FeedItem[];
}

/** Everything the management "Today" board needs, in one call, identical on web and phone. */
export async function loadDashboard(services: Services, nowMs: number = Date.now()): Promise<Dashboard> {
  const [team, queue, details] = await Promise.all([loadTeamToday(services, nowMs), loadReviewQueue(services), services.employees.listDetails()]);
  const flagged = await loadFlagged(services, { from: team.date, to: team.date });
  const dept = (id: string) => details[id]?.department ?? '';

  const byDept = new Map<string, TeamTodayRow[]>();
  for (const r of team.rows) byDept.set(dept(r.employee.id), [...(byDept.get(dept(r.employee.id)) ?? []), r]);
  const groups: DepartmentGroup[] = [...byDept]
    .map(([department, rows]) => ({
      department, rows,
      counts: {
        total: rows.filter((r) => r.status !== 'off').length,
        in: rows.filter((r) => r.status === 'working' || r.status === 'done').length,
        notIn: rows.filter((r) => r.status === 'not_in').length,
        late: rows.filter((r) => r.summary.late).length,
      },
    }))
    // named departments A to Z, "No department" last
    .sort((a, b) => (a.department === '' ? 1 : b.department === '' ? -1 : a.department.localeCompare(b.department)));

  const names = new Map(team.rows.map((r) => [r.employee.id, r.employee.fullName]));
  const events = await services.attendance.list({ from: team.date, to: team.date });
  const feed = [...events]
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    .slice(0, 15)
    .map((event) => ({ event, name: names.get(event.employeeId) ?? 'Someone', department: dept(event.employeeId) }));

  return { team, queue, flagged, groups, feed };
}
