import type { AttendanceCorrection } from '@arna/validation';
import type { Services } from './types';

export interface ReviewQueue {
  corrections: AttendanceCorrection[];
  /** "Waiting for my decision": used by the nav badge and the overview banner. */
  total: number;
}

/**
 * What still needs a manager's decision. Since 17 Dec 2026 that is only correction requests (they change a
 * recorded time). Location exceptions, late arrivals and early check-outs are flagged, not approved: see
 * loadFlagged. Oldest first, so the longest-waiting request is handled first.
 */
export async function loadReviewQueue(services: Services): Promise<ReviewQueue> {
  const corrections = await services.attendance.listCorrections({ status: 'pending' });
  const corr = [...corrections].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { corrections: corr, total: corr.length };
}
