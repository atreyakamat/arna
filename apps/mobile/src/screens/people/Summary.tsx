import { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { addDays, formatDuration, formatPercent, istDate, weekdayLetter, type StatementCode } from '@arna/business-logic';
import { loadEmployeeSummary } from '@arna/services';
import { Avatar, Badge, Button, Card, ErrorBanner, InfoLine, Loading, Page, SectionTitle, StatTile, Title, colors, type Tone } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync } from '../../useAsync';

const CODE_TONE: Record<StatementCode, Tone> = { P: 'ok', WO: 'neutral', HD: 'warn', A: 'bad', CL: 'info', SL: 'info', L: 'bad', H: 'neutral', '': 'neutral' };
const CODE_LABEL: Record<StatementCode, string> = {
  P: 'Present', WO: 'Weekly off', HD: 'Half day', A: 'Absent', CL: 'Casual leave', SL: 'Sick leave', L: 'Leave without pay', H: 'Public holiday', '': 'Not employed, or not yet',
};
const monthName = (m: string) => new Date(`${m.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const prev = (m: string) => `${addDays(m, -1).slice(0, 7)}-01`;
const next = (m: string) => `${addDays(`${m.slice(0, 8)}28`, 4).slice(0, 7)}-01`;

/**
 * One person's month for an Admin or Super User: the numbers on the statement, day by day, hours and lateness,
 * checklists and tasks, leave left, and the last months. Pull down to refresh; it does not poll, because it reads
 * several months at once and a cheap phone should not do that every half minute.
 */
export default function Summary() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const services = useServices();
  const router = useRouter();
  const thisMonth = `${istDate().slice(0, 7)}-01`;
  const [month, setMonth] = useState(thisMonth);
  const { data, error, loading, reload } = useAsync(() => loadEmployeeSummary(services, { employeeId: id, month }), [id, month]);

  const header = (
    <>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
        <View style={{ flex: 1 }}><Button title="Earlier" variant="secondary" icon="chevron-back" onPress={() => setMonth(prev(month))} /></View>
        <View style={{ flex: 1 }}><Button title="Later" variant="secondary" icon="chevron-forward" disabled={month >= thisMonth} onPress={() => setMonth(next(month))} /></View>
      </View>
    </>
  );

  if (loading && !data) return <Page><Title>Month summary</Title><Loading /></Page>;
  if (!data) return <Page><Title>Month summary</Title><ErrorBanner message={error ? errorMessage(error) : 'Nothing to show.'} />{header}</Page>;

  const { person, summary: s, strip, trend, leave } = data;
  const t = s.totals;

  return (
    <Page refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 4 }}>
        <Avatar name={person.fullName} seed={person.employeeId} size={48} />
        <View style={{ flex: 1 }}>
          <Title>{person.fullName}</Title>
          <Text style={{ color: colors.muted }}>{[person.jobTitle, person.workplaceName].filter(Boolean).join(' · ') || 'No job title yet'}</Text>
        </View>
      </View>
      {person.employmentStatus !== 'working' ? <Badge text={person.employmentStatus === 'left' ? 'Left' : 'On leave'} tone="warn" icon={null} /> : null}
      <Text style={{ fontWeight: '700', color: colors.ink, marginVertical: 8 }}>{monthName(month)}</Text>
      {header}
      <ErrorBanner message={error ? errorMessage(error) : null} />

      {s.flags.length > 0 ? (
        <View accessibilityRole="alert" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          {s.flags.map((f) => <Badge key={f} text={f} tone="warn" icon={null} />)}
        </View>
      ) : null}

      {s.flexible ? <Badge text="Flexible hours" tone="info" icon={null} /> : null}
      {s.flexible ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginVertical: 12 }}>
          <StatTile value={n(t.presentDays)} label="Days worked" tone="ok" />
          <StatTile value={s.stats ? formatDuration(s.stats.workedMinutes) : '–'} label="Hours worked" />
          <StatTile value={s.stats ? formatDuration(s.stats.avgMinutesPerPresentDay) : '–'} label="Average per day" />
          <StatTile value={n(t.leavesCL + t.leavesSL + s.unpaidLeaveDays)} label="Leave taken" />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
          <StatTile value={n(t.presentDays)} label="Present days" tone="ok" />
          <StatTile value={n(t.absentLeaves)} label="Absent" tone={t.absentLeaves > 0 ? 'bad' : 'neutral'} />
          <StatTile value={s.halfDays} label="Half days" tone={s.halfDays > 0 ? 'warn' : 'neutral'} />
          <StatTile value={n(t.workingDaysConsidered)} label={`Working days of ${t.totalDays}`} />
          <StatTile value={formatPercent(s.stats?.attendanceRate ?? null)} label="Attendance rate" />
          <StatTile value={formatPercent(s.stats?.punctualityRate ?? null)} label="On time" />
        </View>
      )}

      <SectionTitle>Day by day</SectionTitle>
      <Card>
        <View accessibilityLabel="Day by day" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {strip.map((d) => (
            <View
              key={d.date} accessible accessibilityLabel={`${Number(d.date.slice(8))}: ${CODE_LABEL[d.code]}`}
              style={{ width: 40, paddingVertical: 4, borderRadius: 8, alignItems: 'center', backgroundColor: d.code === '' ? colors.bg : colors.subtle, borderWidth: 1, borderColor: d.code === 'A' || d.code === 'L' ? colors.danger : 'transparent' }}
            >
              <Text style={{ fontSize: 10, color: colors.muted }}>{weekdayLetter(d.date)} {Number(d.date.slice(8))}</Text>
              <Text style={{ fontSize: 13, fontWeight: '700', color: d.code === '' ? colors.muted : CODE_TONE[d.code] === 'bad' ? colors.danger : CODE_TONE[d.code] === 'warn' ? colors.warn : colors.ink }}>{d.code || '·'}</Text>
            </View>
          ))}
        </View>
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 10 }}>P present · WO weekly off · HD half day · A absent · CL casual · SL sick · L leave without pay · H holiday</Text>
      </Card>

      <SectionTitle>Hours and lateness</SectionTitle>
      <Card>
        {s.stats ? (
          <>
            <InfoLine label="Hours worked" value={formatDuration(s.stats.workedMinutes)} />
            <InfoLine label="Average per day" value={formatDuration(s.stats.avgMinutesPerPresentDay)} />
            {s.flexible ? null : <InfoLine label="Late arrivals" value={String(s.stats.lateDays)} />}
            <InfoLine label="Location exceptions" value={String(s.stats.exceptionDays)} />
          </>
        ) : <Text style={{ color: colors.muted }}>Nothing yet for a month that has not started.</Text>}
      </Card>

      <SectionTitle>Work</SectionTitle>
      <Card>
        {s.report ? (
          <>
            <InfoLine label="Checklist done" value={s.report.checklistDue > 0 ? `${s.report.checklistDone} of ${s.report.checklistDue} (${formatPercent(s.checklistShare)})` : 'Nothing due'} />
            <InfoLine label="Checklist missed" value={String(s.report.checklistMissed)} />
            <InfoLine label="Tasks given" value={String(s.report.tasksGiven)} />
            <InfoLine label="Done on time / late" value={`${s.report.doneOnTime} / ${s.report.doneLate}`} />
            <InfoLine label="Still open" value={String(s.report.stillOpen)} />
          </>
        ) : <Text style={{ color: colors.muted }}>No checklist or task figures for this month.</Text>}
      </Card>

      <SectionTitle>Leave</SectionTitle>
      <Card>
        <InfoLine label="Unpaid leave this month" value={String(s.unpaidLeaveDays)} />
        <InfoLine label="Casual / sick this month" value={`${t.leavesCL} / ${t.leavesSL}`} />
        {leave.map((b) => <InfoLine key={b.leaveType} label={b.leaveType === 'any' ? 'Left this year' : `${b.leaveType === 'casual' ? 'Casual' : 'Sick'} left this year`} value={`${n(b.remaining)} of ${n(b.allowance)}`} />)}
      </Card>

      <SectionTitle>Last months</SectionTitle>
      <Card>
        {trend.length === 0 ? <Text style={{ color: colors.muted }}>No earlier months yet.</Text> : trend.map((x) => (
          <InfoLine key={x.month} label={monthName(x.month)} value={`${n(x.presentDays)} present${x.absentDays > 0 ? `, ${n(x.absentDays)} absent` : ''}`} />
        ))}
      </Card>

      <Button title="Edit details" variant="secondary" icon="create-outline" onPress={() => router.push({ pathname: '/more/person', params: { id } })} />
    </Page>
  );
}
