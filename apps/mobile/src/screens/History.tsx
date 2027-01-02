import { useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import {
  addDays, formatDateShort, formatDuration, formatPercent, formatTimeIst, istDate,
} from '@arna/business-logic';
import { attendanceHeatmap, loadMyInsights, type HeatDay, type HeatState } from '@arna/services';
import { Header } from '../components/Header';
import { Button, Card, ErrorBanner, Loading, Page, ProgressBar, SectionTitle, StatTile, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync, useReloadOnFocus } from '../useAsync';

const SHORT = 5;
const LONG = 12;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Employee: this month's summary, and the last weeks as a calendar [SOW 3.5]. */
export default function History() {
  const services = useServices();
  const { attendance } = services;
  const today = istDate();
  const { data, error, loading, reload } = useAsync(() => attendance.listMine({ from: addDays(today, -84) }));
  const month = useAsync(() => loadMyInsights(services, { from: `${today.slice(0, 7)}-01`, to: today }));
  const reloadAll = () => { void reload(); void month.reload(); };
  useReloadOnFocus(reload);
  const [weeks, setWeeks] = useState(SHORT);
  const m = month.data?.perEmployee[0];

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

      <SectionTitle>{`Last ${weeks} weeks`}</SectionTitle>
      <ErrorBanner message={error ? errorMessage(error) : null} onRetry={reloadAll} />
      {loading && !data ? <Loading /> : <Calendar weeks={attendanceHeatmap(data ?? [], today, weeks)} today={today} />}
      {data ? <Button title={weeks === SHORT ? 'Show 12 weeks' : 'Show fewer weeks'} variant="ghost" onPress={() => setWeeks(weeks === SHORT ? LONG : SHORT)} /> : null}
    </Page>
  );
}

/** One row per week, newest at the bottom, with the date in each square: big enough to tap. */
function Calendar({ weeks, today }: Readonly<{ weeks: HeatDay[][]; today: string }>) {
  const all = weeks.flat();
  const count = (state: HeatState) => all.filter((d) => d.state === state).length;
  const [picked, setPicked] = useState<HeatDay | null>(null);
  const describe = (d: HeatDay) => {
    if (!d.checkedInAt) return `${formatDateShort(d.date)}: no check-in`;
    return `${formatDateShort(d.date)}: ${d.state === 'late' ? 'late' : 'on time'}, checked in ${formatTimeIst(d.checkedInAt)}`;
  };
  const look: Record<HeatState, { bg: string; fg: string }> = {
    came: { bg: colors.okBg, fg: colors.onOkBg }, late: { bg: colors.warnBg, fg: colors.onWarnBg }, none: { bg: colors.subtle, fg: colors.muted }, future: { bg: 'transparent', fg: colors.muted },
  };
  return (
    <Card>
      <View accessibilityLabel={`Last ${weeks.length} weeks: on time ${count('came')} days, late ${count('late')} days`} style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', gap: 4 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {DAYS.map((d) => <Text key={d} style={{ flex: 1, textAlign: 'center', color: colors.muted, fontSize: 12 }}>{d}</Text>)}
        </View>
        {weeks.map((week) => (
          <View key={week[0]!.date} style={{ flexDirection: 'row', gap: 4 }}>
            {week.map((d) => (
              <Pressable key={d.date} accessibilityRole="button" accessibilityLabel={describe(d)} disabled={d.state === 'future'} onPress={() => setPicked(d)}
                style={{ flex: 1, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: look[d.state].bg,
                  borderWidth: picked?.date === d.date ? 2 : d.date === today ? 1 : 0, borderColor: picked?.date === d.date ? colors.ink : colors.accent }}>
                <Text style={{ color: look[d.state].fg, fontWeight: d.date === today ? '700' : '400' }}>{Number(d.date.slice(8))}</Text>
              </Pressable>
            ))}
          </View>
        ))}
      </View>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.ink, marginTop: 10 }}>{picked ? describe(picked) : 'Tap a day to see it.'}</Text>
      <View style={{ flexDirection: 'row', gap: 14, marginTop: 10 }}>
        {([['came', 'On time'], ['late', 'Late'], ['none', 'No check-in']] as const).map(([state, label]) => (
          <View key={state} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: look[state].bg, borderWidth: 1, borderColor: look[state].fg }} />
            <Text style={{ color: colors.muted, fontSize: 12 }}>{label}</Text>
          </View>
        ))}
      </View>
    </Card>
  );
}
