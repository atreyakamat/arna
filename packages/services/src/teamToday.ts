import { istDate, summarizeDay, type DaySummary } from '@arna/business-logic';
import type { Profile } from '@arna/validation';
import type { Services } from './types';

export type TeamStatus = 'working' | 'done' | 'not_in' | 'off';

export interface TeamTodayRow {
  employee: Profile;
  status: TeamStatus;
  summary: DaySummary;
}

export interface TeamToday {
  date: string;
  rows: TeamTodayRow[];
  counts: { working: number; done: number; notIn: number; off: number; late: number; review: number };
}

/**
 * Management overview of today for every active employee. "not_in" means scheduled to work and no punch yet;
 * someone who punches on a day off is shown by what they did. Pure assembly over the Services interface,
 * so it behaves identically on the in-memory and Supabase adapters.
 */
export async function loadTeamToday(services: Services, nowMs: number = Date.now()): Promise<TeamToday> {
  const date = istDate(new Date(nowMs));
  const [people, events] = await Promise.all([services.employees.list(), services.attendance.list({ from: date, to: date })]);
  const staff = people.filter((p) => p.role === 'employee' && p.isActive);
  const days = await Promise.all(staff.map((p) => services.schedules.resolve(p.id, date)));
  const rows = staff
    .map<TeamTodayRow>((employee, i) => {
      const summary = summarizeDay(events.filter((e) => e.employeeId === employee.id), nowMs);
      const status: TeamStatus = summary.status === 'not_in' ? (days[i]!.kind === 'working' ? 'not_in' : 'off') : summary.status;
      return { employee, status, summary };
    })
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.employee.fullName.localeCompare(b.employee.fullName));
  const n = (s: TeamStatus) => rows.filter((r) => r.status === s).length;
  return {
    date,
    rows,
    counts: {
      working: n('working'), done: n('done'), notIn: n('not_in'), off: n('off'),
      late: rows.filter((r) => r.summary.late).length, review: rows.filter((r) => r.summary.needsReview).length,
    },
  };
}
// People who need attention first: not yet in, then working, then finished, then off.
const ORDER: Record<TeamStatus, number> = { not_in: 0, working: 1, done: 2, off: 3 };
