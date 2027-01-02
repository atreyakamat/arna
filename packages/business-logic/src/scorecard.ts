// The team scorecard: five plain numbers for one person and one month, and a colour that says whether to look closer.
// There is no single "efficiency" score on purpose: it would hide the reason.
// Pure functions; the web page and the phone screen show exactly what comes out of here.
import type { DayHours } from './hours';

export const SCORECARD_MEASURES = ['attendance', 'onTime', 'tasks', 'checklist', 'hours'] as const;
export type ScorecardMeasure = (typeof SCORECARD_MEASURES)[number];
/**
 * Whole percentages. Everywhere but `hours`: good = this much or more, watch = less than this.
 * `hours` is how far short of their own shift a person worked: good = at most this much short, watch = this much or more.
 */
export type ScorecardLevels = Record<ScorecardMeasure, { good: number; watch: number }>;
export const DEFAULT_SCORECARD_LEVELS: ScorecardLevels = {
  attendance: { good: 95, watch: 90 },
  onTime: { good: 90, watch: 80 },
  tasks: { good: 85, watch: 70 },
  checklist: { good: 90, watch: 80 },
  hours: { good: 5, watch: 10 },
};
export const SCORECARD_LABEL: Record<ScorecardMeasure, string> = {
  attendance: 'Attendance', onTime: 'On time', tasks: 'Tasks on time', checklist: 'Checklist', hours: 'Hours',
};

/** good / watch as set in Settings, or between the two. */
export type ScorecardVerdict = 'good' | 'between' | 'watch';
export interface ScorecardNumber {
  /** Whole percent, or null when there is nothing to measure yet. Hours can be above 100. */
  percent: number | null;
  /** The two counts the percentage is made of (minutes for hours). */
  part: number;
  whole: number;
  verdict: ScorecardVerdict | null;
}
export type ScorecardColour = 'green' | 'amber' | 'red' | 'none';

export interface ScorecardInput {
  /** The person's days of the month. Days after today are ignored. */
  days: readonly DayHours[];
  today: string;
  /** The first day that can count against them: the joining date, or the day their account was made if that is later. */
  countsFrom: string;
  /** No fixed schedule: never absent, late or short, so only tasks and checklist are measured. */
  flexible: boolean;
  /** Checklist items due so far this month, and how many were ticked on time. */
  checklist: { due: number; onTime: number };
  /** One-time tasks given this month: finished by the deadline, finished late, and still open past the deadline. */
  tasks: { onTime: number; late: number; overdue: number };
  levels: ScorecardLevels;
}
export interface Scorecard {
  numbers: Record<ScorecardMeasure, ScorecardNumber>;
  colour: ScorecardColour;
  /** Past working days with no check-in and no approved leave. */
  absentDates: string[];
  /** Days that were never checked out: left out of the hours, because nobody knows how long they were. */
  openDays: number;
  flexible: boolean;
  /** Why it is not green, in plain words, most serious first. */
  reasons: string[];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const number = (part: number, whole: number): Omit<ScorecardNumber, 'verdict'> =>
  ({ part, whole, percent: whole > 0 ? Math.round((part / whole) * 100) : null });

/** The number a person reads on screen is the number that is judged, so 95% is never shown in amber when "good" is 95. */
export function scorecardVerdict(measure: ScorecardMeasure, percent: number | null, levels: ScorecardLevels): ScorecardVerdict | null {
  if (percent === null) return null;
  const { good, watch } = levels[measure];
  if (measure === 'hours') {
    const short = 100 - percent;
    return short <= good ? 'good' : short >= watch ? 'watch' : 'between';
  }
  return percent >= good ? 'good' : percent < watch ? 'watch' : 'between';
}

export function scorecard(input: ScorecardInput): Scorecard {
  const { today, flexible, levels } = input;
  const working = flexible ? [] : input.days.filter((d) => d.kind === 'working' && d.date <= today && (d.firstIn !== null || (d.date < today && d.date >= input.countsFrom)));
  const came = working.filter((d) => d.firstIn !== null);
  const absentDates = working.filter((d) => d.firstIn === null).map((d) => d.date);
  // today is still running, and a day never checked out has no known length
  const closed = came.filter((d) => d.date < today && !d.openSession);
  const sum = (f: (d: DayHours) => number) => closed.reduce((t, d) => t + f(d), 0);
  const raw = {
    attendance: number(came.length, working.length),
    onTime: number(came.filter((d) => !d.lateIn).length, came.length),
    tasks: number(input.tasks.onTime, input.tasks.onTime + input.tasks.late + input.tasks.overdue),
    checklist: number(input.checklist.onTime, input.checklist.due),
    hours: number(sum((d) => d.workedMinutes), sum((d) => d.paidMinutes)),
  };
  const numbers = Object.fromEntries(SCORECARD_MEASURES.map((m) => [m, { ...raw[m], verdict: scorecardVerdict(m, raw[m].percent, levels) }])) as Record<ScorecardMeasure, ScorecardNumber>;

  const withVerdict = (v: ScorecardVerdict) => SCORECARD_MEASURES.filter((m) => numbers[m].verdict === v);
  const watch = withVerdict('watch');
  const between = withVerdict('between');
  const measured = SCORECARD_MEASURES.some((m) => numbers[m].verdict !== null);
  const colour: ScorecardColour = absentDates.length > 0 || watch.length >= 2 ? 'red'
    : watch.length === 1 || between.length > 0 ? 'amber'
      : measured ? 'green' : 'none';

  const say = (m: ScorecardMeasure): string => {
    const x = numbers[m];
    const missed = x.whole - x.part;
    switch (m) {
      case 'attendance': return `In on ${x.part} of ${plural(x.whole, 'working day', 'working days')}`;
      case 'onTime': return `Late on ${missed} of ${plural(x.whole, 'day', 'days')}`;
      case 'tasks': return `${plural(missed, 'task', 'tasks')} late or overdue`;
      case 'checklist': return `${missed} of ${plural(x.whole, 'checklist item', 'checklist items')} not ticked on time`;
      case 'hours': return `Worked ${100 - x.percent!}% less than their shift`;
    }
  };
  const reasons = [
    ...(absentDates.length > 0 ? [`Absent ${plural(absentDates.length, 'day', 'days')} with no leave`] : []),
    // the absence already says why attendance is low
    ...[...watch, ...between].filter((m) => m !== 'attendance' || absentDates.length === 0).map(say),
  ];
  return { numbers, colour, absentDates, openDays: working.filter((d) => d.openSession && d.date < today).length, flexible, reasons };
}

export const SCORECARD_COLOUR_LABEL: Record<ScorecardColour, string> = {
  green: 'Going well', amber: 'Keep an eye', red: 'Needs attention', none: 'Nothing yet',
};

/** The count behind a number, short enough for a table cell: "19 of 20 days". */
export function scorecardCount(m: ScorecardMeasure, n: Pick<ScorecardNumber, 'part' | 'whole' | 'percent'>, flexible = false): string {
  if (n.percent === null) return flexible && m !== 'tasks' && m !== 'checklist' ? 'No set hours' : 'Nothing yet';
  if (m === 'hours') return `${Math.round(n.part / 60)} of ${Math.round(n.whole / 60)} h`;
  return `${n.part} of ${n.whole} ${m === 'tasks' ? (n.whole === 1 ? 'task' : 'tasks') : m === 'checklist' ? 'ticks' : n.whole === 1 ? 'day' : 'days'}`;
}

/** What each number is, for the Settings screen. */
export const SCORECARD_LEVEL_HELP: Record<ScorecardMeasure, string> = {
  attendance: 'Days they came in, out of their working days.',
  onTime: 'Days they were on time, out of the days they came in.',
  tasks: 'One-time tasks finished by the deadline, out of those finished or past it.',
  checklist: 'Checklist items ticked on time, out of those due.',
  hours: 'How far short of their own shift they worked.',
};

/** One plain sentence under a number: what it counts, and what good looks like. */
export function scorecardMeaning(m: ScorecardMeasure, n: Pick<ScorecardNumber, 'part' | 'whole' | 'percent'>, levels: ScorecardLevels, flexible = false): string {
  if (n.percent === null) {
    return flexible && m !== 'tasks' && m !== 'checklist' ? 'No fixed hours, so this is not measured.'
      : m === 'tasks' ? 'No task has been finished or passed its deadline yet.' : m === 'checklist' ? 'No checklist has been due yet.' : 'No finished working day yet.';
  }
  const good = m === 'hours' ? `Good is at most ${levels.hours.good}% short.` : `Good is ${levels[m].good}% or more.`;
  const what = {
    attendance: `Came in on ${n.part} of ${plural(n.whole, 'working day', 'working days')}.`,
    onTime: `On time on ${n.part} of the ${plural(n.whole, 'day', 'days')} they came in.`,
    tasks: `${n.part} of ${plural(n.whole, 'task', 'tasks')} finished by the deadline.`,
    checklist: `${n.part} of ${plural(n.whole, 'item', 'items')} ticked on time.`,
    hours: `Worked ${Math.round(n.part / 60)} of the ${Math.round(n.whole / 60)} hours in their shifts.`,
  }[m];
  return `${what} ${good}`;
}
