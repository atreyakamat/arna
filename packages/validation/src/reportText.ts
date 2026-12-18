import {
  describeRecurrence, WORK_DAY_STATUS_LABEL,
  type ChecklistBreakdownRow, type DailyReportRow, type MonthlyReportRow, type MonthlyTaskRow,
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
