import { addDays, istDate } from '@arna/business-logic';
import type { AttendanceEvent } from '@arna/validation';
import { loadAttention, type AttentionItem } from './attention';
import { loadInsights } from './insights';
import { loadFlagged, type FlaggedItem } from './flagged';
import { readOnce } from './readOnce';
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

/** The last 7 days (including today), for the averages on the board. */
export interface WeekSummary {
  from: string;
  to: string;
  /** Average time worked on the days someone was present. 0 when nobody was. */
  avgMinutesPerPresentDay: number;
  presentDays: number;
  lateDays: number;
  absentDays: number;
  /** present / scheduled, or null when nothing was scheduled. */
  attendanceRate: number | null;
  /** (present - late) / present, or null when nobody was present. */
  punctualityRate: number | null;
  people: { employeeId: string; name: string; presentDays: number; lateDays: number; absentDays: number; avgMinutesPerPresentDay: number }[];
}

export interface Dashboard {
  week: WeekSummary;
  team: TeamToday;
  queue: ReviewQueue;
  flagged: FlaggedItem[];
  groups: DepartmentGroup[];
  /** Newest first. */
  feed: FeedItem[];
  /** What needs a manager's attention now, most urgent first (empty when all is clear). */
  attention: AttentionItem[];
}

/**
 * Everything the management "Today" board needs, in one call, identical on web and phone. All parts are asked for at the
 * same time and share what they have in common (readOnce), so the board waits for two trips to the database, not five.
 */
export async function loadDashboard(all: Services, nowMs: number = Date.now()): Promise<Dashboard> {
  const services = readOnce(all);
  const date = istDate(new Date(nowMs));
  const board = Promise.all([
    loadTeamToday(services, nowMs),
    loadReviewQueue(services),
    services.employees.listDetails(),
    loadFlagged(services, { from: date, to: date }),
    loadInsights(services, { from: addDays(date, -6), to: date, nowMs }),
    services.attendance.list({ from: date, to: date }),
  ]);
  const [[team, queue, details, flagged, insights, events], attention] = await Promise.all([
    board,
    loadAttention(services, board.then(([t, q, , f]) => ({ team: t, queue: q, flaggedCount: f.length }))),
  ]);
  const t = insights.totals;
  const week: WeekSummary = {
    from: insights.from, to: insights.to,
    avgMinutesPerPresentDay: t.presentDays === 0 ? 0 : Math.round(t.workedMinutes / t.presentDays),
    presentDays: t.presentDays, lateDays: t.lateDays, absentDays: t.absentDays,
    attendanceRate: t.attendanceRate, punctualityRate: t.punctualityRate,
    people: insights.perEmployee.map((e) => ({
      employeeId: e.employeeId, name: e.name, presentDays: e.presentDays, lateDays: e.lateDays, absentDays: e.absentDays,
      avgMinutesPerPresentDay: e.avgMinutesPerPresentDay,
    })),
  };
  const dept = (id: string) => details[id]?.department ?? '';

  const byDept = new Map<string, TeamTodayRow[]>();
  for (const r of team.rows) byDept.set(dept(r.employee.id), [...(byDept.get(dept(r.employee.id)) ?? []), r]);
  const groups: DepartmentGroup[] = [...byDept]
    .map(([department, rows]) => ({
      department, rows,
      counts: {
        total: rows.filter((r) => r.status !== 'off' && r.status !== 'on_leave' && r.status !== 'flexible').length,
        in: rows.filter((r) => r.status === 'working' || r.status === 'done').length,
        notIn: rows.filter((r) => r.status === 'not_in').length,
        late: rows.filter((r) => r.summary.late).length,
      },
    }))
    // named departments A to Z, "No department" last
    .sort((a, b) => (a.department === '' ? 1 : b.department === '' ? -1 : a.department.localeCompare(b.department)));

  const names = new Map(team.rows.map((r) => [r.employee.id, r.employee.fullName]));
  const feed = [...events]
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    .slice(0, 15)
    .map((event) => ({ event, name: names.get(event.employeeId) ?? 'Someone', department: dept(event.employeeId) }));

  return { week, team, queue, flagged, groups, feed, attention };
}
