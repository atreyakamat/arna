import { addDays, istDate } from '@arna/business-logic';
import type { AssignedItem, AttendanceEvent, ChecklistOccurrence } from '@arna/validation';

export interface CheckoutTally { done: number; notDone: number; left: string[] }

/**
 * What the person sees before checking out: how much of today is done and what is left.
 * An unticked "as required" line is never counted against them.
 */
export function checkoutTally(occurrences: readonly ChecklistOccurrence[], assigned: readonly AssignedItem[], today: string): CheckoutTally {
  let done = 0;
  const left: string[] = [];
  for (const o of occurrences) {
    if (o.status === 'completed') done += 1;
    else if (o.status === 'pending' && o.source !== 'as_required') left.push(o.title);
  }
  for (const x of assigned) {
    if (x.kind === 'info' || x.status === 'cancelled') continue;
    if (x.status === 'done' || x.status === 'submitted') {
      const at = x.status === 'done' ? x.completedAt : x.submittedAt;
      if (at && istDate(new Date(at)) === today) done += 1;
    } else if (x.dueDate === null || x.dueDate <= today) {
      left.push(x.title);
    }
  }
  return { done, notDone: left.length, left };
}

export type HeatState = 'came' | 'late' | 'none' | 'future';
/** `checkedInAt` is the first check-in of that day, shown when the square is tapped. */
export interface HeatDay { date: string; state: HeatState; checkedInAt?: string }

/** Whole Monday-to-Sunday weeks, oldest first, ending with the week that holds `today`. */
export function attendanceHeatmap(events: readonly AttendanceEvent[], today: string, weeks: number): HeatDay[][] {
  const came = new Map<string, string>(); // day -> first check-in
  const late = new Set<string>();
  for (const e of events) {
    if (e.eventType !== 'check_in') continue;
    const first = came.get(e.istDate);
    if (!first || Date.parse(e.occurredAt) < Date.parse(first)) came.set(e.istDate, e.occurredAt);
    if (e.isLate) late.add(e.istDate);
  }
  const sinceMonday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const start = addDays(today, -sinceMonday - 7 * (weeks - 1));
  return Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_unused, d): HeatDay => {
    const date = addDays(start, 7 * w + d);
    const state: HeatState = date > today ? 'future' : late.has(date) ? 'late' : came.has(date) ? 'came' : 'none';
    return { date, state, checkedInAt: came.get(date) };
  }));
}
