import { istDate, resolveDay, summarizeDay, type DaySummary } from '@arna/business-logic';
import type { Profile } from '@arna/validation';
import type { Services } from './types';

/** 'flexible': a person with no fixed schedule who has not checked in. Nothing was expected, so they are neither "not in yet" nor "day off". */
export type TeamStatus = 'working' | 'done' | 'not_in' | 'off' | 'on_leave' | 'flexible';

export interface TeamTodayRow {
  employee: Profile;
  status: TeamStatus;
  summary: DaySummary;
}

export interface TeamToday {
  date: string;
  rows: TeamTodayRow[];
  counts: { working: number; done: number; notIn: number; off: number; onLeave: number; flexible: number; late: number; review: number };
}

/**
 * Management overview of today for every active employee. "not_in" means scheduled to work and no punch yet;
 * someone who punches on a day off is shown by what they did. Pure assembly over the Services interface,
 * so it behaves identically on the in-memory and Supabase adapters.
 */
export async function loadTeamToday(services: Services, nowMs: number = Date.now()): Promise<TeamToday> {
  const date = istDate(new Date(nowMs));
  const [people, events, approved, details] = await Promise.all([
    services.employees.list(), services.attendance.list({ from: date, to: date }), services.leave.list({ status: 'approved' }), services.employees.listDetails(),
  ]);
  const onLeave = new Set(approved.filter((l) => l.startDate <= date && date <= l.endDate).map((l) => l.employeeId));
  const staff = people.filter((p) => p.role === 'employee' && p.isActive);
  // one lookup for everyone (not three requests per person); resolveDay is exactly what schedules.resolve runs
  const inputs = await services.schedules.listInputsFor(staff.map((p) => p.id));
  const days = staff.map((p) => resolveDay(date, { employeeId: p.id, ...inputs }));
  const rows = staff
    .map<TeamTodayRow>((employee, i) => {
      const summary = summarizeDay(events.filter((e) => e.employeeId === employee.id && e.reviewOutcome !== 'rejected'), nowMs);
      const flexible = details[employee.id]?.scheduleMode === 'flexible';
      const status: TeamStatus = summary.status === 'not_in'
        ? (flexible && !onLeave.has(employee.id) ? 'flexible' : days[i]!.kind === 'working' ? 'not_in' : isLeaveDay(days[i]!, onLeave.has(employee.id)) ? 'on_leave' : 'off')
        : summary.status;
      return { employee, status, summary };
    })
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.employee.fullName.localeCompare(b.employee.fullName));
  const n = (s: TeamStatus) => rows.filter((r) => r.status === s).length;
  return {
    date,
    rows,
    counts: {
      working: n('working'), done: n('done'), notIn: n('not_in'), off: n('off'), onLeave: n('on_leave'), flexible: n('flexible'),
      late: rows.filter((r) => r.summary.late).length, review: rows.filter((r) => r.summary.needsReview).length,
    },
  };
}
/** A day off that exists because of approved leave (leave turns working days into day-off changes); weekly offs and holidays stay "off". */
const isLeaveDay = (day: { kind: string; reason?: string }, hasApprovedLeave: boolean) => hasApprovedLeave && day.kind === 'off' && day.reason === 'override';

// People who need attention first: not yet in, then working, then finished, then off.
const ORDER: Record<TeamStatus, number> = { not_in: 0, working: 1, done: 2, flexible: 3, on_leave: 4, off: 5 };
