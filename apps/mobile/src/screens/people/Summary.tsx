import { useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { addDays, formatDateShort, formatDuration, formatPercent, formatTimeIst, istDate, weekdayLetter, type StatementCode } from '@arna/business-logic';
import { FLAG_LABEL, loadEmployeeSummary } from '@arna/services';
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
  const { id = '', month: asked } = useLocalSearchParams<{ id: string; month?: string }>();
  const services = useServices();
  const router = useRouter();
  const thisMonth = `${istDate().slice(0, 7)}-01`;
  const [month, setMonth] = useState(asked && /^\d{4}-\d{2}$/.test(asked) ? `${asked}-01` : thisMonth);
  const [day, setDay] = useState(''); // '' = the whole month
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

  const { person, summary: s, strip, trend, leave, flagged, openDays } = data;
  const flagDays = new Set([...flagged.map((f) => f.event.istDate), ...openDays]);
  const picked = flagDays.has(day) ? day : '';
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
            <Pressable
              key={d.date} accessible disabled={!flagDays.has(d.date)} onPress={() => setDay(picked === d.date ? '' : d.date)} accessibilityLabel={`${Number(d.date.slice(8))}: ${CODE_LABEL[d.code]}${flagDays.has(d.date) ? ', flagged. Show flags' : ''}`}
              style={{ width: 40, paddingVertical: 4, borderRadius: 8, alignItems: 'center', backgroundColor: d.code === '' ? colors.bg : colors.subtle, borderWidth: 1, borderColor: flagDays.has(d.date) ? colors.warn : d.code === 'A' || d.code === 'L' ? colors.danger : 'transparent' }}
            >
              <Text style={{ fontSize: 10, color: colors.muted }}>{weekdayLetter(d.date)} {Number(d.date.slice(8))}</Text>
              <Text style={{ fontSize: 13, fontWeight: '700', color: d.code === '' ? colors.muted : CODE_TONE[d.code] === 'bad' ? colors.danger : CODE_TONE[d.code] === 'warn' ? colors.warn : colors.ink }}>{d.code || '·'}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 10 }}>P present · WO weekly off · HD half day · A absent · CL casual · SL sick · L leave without pay · H holiday. Outlined days have flags: tap one to see only that day.</Text>
      </Card>

      <SectionTitle>Flags</SectionTitle>
      <Card>
        {picked ? <Button title={`Showing ${formatDateShort(picked)}. Show the whole month`} variant="ghost" onPress={() => setDay('')} /> : null}
        {flagDays.size === 0 ? <Text style={{ color: colors.muted }}>Nothing flagged this month.</Text> : null}
        {openDays.filter((d) => !picked || d === picked).map((d) => <InfoLine key={`open-${d}`} label={formatDateShort(d)} value="Never checked out" />)}
        {flagged.filter((f) => !picked || f.event.istDate === picked).map((f) => (
          <View key={f.event.id} style={{ paddingVertical: 6 }}>
            <Text style={{ color: colors.ink }}>{formatDateShort(f.event.istDate)} · {f.event.eventType === 'check_in' ? 'In' : 'Out'} {formatTimeIst(f.event.occurredAt)}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
              {f.flags.map((k) => <Badge key={k} text={FLAG_LABEL[k]} tone="warn" icon={null} />)}
              {f.notCounted ? <Badge text="Not counted" tone="bad" icon={null} /> : null}
            </View>
            {f.notDone.length > 0 ? <Text style={{ color: colors.muted, marginTop: 2 }}>Not done: {f.notDone.join(', ')}</Text> : null}
          </View>
        ))}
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

      <Button title="Edit details" variant="secondary" icon="create-outline" onPress={() => router.push({ pathname: '/people/person', params: { id } })} />
    </Page>
  );
}
