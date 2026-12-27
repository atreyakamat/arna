import { istDate } from '@arna/business-logic';
import type { AttendanceEvent } from '@arna/validation';
import type { Services } from './types';

export type FlagKind = 'late' | 'outside' | 'no_location' | 'left_early' | 'check' | 'auto_out' | 'repeat' | 'short';

/** One flagged check-in or check-out. It still counts as attendance; the flag says why it is worth a look. */
export interface FlaggedItem {
  event: AttendanceEvent;
  employeeName: string;
  workplaceName: string | null;
  flags: FlagKind[];
  /** The employee's own words (location reason, or why they left early). */
  reasons: string[];
  /** Required checklist items left undone (left early only). */
  notDone: string[];
  /** A manager chose "Don't count" (0045): left out of hours, pay, lateness and reports. */
  notCounted: boolean;
}

export const FLAG_LABEL: Record<FlagKind, string> = {
  late: 'Late',
  outside: 'Outside work area',
  no_location: 'Location not confirmed',
  left_early: 'Tasks not done',
  check: 'Needs a look',
  auto_out: 'No check-out',
  repeat: 'More than once',
  short: 'Very short',
};

const NEW_HIRE = 'New to the job (automatic)';
const REPEAT = 'More than once today (automatic)';
const SHORT = 'Very short session (automatic)';
/** Notes that have their own badge, or need none. Whatever else the server added is worth a look. */
const EXPLAINED = [NEW_HIRE, REPEAT, SHORT];

/** Flags of one record, in a fixed order so every screen shows them the same way. */
export function flagsOf(e: AttendanceEvent, leftEarly: boolean): FlagKind[] {
  const f: FlagKind[] = [];
  if (e.isLate) f.push('late');
  if (e.verification === 'outside_geofence') f.push('outside');
  if (e.verification === 'unverified_gps_unavailable' || e.verification === 'permission_denied') f.push('no_location');
  if (leftEarly) f.push('left_early');
  if (e.verification === 'automatic') f.push('auto_out');
  if (e.reason?.includes(REPEAT)) f.push('repeat');
  if (e.reason?.includes(SHORT)) f.push('short');
  // 0045: the server flagged it by itself (fake position signs, a time saved on the phone, sent late, clock changed)
  const others = EXPLAINED.reduce((left, note) => left.replace(note, ''), e.reason ?? '');
  if (e.verification === 'verified' && e.reviewRequired && others.includes('(automatic)')) f.push('check');
  return f;
}

/**
 * Flagged attendance for an inclusive IST date range, newest first: late, outside the area, no location,
 * left with required checklist items open, or flagged by the server (0045). Management only. Nothing here needs approval;
 * a manager can choose "Don't count" on one that should not count.
 */
export async function loadFlagged(services: Services, q: { from: string; to: string; employeeId?: string }): Promise<FlaggedItem[]> {
  const [events, people, places, exceptions] = await Promise.all([
    services.attendance.list({ from: q.from, to: q.to, employeeId: q.employeeId }),
    services.employees.list(),
    services.workplaces.list(),
    services.checklists.listExceptions(),
  ]);
  const name = new Map(people.map((p) => [p.id, p.fullName]));
  const place = new Map(places.map((w) => [w.id, w.name]));
  const early = new Map(exceptions.filter((x) => {
    const d = istDate(new Date(x.createdAt));
    return d >= q.from && d <= q.to;
  }).map((x) => [x.attendanceEventId, x]));
  return events
    .filter((e) => e.verification !== 'manual_correction')
    .map((e): FlaggedItem => {
      const x = early.get(e.id);
      return {
        event: e,
        employeeName: name.get(e.employeeId) ?? 'Employee',
        workplaceName: e.workplaceId ? place.get(e.workplaceId) ?? null : null,
        flags: flagsOf(e, !!x),
        // the "Very short" badge already says it, so the note is not repeated as if it were the person's words
        reasons: [e.reason?.replace(`; ${SHORT}`, '').replace(SHORT, ''), x?.reason].filter((r): r is string => !!r),
        notCounted: e.reviewOutcome === 'rejected',
        notDone: x ? x.blockedItems.map((b) => b.title) : [],
      };
    })
    .filter((i) => i.flags.length > 0)
    .sort((a, b) => b.event.occurredAt.localeCompare(a.event.occurredAt));
}
