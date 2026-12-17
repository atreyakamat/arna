import type { AttendanceCorrection, AttendanceEvent, CheckoutException } from '@arna/validation';
import type { Services } from './types';

/** A GPS exception (outside the area, GPS off, permission refused) that nobody has reviewed yet. */
export interface GpsReview { event: AttendanceEvent; employeeName: string }

export interface ReviewQueue {
  corrections: AttendanceCorrection[];
  gps: GpsReview[];
  earlyCheckouts: CheckoutException[];
  /** One number for "things waiting for my decision": used by the nav badge and the overview banner. */
  total: number;
}

/**
 * Everything in attendance that is waiting for a manager, from the ordinary Services calls (so it behaves the
 * same on both adapters). Oldest first, so the longest-waiting item is handled first.
 */
export async function loadReviewQueue(services: Services): Promise<ReviewQueue> {
  const [corrections, flagged, people, exceptions] = await Promise.all([
    services.attendance.listCorrections({ status: 'pending' }),
    services.attendance.list({ reviewOnly: true }),
    services.employees.list(),
    services.checklists.listExceptions(),
  ]);
  const name = new Map(people.map((p) => [p.id, p.fullName]));
  const oldestFirst = <T>(xs: T[], at: (x: T) => string) => [...xs].sort((a, b) => at(a).localeCompare(at(b)));
  const gps = oldestFirst(
    flagged.filter((e) => !e.reviewedAt && e.verification !== 'manual_correction'),
    (e) => e.occurredAt,
  ).map((event) => ({ event, employeeName: name.get(event.employeeId) ?? 'Employee' }));
  const early = oldestFirst(exceptions.filter((x) => x.status === 'pending'), (x) => x.createdAt)
    .map((x) => ({ ...x, employeeName: x.employeeName ?? name.get(x.employeeId) ?? null }));
  const corr = oldestFirst(corrections, (c) => c.createdAt);
  return { corrections: corr, gps, earlyCheckouts: early, total: corr.length + gps.length + early.length };
}
