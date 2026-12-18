import { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { formatDateShort, formatDuration, formatPercent, insightPresets, istDate, needsAttention, type EmployeeStats } from '@arna/business-logic';
import { loadInsights } from '@arna/services';
import { Header } from '../../components/Header';
import { Card, Chip, ChipRow, Empty, ErrorBanner, Grid, Loading, Page, ProgressBar, SectionTitle, Segmented, StatCard, Title, colors, mono } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync } from '../../useAsync';
import { WorkReport } from './WorkReport';

type Sort = 'attendance' | 'late' | 'name';
const hours = (min: number) => formatDuration(min).replace(' min', 'm').replace(' h', 'h');

/** Reports tab: the daily/monthly work report (default) and attendance analytics. */
export default function Reports() {
  const [kind, setKind] = useState<'work' | 'attendance'>('work');
  if (kind === 'attendance') return <AttendanceReports onSwitch={() => setKind('work')} />;
  return (
    <Page header={<Header />}>
      <Title overline="Admin and Super User only">Reports</Title>
      <Segmented value={kind} onChange={setKind} options={[{ value: 'work', label: 'Work done' }, { value: 'attendance', label: 'Attendance' }]} />
      <WorkReport />
    </Page>
  );
}

/** Attendance analytics on the phone: the same numbers and filters as the web Dashboard [SOW 3.5, 6]. */
function AttendanceReports({ onSwitch }: { onSwitch: () => void }) {
  const services = useServices();
  const today = istDate();
  const presets = insightPresets(today);
  const [range, setRange] = useState(presets[1]!);
  const [employeeId, setEmployeeId] = useState<string>('');
  const [workplaceId, setWorkplaceId] = useState<string>('');
  const [sort, setSort] = useState<Sort>('attendance');

  const lists = useAsync(async () => {
    const [people, places] = await Promise.all([services.employees.list(), services.workplaces.list()]);
    return { people: people.filter((p) => p.role === 'employee'), places: places.filter((w) => w.isActive) };
  });
  const q = useAsync(
    () => loadInsights(services, { from: range.from, to: range.to, employeeId: employeeId || undefined, workplaceId: workplaceId || undefined }),
    [range.id, employeeId, workplaceId],
  );
  const t = q.data?.totals;
  const rows = [...(q.data?.perEmployee ?? [])].sort(SORTS[sort]);
  const attention = needsAttention(q.data?.perEmployee ?? []);
  const maxScheduled = Math.max(1, ...(q.data?.series ?? []).map((d) => d.scheduled));

  return (
    <Page header={<Header />} refreshControl={<RefreshControl refreshing={q.loading && !!q.data} onRefresh={() => void q.reload()} />}>
      <Title overline={`${formatDateShort(range.from)} – ${formatDateShort(range.to)}`}>Reports</Title>
      <Segmented value="attendance" onChange={(v) => { if (v === 'work') onSwitch(); }} options={[{ value: 'work', label: 'Work done' }, { value: 'attendance', label: 'Attendance' }]} />
      <ChipRow>
        {presets.map((p) => <Chip key={p.id} label={p.label} selected={range.id === p.id} onPress={() => setRange(p)} />)}
      </ChipRow>
      {lists.data && lists.data.people.length > 1 ? (
        <ChipRow>
          <Chip label="Everyone" selected={!employeeId} onPress={() => setEmployeeId('')} />
          {lists.data.people.map((p) => <Chip key={p.id} label={p.fullName} selected={employeeId === p.id} onPress={() => setEmployeeId(p.id)} />)}
        </ChipRow>
      ) : null}
      {lists.data && lists.data.places.length > 1 ? (
        <ChipRow>
          <Chip label="All workplaces" selected={!workplaceId} onPress={() => setWorkplaceId('')} />
          {lists.data.places.map((w) => <Chip key={w.id} label={w.name} selected={workplaceId === w.id} onPress={() => setWorkplaceId(w.id)} />)}
        </ChipRow>
      ) : null}

      <ErrorBanner message={q.error ? errorMessage(q.error) : null} />
      {q.loading && !q.data ? <Loading /> : null}
      {t && q.data ? (
        <>
          <Grid>
            <StatCard label="Attendance" value={formatPercent(t.attendanceRate)} caption={`${t.presentDays} of ${t.scheduledDays} working days`}
              tone={t.attendanceRate === null ? 'neutral' : t.attendanceRate < 0.75 ? 'bad' : 'ok'} />
            <StatCard label="On time" value={formatPercent(t.punctualityRate)} caption="of days present"
              tone={t.punctualityRate === null ? 'neutral' : t.punctualityRate < 0.8 ? 'warn' : 'ok'} />
          </Grid>
          <Grid>
            <StatCard label="Absences" value={t.absentDays} caption="Scheduled, never checked in" tone={t.absentDays > 0 ? 'bad' : 'neutral'} />
            <StatCard label="Late days" value={t.lateDays} caption="After shift start + grace" tone={t.lateDays > 0 ? 'warn' : 'neutral'} />
          </Grid>
          <Grid>
            <StatCard label="Hours worked" value={hours(t.workedMinutes)} caption="Check-in to check-out" tone="info" />
            <StatCard label="GPS not confirmed" value={t.exceptionDays} caption="Days with a location exception" tone={t.exceptionDays > 0 ? 'warn' : 'neutral'} />
          </Grid>

          {q.data.series.length > 1 ? (
            <Card>
              <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 4 }}>Day by day</Text>
              <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 10 }}>Bar height = people scheduled. Green on time, amber late, red absent.</Text>
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 90 }}
                accessible accessibilityLabel={`${t.presentDays} present, ${t.lateDays} late, ${t.absentDays} absent across ${q.data.series.length} days`}>
                {q.data.series.map((d) => {
                  const h = (n: number) => (n / maxScheduled) * 90;
                  return (
                    <View key={d.date} style={{ flex: 1, justifyContent: 'flex-end' }}>
                      <View style={{ height: h(d.absent), backgroundColor: colors.danger, borderTopLeftRadius: 2, borderTopRightRadius: 2 }} />
                      <View style={{ height: h(d.late), backgroundColor: colors.late }} />
                      <View style={{ height: h(Math.max(0, d.present - d.late)), backgroundColor: colors.ok }} />
                      {d.scheduled === 0 ? <View style={{ height: 2, backgroundColor: colors.line }} /> : null}
                    </View>
                  );
                })}
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
                <Text style={{ color: colors.muted, fontSize: 11 }}>{formatDateShort(q.data.series[0]!.date)}</Text>
                <Text style={{ color: colors.muted, fontSize: 11 }}>{formatDateShort(q.data.series[q.data.series.length - 1]!.date)}</Text>
              </View>
            </Card>
          ) : null}

          <SectionTitle>Needs attention</SectionTitle>
          {attention.length === 0 ? <Empty title="Nobody" hint="No absences, repeated late days or location exceptions in this range." /> : null}
          {attention.map((a) => (
            <Card key={a.employeeId}>
              <Text style={{ fontWeight: '700', color: colors.ink }}>{a.name}</Text>
              <Text style={{ color: colors.danger, marginTop: 2 }}>{a.text}</Text>
            </Card>
          ))}

          <SectionTitle>By employee</SectionTitle>
          <ChipRow>
            <Chip label="Lowest attendance" selected={sort === 'attendance'} onPress={() => setSort('attendance')} />
            <Chip label="Most late" selected={sort === 'late'} onPress={() => setSort('late')} />
            <Chip label="Name" selected={sort === 'name'} onPress={() => setSort('name')} />
          </ChipRow>
          {rows.length === 0 ? <Empty title="No one matches these filters" hint="Pick another range or clear a filter." /> : null}
          {rows.map((r) => (
            <Card key={r.employeeId}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
                <Text style={{ fontWeight: '700', color: colors.ink, flex: 1 }}>{r.name}</Text>
                <Text style={{ fontFamily: mono, color: colors.ink }}>{formatPercent(r.attendanceRate)}</Text>
              </View>
              <ProgressBar done={r.presentDays} total={r.scheduledDays} label={`${r.name} attendance`} />
              <Text style={{ color: colors.muted, marginTop: 8, fontSize: 13 }}>
                {r.presentDays}/{r.scheduledDays} days · {r.lateDays} late · {r.absentDays} absent · {hours(r.workedMinutes)}
                {r.extraDays > 0 ? ` · ${r.extraDays} extra day${r.extraDays === 1 ? '' : 's'}` : ''}
              </Text>
            </Card>
          ))}
        </>
      ) : null}
    </Page>
  );
}

const SORTS: Record<Sort, (a: EmployeeStats, b: EmployeeStats) => number> = {
  attendance: (a, b) => (a.attendanceRate ?? 2) - (b.attendanceRate ?? 2) || a.name.localeCompare(b.name),
  late: (a, b) => b.lateDays - a.lateDays || a.name.localeCompare(b.name),
  name: (a, b) => a.name.localeCompare(b.name),
};
