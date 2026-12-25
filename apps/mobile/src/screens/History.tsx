import { useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import {
  addDays, formatDateShort, formatDateTimeIst, formatDuration, formatPercent, formatTimeIst, istDate,
} from '@arna/business-logic';
import { attendanceHeatmap, loadMyInsights, type HeatDay, type HeatState } from '@arna/services';
import { Header } from '../components/Header';
import { Badge, Card, ErrorBanner, Icon, Loading, Page, ProgressBar, SectionTitle, StatTile, Title, colors, mono } from '../components/ui';
import { CorrectionForm } from './CorrectionForm';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync, useReloadOnFocus } from '../useAsync';

const REQUEST = { pending: { text: 'Waiting for manager', tone: 'warn' }, approved: { text: 'Approved', tone: 'ok' }, rejected: { text: 'Rejected', tone: 'bad' } } as const;

/** Employee: this month's summary, a 12-week heat map and correction requests [SOW 3.4, 3.5]. */
export default function History() {
  const services = useServices();
  const { attendance } = services;
  const today = istDate();
  const { data, error, loading, reload } = useAsync(() => attendance.listMine({ from: addDays(today, -84) }));
  const requests = useAsync(() => attendance.listMyCorrections());
  const month = useAsync(() => loadMyInsights(services, { from: `${today.slice(0, 7)}-01`, to: today }));
  const reloadAll = () => { void reload(); void requests.reload(); void month.reload(); };
  useReloadOnFocus(reload);
  const [form, setForm] = useState(false);
  const done = () => { setForm(false); reloadAll(); };
  const m = month.data?.perEmployee[0];
  const recent = (requests.data ?? []).slice(0, 3);

  return (
    <Page header={<Header />} refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={reloadAll} />}>
      <Title>My attendance</Title>

      {m && m.scheduledDays + m.extraDays > 0 ? (
        <Card>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>This month</Text>
            <Text style={{ color: colors.muted }}>{m.presentDays} of {m.scheduledDays} days</Text>
          </View>
          <View style={{ height: 10 }} />
          <ProgressBar done={m.presentDays} total={m.scheduledDays} label="Attendance this month" />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
            <StatTile value={formatPercent(m.punctualityRate)} label="On time" tone={m.punctualityRate !== null && m.punctualityRate < 0.8 ? 'warn' : 'ok'} />
            <StatTile value={m.absentDays} label="Missed days" tone={m.absentDays > 0 ? 'bad' : 'neutral'} />
            <StatTile value={m.presentDays + m.extraDays > 0 ? formatDuration(m.avgMinutesPerPresentDay).replace(' min', 'm').replace(' h', 'h') : '–'} label="Average day" tone="info" />
          </View>
        </Card>
      ) : null}

      {form ? <CorrectionForm onDone={done} onCancel={() => setForm(false)} /> : (
        <Pressable accessibilityRole="button" onPress={() => setForm(true)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 20, backgroundColor: colors.primarySoft, marginBottom: 12 }}>
          <Icon name="create-outline" color={colors.onPrimarySoft} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', color: colors.onPrimarySoft }}>Forgot to check in or out?</Text>
            <Text style={{ color: colors.onPrimarySoft, marginTop: 2 }}>Send the right time to your manager</Text>
          </View>
          <Icon name="chevron-forward" color={colors.onPrimarySoft} />
        </Pressable>
      )}

      {recent.length > 0 ? (
        <>
          <SectionTitle>My requests</SectionTitle>
          {recent.map((c) => (
            <Card key={c.id}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <Text style={{ color: colors.ink, fontWeight: '600', flex: 1 }}>
                  {c.requestedEventType === 'check_in' ? 'Check-in' : 'Check-out'} at <Text style={{ fontFamily: mono }}>{formatDateTimeIst(c.requestedTime)}</Text>
                </Text>
                <Badge text={REQUEST[c.status].text} tone={REQUEST[c.status].tone} />
              </View>
              {c.decisionNote ? <Text style={{ color: colors.muted, marginTop: 6 }}>Manager: “{c.decisionNote}”</Text> : null}
            </Card>
          ))}
        </>
      ) : null}

      <SectionTitle>Last 12 weeks</SectionTitle>
      <ErrorBanner message={error ? errorMessage(error) : null} onRetry={reloadAll} />
      {loading && !data ? <Loading /> : <Heatmap weeks={attendanceHeatmap(data ?? [], today, 12)} />}
    </Page>
  );
}

/** One square per day, one column per week (Monday at the top), like a contribution graph. */
function Heatmap({ weeks }: Readonly<{ weeks: HeatDay[][] }>) {
  const all = weeks.flat();
  const count = (state: HeatState) => all.filter((d) => d.state === state).length;
  const [picked, setPicked] = useState<HeatDay | null>(null);
  const describe = (d: HeatDay) => {
    if (!d.checkedInAt) return `${formatDateShort(d.date)}: no check-in`;
    return `${formatDateShort(d.date)}: ${d.state === 'late' ? 'late' : 'on time'}, checked in ${formatTimeIst(d.checkedInAt)}`;
  };
  const fill: Record<HeatState, string> = { came: colors.ok, late: colors.warn, none: colors.subtle, future: 'transparent' };
  return (
    <Card>
      <View accessibilityLabel={`Last ${weeks.length} weeks: on time ${count('came')} days, late ${count('late')} days`} style={{ flexDirection: 'row', gap: 4 }}>
        {weeks.map((week) => (
          <View key={week[0]!.date} style={{ flex: 1, gap: 4 }}>
            {week.map((d) => (
              <Pressable key={d.date} accessibilityRole="button" accessibilityLabel={describe(d)} disabled={d.state === 'future'}
                onPress={() => setPicked(d)}
                style={{ aspectRatio: 1, borderRadius: 4, backgroundColor: fill[d.state], borderWidth: picked?.date === d.date ? 2 : 0, borderColor: colors.ink }} />
            ))}
          </View>
        ))}
      </View>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.ink, marginTop: 10 }}>{picked ? describe(picked) : 'Tap a square to see that day.'}</Text>
      <View style={{ flexDirection: 'row', gap: 14, marginTop: 10 }}>
        {([['came', 'On time'], ['late', 'Late'], ['none', 'No check-in']] as const).map(([state, label]) => (
          <View key={state} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: fill[state] }} />
            <Text style={{ color: colors.muted, fontSize: 12 }}>{label}</Text>
          </View>
        ))}
      </View>
    </Card>
  );
}
