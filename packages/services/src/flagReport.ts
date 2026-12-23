import { addDays, istDate } from '@arna/business-logic';
import type { AttendanceEvent } from '@arna/validation';
import type { Services } from './types';

export type FlagPeriod = 'day' | 'week' | 'month';

export interface FlagReportRow {
  employeeId: string;
  name: string;
  daysIn: number;
  /** Each day is counted once: outside beats no location, which beats inside. */
  inside: number;
  outside: number;
  noLocation: number;
  outsideDates: string[];
  noLocationDates: string[];
  late: number;
  autoOut: number;
  tasksNotDone: { date: string; titles: string[] }[];
}

type LeftOpen = { attendanceEventId: string; blockedItems: { title: string }[] };

/** The day itself, its Monday to Sunday week, or its calendar month. */
export function flagPeriod(period: FlagPeriod, date: string): { from: string; to: string } {
  if (period === 'day') return { from: date, to: date };
  if (period === 'week') {
    const sinceMonday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
    const from = addDays(date, -sinceMonday);
    return { from, to: addDays(from, 6) };
  }
  const [y, m] = [Number(date.slice(0, 4)), Number(date.slice(5, 7))];
  return { from: `${date.slice(0, 7)}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

const NOWHERE = ['unverified_gps_unavailable', 'permission_denied'];

/** One line per person who came in, worst first. Records a manager chose not to count are left out. */
export function buildFlagReport(events: AttendanceEvent[], people: { id: string; fullName: string }[], leftOpen: LeftOpen[]): FlagReportRow[] {
  const open = new Map(leftOpen.map((x) => [x.attendanceEventId, x.blockedItems.map((b) => b.title)]));
  const days = new Map<string, Map<string, AttendanceEvent[]>>();
  for (const e of events) {
    if (e.reviewOutcome === 'rejected') continue;
    const mine = days.get(e.employeeId) ?? new Map<string, AttendanceEvent[]>();
    mine.set(e.istDate, [...(mine.get(e.istDate) ?? []), e]);
    days.set(e.employeeId, mine);
  }
  const name = new Map(people.map((p) => [p.id, p.fullName]));
  const rows = [...days].map(([employeeId, mine]): FlagReportRow => {
    const row: FlagReportRow = {
      employeeId, name: name.get(employeeId) ?? 'Employee', daysIn: mine.size, inside: 0, outside: 0, noLocation: 0,
      outsideDates: [], noLocationDates: [], late: 0, autoOut: 0, tasksNotDone: [],
    };
    for (const [date, list] of [...mine].sort(([a], [b]) => a.localeCompare(b))) {
      if (list.some((e) => e.verification === 'outside_geofence')) { row.outside++; row.outsideDates.push(date); }
      else if (list.some((e) => NOWHERE.includes(e.verification))) { row.noLocation++; row.noLocationDates.push(date); }
      else row.inside++;
      if (list.some((e) => e.isLate)) row.late++;
      if (list.some((e) => e.verification === 'automatic')) row.autoOut++;
      const titles = list.flatMap((e) => open.get(e.id) ?? []);
      if (titles.length > 0) row.tasksNotDone.push({ date, titles });
    }
    return row;
  });
  const weight = (r: FlagReportRow) => r.outside + r.noLocation + r.autoOut + r.tasksNotDone.length;
  return rows.sort((a, b) => weight(b) - weight(a) || a.name.localeCompare(b.name));
}

export async function loadFlagReport(services: Services, period: FlagPeriod, date: string) {
  const range = flagPeriod(period, date);
  const to = range.to > istDate() ? istDate() : range.to;
  const [events, people, leftOpen] = await Promise.all([
    services.attendance.list({ from: range.from, to }),
    services.employees.list(),
    services.checklists.listExceptions({ from: range.from }),
  ]);
  return { ...range, rows: buildFlagReport(events, people, leftOpen) };
}

/** Short text for sharing (WhatsApp, mail). */
export function flagReportText(from: string, to: string, rows: FlagReportRow[]): string {
  const head = `Arna One flags, ${from === to ? from : `${from} to ${to}`}`;
  if (rows.length === 0) return `${head}\nNobody checked in.`;
  return [head, ...rows.map((r) => `${r.name}: ${[
    `inside ${r.inside}`, `outside ${r.outside}`,
    r.noLocation ? `no location ${r.noLocation}` : '', r.late ? `late ${r.late}` : '',
    r.autoOut ? `no check-out ${r.autoOut}` : '', r.tasksNotDone.length ? `tasks not done ${r.tasksNotDone.length}` : '',
  ].filter(Boolean).join(', ')}`)].join('\n');
}
