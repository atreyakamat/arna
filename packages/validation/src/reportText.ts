import {
  describeRecurrence, WORK_DAY_STATUS_LABEL,
  type ChecklistBreakdownRow, type DailyReportRow, type MonthlyReportRow, type MonthlyTaskRow, type TaskLogRow,
} from './domain';

const timeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const monthFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const t = (iso: string | null) => (iso ? timeFmt.format(new Date(iso)) : '-');

/** The daily work report as plain text, for sharing from the phone (WhatsApp, mail). */
export function dailyReportText(date: string, rows: DailyReportRow[]): string {
  const lines = [`Arna daily work report, ${dayFmt.format(new Date(`${date}T00:00:00Z`))}`, ''];
  for (const r of rows) {
    lines.push(`${r.fullName}: ${WORK_DAY_STATUS_LABEL[r.status]}`);
    if (r.firstIn) lines.push(`  In ${t(r.firstIn)}${r.isLate ? ' (late)' : ''}, out ${t(r.lastOut)}${r.sentLater ? ' (sent later from the phone, no signal)' : ''}`);
    if (r.checklistDue > 0) lines.push(`  Duties ${r.checklistDone}/${r.checklistDue}${r.checklistDoneLate ? `, ${r.checklistDoneLate} ticked later` : ''}`);
    if (r.tasksDue > 0) lines.push(`  Tasks ${r.tasksDone}/${r.tasksDue}`);
    if (r.missed.length > 0) lines.push(`  Not done: ${r.missed.join(', ')}`);
  }
  return lines.join('\n');
}

/** The monthly work report as plain text: per person, then who fell short on which duty or task. */
export function monthlyReportText(month: string, rows: MonthlyReportRow[], duties: ChecklistBreakdownRow[], tasks: MonthlyTaskRow[]): string {
  const lines = [`Arna monthly work report, ${monthFmt.format(new Date(`${month.slice(0, 7)}-01T00:00:00Z`))}`, ''];
  for (const r of rows) {
    lines.push(
      `${r.fullName}: present ${r.presentDays}/${r.workingDays} days, late ${r.lateDays}, all done ${r.completeDays} days`,
      `  Duties done ${r.checklistDone}/${r.checklistDue}, missed ${r.checklistMissed}; one-time tasks ${r.tasksGiven}, follow-ups ${r.followUpsGiven}, done on time ${r.doneOnTime}, late ${r.doneLate}, open ${r.stillOpen}`,
    );
  }
  const short = duties.filter((d) => d.missed > 0);
  const lateTasks = tasks.filter((x) => x.onTime === false);
  if (short.length + lateTasks.length > 0) {
    lines.push('', 'Who fell short:');
    for (const d of short) lines.push(`- ${d.fullName}: ${d.title} (${describeRecurrence(d.recurrence)}) missed ${d.missed} of ${d.due}`);
    for (const x of lateTasks) lines.push(`- ${x.fullName}: ${x.title} done late`);
  }
  return lines.join('\n');
}

const istTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
const istDayOf = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
const shortDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const dayName = (d: string) => shortDay.format(new Date(`${d}T00:00:00Z`));
export const TASK_LOG_KIND_LABEL: Record<TaskLogRow['kind'], string> = { daily: 'Daily', monthly: 'Monthly', as_required: 'As required', one_time: 'One-time' };

/** "5:42 pm", with the day added when it was ticked on a later day than the task's own; "Not done" otherwise. */
export function tickedText(r: Pick<TaskLogRow, 'date' | 'completedAt'>): string {
  if (!r.completedAt) return 'Not done';
  const at = new Date(r.completedAt);
  const on = istDayOf.format(at);
  return on === r.date ? istTime.format(at) : `${istTime.format(at)} on ${dayName(on)}`;
}

/** Task times as plain text (to share): by person, then by day. */
export function taskLogText(title: string, rows: TaskLogRow[]): string {
  const out = [title];
  let person = '';
  let day = '';
  for (const r of rows) {
    if (r.employeeId !== person) { person = r.employeeId; day = ''; out.push('', r.fullName); }
    if (r.date !== day) { day = r.date; out.push(dayName(day)); }
    out.push(`- ${r.title}: ${tickedText(r)}`);
  }
  return out.join('\n');
}

/** Task times as a spreadsheet. A leading = + - @ is quoted so a task title is never run as a formula. */
export function taskLogCsv(rows: TaskLogRow[]): string {
  const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  return [['Person', 'Date', 'Task', 'Type', 'Ticked at'], ...rows.map((r) => [r.fullName, r.date, r.title, TASK_LOG_KIND_LABEL[r.kind], tickedText(r)])]
    .map((line) => line.map(cell).join(',')).join('\r\n');
}
