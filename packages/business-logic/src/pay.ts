/** Pay helpers (0042). Money is whole paise (₹1 = 100 paise). */

export interface PayEvent {
  /** IST calendar date of the record. */
  istDate: string;
  eventType: 'check_in' | 'check_out';
  occurredAt: string;
  /** An approved correction ("manual_correction") wins over the original time it corrects. */
  isCorrection: boolean;
}

export interface DayMinutes {
  date: string;
  minutes: number;
  /** 1 when the day ends with a check-in never checked out: that session counts 0. */
  openSessions: number;
}

/**
 * Paid minutes per day, from attendance records. Mirrors attendance_day_minutes() in migration 0042:
 * sessions are rebuilt in time order; a check-in opens one, a check-out closes it. A second check-in while open, or a
 * second check-out right after a close, replaces the time only when it is a correction (or the one standing is not).
 * A session still open at the end of the day counts 0.
 */
export function paidMinutesByDay(events: readonly PayEvent[]): DayMinutes[] {
  const byDay = new Map<string, PayEvent[]>();
  for (const ev of events) byDay.set(ev.istDate, [...(byDay.get(ev.istDate) ?? []), ev]);
  return [...byDay.keys()].sort((a, b) => a.localeCompare(b)).map((date) => ({ date, ...dayMinutes(byDay.get(date)!) }));
}

/** One day's sessions, in time order (see paidMinutesByDay). */
function dayMinutes(events: readonly PayEvent[]): { minutes: number; openSessions: number } {
  const sorted = [...events].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  type Open = { at: number; corr: boolean };
  type Closed = { from: number; to: number; corr: boolean };
  let open = null as Open | null;
  let last = null as Closed | null; // the latest closed session, still adjustable
  let total = 0;
  for (const ev of sorted) {
    const t = Date.parse(ev.occurredAt);
    if (ev.eventType === 'check_in') {
      if (open === null) {
        if (last) total += last.to - last.from;
        last = null;
        open = { at: t, corr: ev.isCorrection };
      } else if (ev.isCorrection || !open.corr) {
        open = { at: t, corr: ev.isCorrection };
      }
    } else if (open !== null) {
      last = { from: open.at, to: t, corr: ev.isCorrection };
      open = null;
    } else if (last && (ev.isCorrection || !last.corr)) {
      last = { from: last.from, to: t, corr: ev.isCorrection };
    }
  }
  if (last) total += last.to - last.from;
  return { minutes: Math.floor(total / 60_000), openSessions: open === null ? 0 : 1 };
}

/** The hourly rate (paise) that applies on a date: the latest one starting on or before it. */
export function rateOn(rates: readonly { effectiveFrom: string; ratePaise: number }[], date: string): number | null {
  let best: { effectiveFrom: string; ratePaise: number } | null = null;
  for (const r of rates) if (r.effectiveFrom <= date && (!best || r.effectiveFrom > best.effectiveFrom)) best = r;
  return best?.ratePaise ?? null;
}

/** Base pay in paise for the days worked, each day at the rate that applied that day (rounded once, at the end). */
export function basePayPaise(days: readonly DayMinutes[], rates: readonly { effectiveFrom: string; ratePaise: number }[]): { basePaise: number; missingRateDays: number } {
  let sum = 0;
  let missing = 0;
  for (const d of days) {
    if (d.minutes <= 0) continue;
    const r = rateOn(rates, d.date);
    if (r === null) missing++;
    else sum += d.minutes * r;
  }
  return { basePaise: Math.round(sum / 60), missingRateDays: missing };
}

const inr = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
/** ₹1,23,456 or ₹1,234.50 (Indian grouping; paise shown only when there are any). Negative amounts get a minus sign. */
export function formatRupees(paise: number): string {
  const sign = paise < 0 ? '−' : '';
  const abs = Math.abs(paise);
  const text = abs % 100 === 0 ? inr.format(abs / 100) : new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(abs / 100);
  return `${sign}₹${text}`;
}

/** 1020 -> "17 h", 1050 -> "17 h 30 min", 45 -> "45 min". */
export function formatHours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
