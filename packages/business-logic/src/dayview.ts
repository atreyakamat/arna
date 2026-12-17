/** Pure helpers that turn raw attendance records into what people actually read. No I/O. */

export interface PunchLike {
  eventType: 'check_in' | 'check_out';
  occurredAt: string;
  istDate: string;
  isLate: boolean;
  reviewRequired: boolean;
  reviewedAt: string | null;
  verification: string;
}

export type DayStatus = 'not_in' | 'working' | 'done';

export interface DaySummary {
  status: DayStatus;
  firstIn: string | null;
  lastOut: string | null;
  /** Sum of completed in/out pairs, plus the open session up to `nowMs` when still working. */
  workedMinutes: number;
  late: boolean;
  needsReview: boolean;
}

/**
 * Summarise one employee's punches for ONE day. Events may arrive in any order; they are sorted by time.
 * An unmatched check-out is ignored for hours; an open check-in counts up to `nowMs`.
 */
export function summarizeDay(events: readonly PunchLike[], nowMs: number): DaySummary {
  const sorted = [...events].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  let openSince: number | null = null;
  let ms = 0;
  let firstIn: string | null = null;
  let lastOut: string | null = null;
  for (const e of sorted) {
    const t = Date.parse(e.occurredAt);
    if (e.eventType === 'check_in') {
      firstIn ??= e.occurredAt;
      openSince ??= t;
    } else if (openSince !== null) {
      ms += Math.max(0, t - openSince);
      openSince = null;
      lastOut = e.occurredAt;
    }
  }
  if (openSince !== null) ms += Math.max(0, nowMs - openSince);
  return {
    status: openSince !== null ? 'working' : firstIn ? 'done' : 'not_in',
    firstIn,
    lastOut,
    workedMinutes: Math.floor(ms / 60_000),
    late: sorted.some((e) => e.isLate),
    needsReview: sorted.some((e) => e.reviewRequired && !e.reviewedAt),
  };
}

/** 95 -> "1 h 35 min", 60 -> "1 h", 7 -> "7 min", 0 -> "0 min". Negative or NaN reads as 0. */
export function formatDuration(minutes: number): string {
  const m = Number.isFinite(minutes) && minutes > 0 ? Math.floor(minutes) : 0;
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r} min`;
  return r === 0 ? `${h} h` : `${h} h ${r} min`;
}

/** Friendly day heading relative to `today` (YYYY-MM-DD): "Today", "Yesterday", else "Mon 14 Dec". */
export function dayLabel(date: string, today: string): string {
  const dayMs = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  const diff = Math.round((dayMs(today) - dayMs(date)) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  const d = new Date(dayMs(date));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]!;
  const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]!;
  return `${wd} ${d.getUTCDate()} ${mo}`;
}

/** Group by IST date, newest day first; within a day, oldest punch first (reads like a timeline). */
export function groupByDate<T extends { istDate: string; occurredAt: string }>(events: readonly T[]): { date: string; events: T[] }[] {
  const map = new Map<string, T[]>();
  for (const e of events) {
    const list = map.get(e.istDate);
    if (list) list.push(e);
    else map.set(e.istDate, [e]);
  }
  return [...map.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, list]) => ({ date, events: list.sort((x, y) => Date.parse(x.occurredAt) - Date.parse(y.occurredAt)) }));
}
