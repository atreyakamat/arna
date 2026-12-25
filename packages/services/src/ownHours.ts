// A person's work hours are theirs: nobody names or picks a "shift". The database still keeps start and end times in
// `shifts` rows. These rows are never edited here: changing someone's hours points them at another row (made if needed),
// so it cannot change anyone else's hours or past attendance.
import { LATE_GRACE_MINUTES } from '@arna/shared';
import { DEFAULT_BREAK_MINUTES, shiftInputSchema, type EmployeeScheduleRow, type Shift } from '@arna/validation';
import { effectiveBreak } from '@arna/business-logic';
import { ServiceError, type ScheduleService } from './types';

export interface DayTimes { start: string; end: string }

/** What the hours form holds. `own` lists the days whose hours differ from `start` and `end`. */
export interface WeekDraft extends DayTimes {
  days: number[];
  own: Record<number, DayTimes>;
  breakMinutes: string;
  graceMinutes: string;
}

export interface DayHoursInput {
  weekday: number;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  graceMinutes: number;
}

export const hoursLabel = (s: { startTime: string; endTime: string }) => `${s.startTime}–${s.endTime}`;

/** Monday to Saturday, 9 to 6: the starting point for a new person. */
export const newWeek = (): WeekDraft => ({
  days: [1, 2, 3, 4, 5, 6], start: '09:00', end: '18:00', own: {},
  breakMinutes: String(DEFAULT_BREAK_MINUTES), graceMinutes: String(LATE_GRACE_MINUTES),
});

/** The latest saved pattern as a form. A person with none has every day off. */
export function weekFromSchedule(rows: readonly EmployeeScheduleRow[], shifts: readonly Shift[]): WeekDraft {
  const days = rows.filter((r) => r.validTo === null)
    .flatMap((r) => { const shift = shifts.find((s) => s.id === r.shiftId); return shift ? [{ weekday: r.weekday, shift }] : []; })
    .sort((a, b) => a.weekday - b.weekday);
  if (days.length === 0) return { ...newWeek(), days: [] };
  const count = (x: Shift) => days.filter((d) => hoursLabel(d.shift) === hoursLabel(x)).length;
  const usual = days.reduce((best, d) => (count(d.shift) > count(best) ? d.shift : best), days[0]!.shift);
  return {
    days: days.map((d) => d.weekday),
    start: usual.startTime,
    end: usual.endTime,
    own: Object.fromEntries(days.filter((d) => hoursLabel(d.shift) !== hoursLabel(usual)).map((d) => [d.weekday, { start: d.shift.startTime, end: d.shift.endTime }])),
    // The longest break: a short day is stored with none, which must not remove it from the long days.
    breakMinutes: String(Math.max(...days.map((d) => d.shift.breakMinutes))),
    graceMinutes: String(usual.graceMinutes),
  };
}

export const weekHours = (d: WeekDraft): DayHoursInput[] =>
  d.days.map((weekday) => ({
    weekday,
    startTime: d.own[weekday]?.start ?? d.start,
    endTime: d.own[weekday]?.end ?? d.end,
    breakMinutes: Number(d.breakMinutes),
    graceMinutes: Number(d.graceMinutes),
  }));

/** Throws a readable error for times that cannot be saved. */
export function checkHours(h: Omit<DayHoursInput, 'weekday'>) {
  const parsed = shiftInputSchema.safeParse({ ...h, name: hoursLabel(h) });
  if (!parsed.success) throw new ServiceError('VALIDATION', parsed.error.issues[0]!.message);
  return parsed.data;
}

/** The stored row for these hours, made if there is none yet. */
export async function shiftForHours(schedules: ScheduleService, hours: Omit<DayHoursInput, 'weekday'>): Promise<string> {
  const h = checkHours(hours);
  const unpaid = effectiveBreak(h.startTime, h.endTime, h.breakMinutes);
  const same = (await schedules.listShifts()).find((s) =>
    s.startTime === h.startTime && s.endTime === h.endTime && s.breakMinutes === unpaid && s.graceMinutes === h.graceMinutes);
  return (same ?? (await schedules.createShift(h))).id;
}

/** Saves one person's week from `validFrom`. Days not listed are days off. */
export async function saveWeek(schedules: ScheduleService, employeeId: string, week: readonly DayHoursInput[], validFrom: string) {
  week.forEach(checkHours);
  const entries: { weekday: number; shiftId: string }[] = [];
  for (const { weekday, ...hours } of week) entries.push({ weekday, shiftId: await shiftForHours(schedules, hours) });
  return schedules.setWeekly(employeeId, entries, validFrom);
}
