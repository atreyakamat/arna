import { adjustmentCounts, ASSIGNED_ITEM_STATUS_LABEL, isItemActive, PAY_ADJUSTMENT_STATUS_LABEL, type MonthlyTaskRow, type PayAdjustment, type SalaryLine } from '@arna/validation';
import type { Scorecard, ScorecardLevels, StatementCode } from '@arna/business-logic';
import { addDays, daysInMonthOf, istDate } from '@arna/business-logic';
import { loadEmployeeSummary, type EmployeeSummaryView } from './employeeSummary';
import { loadScorecard } from './scorecard';
import type { Services } from './types';

export type PersonDayTone = 'good' | 'warn' | 'bad' | 'leave' | 'plain' | 'empty';
export interface PersonDay {
  date: string;
  code: StatementCode;
  /** What the day was, in a word or two a manager would use. Never a code. */
  word: string;
  /** Hours worked that day, like "8:57", or null when there is nothing to count. */
  hours: string | null;
  tone: PersonDayTone;
}
export interface PersonTask { title: string; dueDate: string | null; word: string; tone: 'good' | 'bad' | 'plain' }
export interface PersonMonth extends EmployeeSummaryView {
  /** The same five numbers as on People. Null for a month that has not started. */
  card: Scorecard | null;
  levels: ScorecardLevels | null;
  days: PersonDay[];
  /** One-time tasks given this month: what went wrong first. */
  tasks: PersonTask[];
  /** Penalties and incentives of the pay period, newest first, cancelled ones included. */
  adjustments: (PayAdjustment & { counts: boolean; word: string })[];
  /** Their line on the salary sheet, or null when they are not on it. */
  salary: SalaryLine | null;
  /** The month is closed and its pay no longer moves. */
  salaryFinal: boolean;
  /** The pay period that pay, those penalties and those incentives belong to: the one running today, or at the end of a past month. */
  payPeriod: { start: string; end: string };
  /** The period has ended, so the pay no longer grows by itself. */
  payPeriodOver: boolean;
}

const WORD: Record<StatementCode, string> = { P: 'In', WO: 'Off', HD: 'Half day', A: 'Absent', CL: 'Casual', SL: 'Sick', L: 'Unpaid', H: 'Holiday', '': '' };
const TONE: Record<StatementCode, PersonDayTone> = { P: 'good', WO: 'plain', HD: 'warn', A: 'bad', CL: 'leave', SL: 'leave', L: 'bad', H: 'plain', '': 'empty' };
const clock = (minutes: number) => `${Math.floor(minutes / 60)}:${String(Math.floor(minutes % 60)).padStart(2, '0')}`;

/** One person's month in one place: how they are doing, every day with its hours, tasks, penalties and incentives, and pay. Management only. */
export async function loadPersonMonth(services: Services, q: { employeeId: string; month: string; nowMs?: number }): Promise<PersonMonth> {
  const month = q.month.slice(0, 7);
  const today = istDate(new Date(q.nowMs ?? Date.now()));
  const started = `${month}-01` <= today;
  const monthEnd = addDays(`${month}-01`, daysInMonthOf(`${month}-01`) - 1);
  const { start, end } = await services.pay.period(started && monthEnd > today ? today : monthEnd);
  const [view, board, tasks, adjustments, sheet] = await Promise.all([
    loadEmployeeSummary(services, { employeeId: q.employeeId, month: `${month}-01` }),
    started ? loadScorecard(services, { month, employeeId: q.employeeId, ...(q.nowMs === undefined ? {} : { nowMs: q.nowMs }) }) : null,
    started ? services.reports.tasks(month) : [],
    services.pay.listAdjustments({ from: start, to: end, employeeId: q.employeeId }),
    started ? services.pay.salaryMonth(start) : null,
  ]);
  const facts = new Map(view.person.days.map((d) => [d.date, d]));
  const days = view.strip.map(({ date, code }): PersonDay => {
    const d = facts.get(date);
    const open = !!d?.openSession;
    const worked = d && d.workedMinutes > 0 ? clock(d.workedMinutes) : null;
    if (open && date < today) return { date, code, word: 'No check-out', hours: worked, tone: 'warn' };
    return { date, code, word: open ? 'At work' : WORD[code], hours: worked, tone: TONE[code] };
  });
  const task = (t: MonthlyTaskRow): PersonTask => {
    const base = { title: t.title, dueDate: t.dueDate };
    if (t.onTime === true) return { ...base, word: 'Done on time', tone: 'good' };
    if (t.onTime === false) return { ...base, word: 'Done late', tone: 'bad' };
    if (isItemActive(t.status) && t.dueDate !== null && t.dueDate < today) return { ...base, word: 'Past its deadline', tone: 'bad' };
    return { ...base, word: isItemActive(t.status) ? 'Still open' : ASSIGNED_ITEM_STATUS_LABEL[t.status], tone: 'plain' };
  };
  const rank = { bad: 0, plain: 1, good: 2 } as const;
  return {
    ...view,
    card: board?.rows[0]?.card ?? null,
    levels: board?.levels ?? null,
    days,
    tasks: tasks.filter((t) => t.employeeId === q.employeeId).map(task).sort((a, b) => rank[a.tone] - rank[b.tone] || (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9')),
    adjustments: adjustments.map((a) => ({ ...a, counts: adjustmentCounts(a), word: PAY_ADJUSTMENT_STATUS_LABEL[a.status] })),
    salary: sheet?.lines.find((l) => l.employeeId === q.employeeId) ?? null,
    salaryFinal: sheet?.status === 'final',
    payPeriod: { start, end },
    payPeriodOver: end < today,
  };
}
