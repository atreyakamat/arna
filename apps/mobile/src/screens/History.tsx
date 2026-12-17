import { useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { addDays, dayLabel, formatDuration, formatPercent, groupByDate, istDate, summarizeDay } from '@arna/business-logic';
import type { AttendanceEvent } from '@arna/validation';
import { loadMyInsights } from '@arna/services';
import { Badge, Button, Card, Empty, ErrorBanner, Loading, ProgressBar, StatTile, Title, colors } from '../components/ui';
import { CorrectionForm } from './CorrectionForm';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const LABEL: Record<AttendanceEvent['verification'], string> = {
  verified: 'Verified', outside_geofence: 'Outside work area', unverified_gps_unavailable: 'GPS unavailable',
  permission_denied: 'Location refused', manual_correction: 'Corrected by manager',
};
export const timeIst = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });

const REQUEST_TONE = { pending: 'warn', approved: 'ok', rejected: 'bad' } as const;

/** Employee: own attendance for the last 30 days, one card per day [SOW 3.5]. */
export default function History() {
  const services = useServices();
  const { attendance } = services;
  const { data, error, loading, reload } = useAsync(() => attendance.listMine({ from: addDays(istDate(), -30) }));
  const requests = useAsync(() => attendance.listMyCorrections());
  const month = useAsync(() => loadMyInsights(services, { from: `${istDate().slice(0, 7)}-01`, to: istDate() }));
  const [form, setForm] = useState<{ event?: AttendanceEvent } | null>(null);
  const done = () => { setForm(null); void reload(); void requests.reload(); void month.reload(); };
  const today = istDate();
  const days = groupByDate(data ?? []);
  const waiting = requests.data?.filter((c) => c.status === 'pending').length ?? 0;
  const latest = requests.data?.[0];

  return (
    <View style={{ flex: 1, paddingHorizontal: 20, paddingTop: 20 }}>
      <Title>My attendance</Title>
      {form ? <CorrectionForm event={form.event} onDone={done} onCancel={() => setForm(null)} /> : (
        <View style={{ marginBottom: 12 }}>
          <Button title="Forgot to check in or out?" variant="secondary" onPress={() => setForm({})} />
          {latest ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <Badge text={waiting > 0 ? `${waiting} waiting for your manager` : `Last request ${latest.status}`} tone={waiting > 0 ? 'warn' : REQUEST_TONE[latest.status]} />
              {latest.decisionNote ? <Text style={{ color: colors.muted }}>“{latest.decisionNote}”</Text> : null}
            </View>
          ) : null}
        </View>
      )}
      {month.data && month.data.perEmployee[0] && month.data.perEmployee[0].scheduledDays + month.data.perEmployee[0].extraDays > 0 ? (() => {
        const m = month.data.perEmployee[0]!;
        return (
          <Card>
            <Text style={{ fontWeight: '700', color: colors.ink }}>This month</Text>
            <Text style={{ color: colors.muted, marginBottom: 6 }}>
              {m.presentDays} of {m.scheduledDays} working days attended
            </Text>
            <ProgressBar done={m.presentDays} total={m.scheduledDays} label="Attendance this month" />
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              <StatTile value={formatPercent(m.punctualityRate)} label="On time" tone={m.punctualityRate !== null && m.punctualityRate < 0.8 ? 'warn' : 'ok'} />
              <StatTile value={m.absentDays} label="Missed days" tone={m.absentDays > 0 ? 'bad' : 'neutral'} />
              <StatTile value={m.presentDays + m.extraDays > 0 ? formatDuration(m.avgMinutesPerPresentDay).replace(' min', 'm').replace(' h ', 'h ') : '–'} label="Avg day" tone="info" />
            </View>
          </Card>
        );
      })() : null}
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? <Empty title="No attendance yet" hint="Your check-ins and check-outs appear here, one card per day." /> : null}
      <FlatList
        data={days}
        keyExtractor={(d) => d.date}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
        renderItem={({ item: day }) => {
          const sum = summarizeDay(day.events, Date.now());
          return (
            <Card>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: colors.ink }}>{dayLabel(day.date, today)}</Text>
                <Text style={{ color: colors.ink, fontWeight: '600' }}>{sum.status === 'working' ? 'Working now' : formatDuration(sum.workedMinutes)}</Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 6, marginVertical: 6, flexWrap: 'wrap' }}>
                {sum.late ? <Badge text="Late" tone="bad" /> : null}
                {sum.needsReview ? <Badge text="Manager will review" tone="warn" /> : null}
                {!sum.late && !sum.needsReview ? <Badge text="On time" tone="ok" /> : null}
              </View>
              {day.events.map((e) => (
                <View key={e.id} style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: 8 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ color: colors.ink, fontWeight: '600' }}>{e.eventType === 'check_in' ? 'Checked in' : 'Checked out'} · {timeIst(e.occurredAt)}</Text>
                    <Text style={{ color: e.verification === 'verified' ? colors.ok : colors.danger, fontSize: 12 }}>{LABEL[e.verification]}</Text>
                  </View>
                  {e.reason ? <Text style={{ color: colors.muted, marginTop: 2 }}>Your reason: {e.reason}</Text> : null}
                  {e.verification !== 'manual_correction' && !form ? (
                    <View style={{ marginTop: 6 }}><Button title="Something wrong? Ask for a fix" variant="secondary" onPress={() => setForm({ event: e })} /></View>
                  ) : null}
                </View>
              ))}
            </Card>
          );
        }}
      />
    </View>
  );
}
