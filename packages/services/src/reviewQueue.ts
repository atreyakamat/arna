import type { AttendanceCorrection } from '@arna/validation';
import type { Services } from './types';

export interface ReviewQueue {
  corrections: AttendanceCorrection[];
  total: number;
}

/** Nothing about attendance waits for a decision: since 26 Dec 2026 times are never corrected (0067). */
export async function loadReviewQueue(_services: Services): Promise<ReviewQueue> {
  return { corrections: [], total: 0 };
}
