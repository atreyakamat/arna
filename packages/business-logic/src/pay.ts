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
  const sorted = [...events].sort((a, b) => a.istDate.localeCompare(b.istDate) || Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  const out: DayMinutes[] = [];
  let cur: string | null = null;
  let open = false;
  let closed = false;
  let sAt = 0;
  let sCorr = false;
  let eAt = 0;
  let eCorr = false;
  let total = 0;
  const flush = () => {
    if (cur === null) return;
    if (closed) total += (eAt - sAt) / 60_000;
    out.push({ date: cur, minutes: Math.floor(total), openSessions: open ? 1 : 0 });
  };
  for (const ev of sorted) {
    if (ev.istDate !== cur) {
      flush();
      cur = ev.istDate; open = false; closed = false; total = 0; sCorr = false; eCorr = false;
    }
    const t = Date.parse(ev.occurredAt);
    if (ev.eventType === 'check_in') {
      if (open) {
        if (ev.isCorrection || !sCorr) { sAt = t; sCorr = ev.isCorrection; }
      } else {
        if (closed) total += (eAt - sAt) / 60_000;
        open = true; closed = false; sAt = t; sCorr = ev.isCorrection;
      }
    } else if (open) {
      open = false; closed = true; eAt = t; eCorr = ev.isCorrection;
    } else if (closed && (ev.isCorrection || !eCorr)) {
      eAt = t; eCorr = ev.isCorrection;
    }
  }
  flush();
  return out;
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
