/**
 * Working hours for one person and one day (0043). Mirrors attendance_days() in migration 0043, so the web report, the
 * phone and the salary all count the same way.
 *  - Sessions are rebuilt in time order: a check-in opens one, a check-out closes it. An approved correction wins over
 *    the original time it corrects. A session never checked out counts 0 (it is reported as open).
 *  - Worked = time on site minus the part of the shift's break not already taken by signing out, on days with more
 *    than 5 hours on site.
 *  - Judged against the person's own shift that day: late in, late out (both after the grace), short (worked less
 *    than the paid hours minus the grace), overtime (worked beyond the paid hours). Coming late and staying late to
 *    make up the hours is flagged and is never overtime. All work on a day off counts as overtime.
 */

export interface HoursEvent {
  eventType: 'check_in' | 'check_out';
  occurredAt: string;
  /** An approved correction ("manual_correction") wins over the original time it corrects. */
  isCorrection: boolean;
  /** Grace snapshot on the first check-in of the day (the workplace's, else the shift's). */
  graceMinutes?: number | null;
  /** Closed by the system because the person did not check out. */
  isAutomatic?: boolean;
  /** The person's first check-in ever: never late. */
  isFirstEver?: boolean;
}

export interface DayShift {
  /** HH:MM, IST. */
  startTime: string;
  endTime: string;
  graceMinutes: number;
  breakMinutes: number;
}

export type DayKind = 'working' | 'off' | 'holiday' | 'leave';
export type LeaveKind = 'casual' | 'sick';

export interface DayHours {
  date: string;
  kind: DayKind;
  leaveType: LeaveKind | null;
  leavePaid: boolean | null;
  /** The shift's paid minutes (length - break); 0 on a day off. */
  paidMinutes: number;
  workedMinutes: number;
  firstIn: string | null;
  lastOut: string | null;
  lateIn: boolean;
  lateOut: boolean;
  shortMinutes: number;
  overtimeMinutes: number;
  /** The day ends with a check-in never checked out (that session counts 0). */
  openSession: boolean;
  /** At least one check-out that day was made by the system. */
  autoOut: boolean;
  /** When the open session began. */
  openSince: string | null;
}

/** Work on more than this many minutes on site has the unused part of the break taken off. */
export const BREAK_AFTER_MINUTES = 300;

/** Paid minutes of a shift: its length minus the break. */
export function shiftPaidMinutes(shift: { startTime: string; endTime: string; breakMinutes: number }): number {
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return m(shift.endTime) - m(shift.startTime) - shift.breakMinutes;
}

/** A shift of 5 hours or less has no break (the database applies the same rule). */
export function effectiveBreak(startTime: string, endTime: string, breakMinutes: number): number {
  return shiftPaidMinutes({ startTime, endTime, breakMinutes: 0 }) <= BREAK_AFTER_MINUTES ? 0 : breakMinutes;
}

export interface DaySessions {
  grossMinutes: number;
  /** Time between one session's close and the next one's start (taken breaks). */
  gapMinutes: number;
  firstIn: string | null;
  lastOut: string | null;
  open: boolean;
  openSince: string | null;
  autoOut: boolean;
  firstEver: boolean;
  /** First grace snapshot seen that day, if any. */
  graceMinutes: number | null;
}

/** One day's sessions, in time order (see the file comment). */
export function daySessions(events: readonly HoursEvent[]): DaySessions {
  const sorted = [...events].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  let isOpen = false;
  let haveClosed = false;
  let sAt = '';
  let sCorr = false;
  let eAt = '';
  let eCorr = false;
  let gross = 0;
  let gaps = 0;
  let firstIn: string | null = null;
  let lastOut: string | null = null;
  let grace: number | null = null;
  let eAuto = false;
  let autoOut = false;
  const ms = (a: string, b: string) => Date.parse(b) - Date.parse(a);
  for (const ev of sorted) {
    if (grace === null && ev.graceMinutes !== null && ev.graceMinutes !== undefined) grace = ev.graceMinutes;
    if (ev.eventType === 'check_in') {
      if (isOpen) {
        if (ev.isCorrection || !sCorr) { sAt = ev.occurredAt; sCorr = ev.isCorrection; }
      } else {
        if (haveClosed) {
          gross += ms(sAt, eAt);
          gaps += Math.max(0, ms(eAt, ev.occurredAt));
          lastOut = eAt;
          autoOut ||= eAuto;
        }
        isOpen = true; haveClosed = false; sAt = ev.occurredAt; sCorr = ev.isCorrection;
      }
    } else if (isOpen) {
      isOpen = false; haveClosed = true; eAt = ev.occurredAt; eCorr = ev.isCorrection; eAuto = ev.isAutomatic === true;
      firstIn ??= sAt;
    } else if (haveClosed && (ev.isCorrection || !eCorr)) {
      eAt = ev.occurredAt; eCorr = ev.isCorrection; eAuto = ev.isAutomatic === true;
    }
  }
  if (haveClosed) { gross += ms(sAt, eAt); lastOut = eAt; autoOut ||= eAuto; }
  if (isOpen) firstIn ??= sAt;
  return {
    grossMinutes: Math.floor(gross / 60_000),
    gapMinutes: Math.floor(gaps / 60_000),
    firstIn,
    lastOut,
    open: isOpen,
    openSince: isOpen ? sAt : null,
    autoOut,
    firstEver: sorted.some((e) => e.isFirstEver === true),
    graceMinutes: grace,
  };
}

/** The instant of an IST wall-clock time on a date. */
export function istInstant(date: string, time: string): number {
  return Date.parse(`${date}T${time.slice(0, 5)}:00+05:30`);
}

export interface DayHoursInput {
  date: string;
  kind: DayKind;
  shift: DayShift | null;
  leaveType?: LeaveKind | null;
  leavePaid?: boolean | null;
  events: readonly HoursEvent[];
}

export function dayHours(input: DayHoursInput): DayHours {
  const s = daySessions(input.events);
  const working = input.kind === 'working' && input.shift !== null;
  const brk = working ? input.shift!.breakMinutes : 0;
  let net = s.grossMinutes;
  if (net > BREAK_AFTER_MINUTES) net -= Math.max(0, brk - s.gapMinutes);
  const worked = Math.max(0, net);
  const out: DayHours = {
    date: input.date,
    kind: input.kind,
    leaveType: input.kind === 'leave' ? input.leaveType ?? 'casual' : null,
    leavePaid: input.kind === 'leave' ? input.leavePaid ?? true : null,
    paidMinutes: 0,
    workedMinutes: worked,
    firstIn: s.firstIn,
    lastOut: s.lastOut,
    lateIn: false,
    lateOut: false,
    shortMinutes: 0,
    overtimeMinutes: working ? 0 : worked,
    openSession: s.open,
    autoOut: s.autoOut,
    openSince: s.openSince,
  };
  if (!working) return out;
  const sh = input.shift!;
  const paid = shiftPaidMinutes(sh);
  const grace = s.graceMinutes ?? sh.graceMinutes;
  out.paidMinutes = paid;
  if (s.firstIn) {
    out.lateIn = !s.firstEver && Date.parse(s.firstIn) > istInstant(input.date, sh.startTime) + grace * 60_000;
    out.lateOut = !s.open && s.lastOut !== null && Date.parse(s.lastOut) > istInstant(input.date, sh.endTime) + grace * 60_000;
    if (!s.open && worked < paid - grace) out.shortMinutes = paid - worked;
  }
  out.overtimeMinutes = Math.max(0, worked - paid);
  return out;
}
