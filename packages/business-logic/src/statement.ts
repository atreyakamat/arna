// Monthly salary statement (0048): the day codes and totals of the sheet Arna keeps by hand.
// Pure functions. The database returns the facts of each day; everything Arna may still change its mind about
// (what a half day is, what a holiday counts as) is in STATEMENT_RULES, so one edit changes the sheet and the tests.
import type { DayKind, LeaveKind } from './hours';

/** P present, HD half day, WO weekly off, H public holiday, A absent, CL casual leave, SL sick leave, L on leave (unpaid), '' blank. */
export type StatementCode = 'P' | 'HD' | 'WO' | 'H' | 'A' | 'CL' | 'SL' | 'L' | '';

export const STATEMENT_RULES = {
  /** A closed working day with this share of the paid hours or less (or fewer) is a half day. 0.5 = 4 of 8 hours. */
  halfDayUpToShare: 0.5,
  /** What a half day counts as present (the other part is counted as absent). */
  halfDayPresentValue: 0.5,
} as const;

export interface StatementDay {
  date: string; // YYYY-MM-DD
  kind: DayKind;
  leaveType: LeaveKind | null;
  leavePaid: boolean | null;
  /** The shift's paid minutes; 0 on a day off. */
  paidMinutes: number;
  workedMinutes: number;
  firstIn: string | null;
  /** The person checked in and never checked out. */
  openSession: boolean;
}

export interface StatementContext {
  /** Today in IST. Later days stay blank, and today is not called absent while the day is still running. */
  today: string;
  /** Joining date (or the day the account was made). Earlier days stay blank. */
  started: string;
  /** For people marked left or inactive: days after their last check-in stay blank (the app has no leaving date). */
  leftAfter: string | null;
  /**
   * No fixed schedule (a manager, reservations): they clock in and out when they like and Arna records the hours. A day with
   * hours is P; a day without is blank, never absent and never a paid weekly off, because nothing was expected of them.
   */
  flexible?: boolean;
}

export function statementDayCode(day: StatementDay, ctx: StatementContext): StatementCode {
  if (day.date < ctx.started) return '';
  if (ctx.leftAfter !== null && day.date > ctx.leftAfter) return '';
  if (day.date > ctx.today) return '';
  if (day.kind === 'leave') return day.leavePaid === false ? 'L' : day.leaveType === 'sick' ? 'SL' : 'CL';
  if (day.firstIn !== null) {
    const half = !ctx.flexible && day.kind === 'working' && !day.openSession && day.paidMinutes > 0
      && day.workedMinutes <= day.paidMinutes * STATEMENT_RULES.halfDayUpToShare;
    return half ? 'HD' : 'P';
  }
  if (day.kind === 'holiday') return 'H';
  if (ctx.flexible) return '';
  if (day.kind === 'off') return 'WO';
  return day.date === ctx.today ? '' : 'A';
}

export interface StatementTotals {
  presentDays: number;
  weeklyOffs: number;
  absentLeaves: number;
  leavesCL: number;
  leavesSL: number;
  totalDays: number;
  workingDaysConsidered: number;
}

/** Totals for one person's codes for the month. */
export function statementTotals(codes: readonly StatementCode[], daysInMonth: number): StatementTotals {
  const n = (c: StatementCode) => codes.filter((x) => x === c).length;
  const hd = n('HD');
  const presentDays = n('P') + hd * STATEMENT_RULES.halfDayPresentValue;
  const weeklyOffs = n('WO');
  const leavesCL = n('CL');
  const leavesSL = n('SL');
  return {
    presentDays,
    weeklyOffs,
    absentLeaves: n('A') + n('L') + hd * (1 - STATEMENT_RULES.halfDayPresentValue),
    leavesCL,
    leavesSL,
    totalDays: daysInMonth,
    workingDaysConsidered: presentDays + weeklyOffs + leavesCL + leavesSL + n('H'),
  };
}

export const daysInMonthOf = (monthStart: string): number => {
  const y = Number(monthStart.slice(0, 4));
  const m = Number(monthStart.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** The first letter of each weekday for the sheet's second row: S M T W T F S. */
export const weekdayLetter = (date: string): string =>
  'SMTWTFS'[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? '';
