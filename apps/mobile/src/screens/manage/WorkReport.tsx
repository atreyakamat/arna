import { useState } from 'react';
import { Share, Text, View } from 'react-native';
import { addDays, formatTimeIst, istDate } from '@arna/business-logic';
import {
  dailyReportText, describeRecurrence, monthlyReportText, taskLogText, tickedText, WORK_DAY_STATUS_LABEL,
  type DailyReportRow, type TaskLogRow, type WorkDayStatus,
} from '@arna/validation';
import { DateField } from '../../components/DateField';
import { Badge, Button, Card, Empty, ErrorBanner, Grid, Loading, SectionTitle, Segmented, StatCard, colors, type Tone } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { FlagReport } from './FlagReport';
import { useAsync } from '../../useAsync';

const TONE: Record<WorkDayStatus, Tone> = {
  complete: 'ok', partial: 'warn', not_done: 'bad', absent: 'bad', not_in_yet: 'warn', no_duties: 'neutral', off: 'neutral', leave: 'info', holiday: 'info',
};
const monthName = (m: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${m}-01T00:00:00Z`));
const shiftMonth = (m: string, by: number) => {
  const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};

/** Daily and monthly work reports for Admin and Super User, with Share as text (WhatsApp, mail). */
export function WorkReport() {
  const [view, setView] = useState<'daily' | 'flags' | 'monthly'>('daily');
  return (
    <>
      <Segmented value={view} onChange={setView} options={[{ value: 'daily', label: 'Daily' }, { value: 'flags', label: 'Flags' }, { value: 'monthly', label: 'Monthly' }]} />
      {view === 'daily' ? <Daily /> : view === 'flags' ? <FlagReport /> : <Monthly />}
    </>
  );
}

function Daily() {
  const { reports } = useServices();
  const today = istDate();
  const [date, setDate] = useState(today);
  const q = useAsync(() => reports.daily(date), [date]);
  const times = useAsync(() => reports.taskLog(date, date), [date]);
  return (
    <>
      <DateField label="Day" value={date} max={today} min={addDays(today, -366)} onChange={(v) => v && setDate(v)} />
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
        <View style={{ flex: 1 }}><Button title="Day before" variant="secondary" icon="chevron-back" onPress={() => setDate(addDays(date, -1))} /></View>
        <View style={{ flex: 1 }}><Button title="Day after" variant="secondary" icon="chevron-forward" disabled={date >= today} onPress={() => setDate(addDays(date, 1))} /></View>
      </View>
      {date === today ? <Text style={{ color: colors.muted, marginBottom: 8 }}>Today so far.</Text> : null}
      <ErrorBanner message={q.error ? errorMessage(q.error) : null} />
      {q.loading && !q.data ? <Loading /> : null}
      {q.data?.length === 0 ? <Empty title="No employees yet" /> : null}
      {q.data && q.data.length > 0 ? (
        <>
          <Button title="Share report" variant="secondary" icon="share-outline" onPress={() => void Share.share({ message: dailyReportText(date, q.data!) })} />
          <View style={{ height: 12 }} />
          {times.data && times.data.length > 0 ? (
            <>
              <Button title="Share task times" variant="secondary" icon="time-outline" onPress={() => void Share.share({ message: taskLogText(`Task times ${date}`, times.data!) })} />
              <View style={{ height: 12 }} />
            </>
          ) : null}
          <ErrorBanner message={times.error ? errorMessage(times.error) : null} />
          {q.data.map((r) => <DayCard key={r.employeeId} r={r} live={date === today && !r.lastOut} tasks={(times.data ?? []).filter((t) => t.employeeId === r.employeeId)} />)}
        </>
      ) : null}
    </>
  );
}

/** `live`: their day is still running, so an unticked task is not missed yet and is not shown in red. */
function DayCard({ r, tasks, live }: { r: DailyReportRow; tasks: TaskLogRow[]; live: boolean }) {
  const open = live ? colors.muted : colors.danger;
  return (
    <Card>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16, flex: 1 }}>{r.fullName}</Text>
        <Badge text={WORK_DAY_STATUS_LABEL[r.status]} tone={live && r.status === 'not_done' ? 'warn' : TONE[r.status]} />
      </View>
      {r.firstIn ? (
        <Text style={{ color: colors.muted, marginTop: 4 }}>
          In {formatTimeIst(r.firstIn)}{r.isLate ? ' (late)' : ''} · Out {r.lastOut ? formatTimeIst(r.lastOut) : '–'}
        </Text>
      ) : null}
      {r.checklistDue + r.tasksDue > 0 ? (
        <Text style={{ color: colors.ink, marginTop: 4 }}>
          {r.checklistDue > 0 ? `Duties ${r.checklistDone}/${r.checklistDue}` : ''}
          {r.checklistDue > 0 && r.tasksDue > 0 ? ' · ' : ''}
          {r.tasksDue > 0 ? `Tasks ${r.tasksDone}/${r.tasksDue}` : ''}
          {r.checklistDoneLate > 0 ? ` · ${r.checklistDoneLate} ticked later` : ''}
        </Text>
      ) : null}
      {tasks.map((t) => (
        <Text key={t.id} style={{ color: t.completedAt ? colors.ink : open, marginTop: 4 }}>{t.title}: {live && !t.completedAt ? 'Not yet' : tickedText(t)}</Text>
      ))}
      {tasks.length === 0 && r.missed.length > 0 ? <Text style={{ color: open, marginTop: 4 }}>{live ? 'Not done yet' : 'Not done'}: {r.missed.join(', ')}</Text> : null}
      {r.checkoutNote ? <Text style={{ color: colors.muted, marginTop: 4, fontStyle: 'italic' }}>“{r.checkoutNote}”</Text> : null}
    </Card>
  );
}

function Monthly() {
  const { reports } = useServices();
  const thisMonth = istDate().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const q = useAsync(async () => {
    const [rows, duties, tasks] = await Promise.all([reports.monthly(month), reports.checklistBreakdown(month), reports.tasks(month)]);
    return { rows, duties, tasks };
  }, [month]);
  const earliest = shiftMonth(thisMonth, -12);
  const shareTimes = async () => {
    const last = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).toISOString().slice(0, 10);
    const rows = await reports.taskLog(`${month}-01`, month === thisMonth ? istDate() : last);
    await Share.share({ message: taskLogText(`Task times ${monthName(month)}`, rows) });
  };
  const [timesError, setTimesError] = useState<string | null>(null);
  const sum = (k: 'checklistDue' | 'checklistDone' | 'checklistMissed' | 'tasksGiven' | 'followUpsGiven' | 'doneLate' | 'stillOpen') =>
    (q.data?.rows ?? []).reduce((n, r) => n + r[k], 0);
  const short = (q.data?.duties ?? []).filter((d) => d.missed > 0);
  const lateTasks = (q.data?.tasks ?? []).filter((t) => t.onTime === false);
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <View style={{ flex: 1 }}><Button title="Earlier" variant="secondary" icon="chevron-back" disabled={month <= earliest} onPress={() => setMonth(shiftMonth(month, -1))} /></View>
        <Text style={{ fontWeight: '700', color: colors.ink, flex: 1.2, textAlign: 'center' }} accessibilityRole="header">{monthName(month)}</Text>
        <View style={{ flex: 1 }}><Button title="Later" variant="secondary" icon="chevron-forward" disabled={month >= thisMonth} onPress={() => setMonth(shiftMonth(month, 1))} /></View>
      </View>
      <ErrorBanner message={q.error ? errorMessage(q.error) : null} />
      {q.loading && !q.data ? <Loading /> : null}
      {q.data ? (
        <>
          <Grid>
            <StatCard label="Duties done" value={`${sum('checklistDone')}/${sum('checklistDue')}`} caption="Ticked on the day" tone="info" />
            <StatCard label="Duties missed" value={sum('checklistMissed')} caption="Never ticked" tone={sum('checklistMissed') > 0 ? 'bad' : 'ok'} />
          </Grid>
          <Grid>
            <StatCard label="One-time tasks" value={sum('tasksGiven')} caption={`${sum('followUpsGiven')} follow-ups`} />
            <StatCard label="Tasks late or open" value={sum('doneLate') + sum('stillOpen')} caption={`${sum('doneLate')} late, ${sum('stillOpen')} open`} tone={sum('doneLate') > 0 ? 'warn' : 'neutral'} />
          </Grid>
          <Button title="Share report" variant="secondary" icon="share-outline"
            onPress={() => void Share.share({ message: monthlyReportText(month, q.data!.rows, q.data!.duties, q.data!.tasks) })} />
          <View style={{ height: 8 }} />
          <Button title="Share task times" variant="secondary" icon="time-outline" onPress={() => { setTimesError(null); shareTimes().catch((e) => setTimesError(errorMessage(e))); }} />
          <ErrorBanner message={timesError} />
          <SectionTitle>Per person</SectionTitle>
          {q.data.rows.map((r) => (
            <Card key={r.employeeId}>
              <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>{r.fullName}</Text>
              <Text style={{ color: colors.muted, marginTop: 4 }}>Came in {r.presentDays} of {r.workingDays} days, late on {r.lateDays}. Finished everything on {r.completeDays}.</Text>
              <Text style={{ color: colors.ink, marginTop: 4 }}>Ticked {r.checklistDone} of {r.checklistDue} checklist items, missed {r.checklistMissed}</Text>
              <Text style={{ color: colors.ink, marginTop: 2 }}>
                Tasks {r.tasksGiven}, follow-ups {r.followUpsGiven}: on time {r.doneOnTime}, late {r.doneLate}, open {r.stillOpen}
                {r.awaitingApproval > 0 ? `, ${r.awaitingApproval} to approve` : ''}
              </Text>
            </Card>
          ))}
          <SectionTitle>Who fell short</SectionTitle>
          {short.length + lateTasks.length === 0 ? <Empty title="Nobody fell short" hint="Every duty and task was done on time." /> : (
            <Card>
              {short.map((d) => (
                <Text key={`${d.employeeId}${d.itemId}`} style={{ color: colors.ink, paddingVertical: 6 }}>
                  <Text style={{ fontWeight: '700' }}>{d.fullName}</Text>: {d.title} ({describeRecurrence(d.recurrence)}) missed {d.missed} of {d.due}
                </Text>
              ))}
              {lateTasks.map((t) => (
                <Text key={t.id} style={{ color: colors.ink, paddingVertical: 6 }}>
                  <Text style={{ fontWeight: '700' }}>{t.fullName}</Text>: {t.title} done late
                </Text>
              ))}
            </Card>
          )}
        </>
      ) : null}
    </>
  );
}
