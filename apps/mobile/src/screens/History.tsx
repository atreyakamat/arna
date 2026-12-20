import { useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import {
  VERIFICATION_LABEL, addDays, dayLabel, formatDateTimeIst, formatDuration, formatPercent, formatTimeIst, groupByDate, istDate,
  lateExplanation, summarizeDay,
} from '@arna/business-logic';
import type { AttendanceEvent } from '@arna/validation';
import { loadMyInsights } from '@arna/services';
import { Header } from '../components/Header';
import { Badge, Button, Card, Empty, ErrorBanner, Icon, Loading, Page, ProgressBar, SectionTitle, StatTile, Title, colors, mono } from '../components/ui';
import { CorrectionForm } from './CorrectionForm';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync, useReloadOnFocus } from '../useAsync';

const REQUEST = { pending: { text: 'Waiting for manager', tone: 'warn' }, approved: { text: 'Approved', tone: 'ok' }, rejected: { text: 'Rejected', tone: 'bad' } } as const;

/** Employee: this month's summary, the last 30 days one card per day, and correction requests [SOW 3.4, 3.5]. */
export default function History() {
  const services = useServices();
  const { attendance } = services;
  const today = istDate();
  const { data, error, loading, reload } = useAsync(() => attendance.listMine({ from: addDays(today, -30) }));
  const requests = useAsync(() => attendance.listMyCorrections());
  const month = useAsync(() => loadMyInsights(services, { from: `${today.slice(0, 7)}-01`, to: today }));
  const reloadAll = () => { void reload(); void requests.reload(); void month.reload(); };
  useReloadOnFocus(reload);
  const [form, setForm] = useState<{ event?: AttendanceEvent } | null>(null);
  const done = () => { setForm(null); reloadAll(); };
  const days = groupByDate(data ?? []);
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

      {form ? <CorrectionForm event={form.event} onDone={done} onCancel={() => setForm(null)} /> : (
        <Pressable accessibilityRole="button" onPress={() => setForm({})}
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

      <SectionTitle>Last 30 days</SectionTitle>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? <Empty title="No check-ins yet" hint="Your check-ins and check-outs appear here, one card per day." icon="calendar-outline" /> : null}
      {days.map((day) => {
        const sum = summarizeDay(day.events, Date.now());
        const firstIn = day.events.find((e) => e.eventType === 'check_in');
        return (
          <Card key={day.date}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: colors.ink }}>{dayLabel(day.date, today)}</Text>
              <Text style={{ color: colors.ink, fontFamily: mono }}>{sum.status === 'working' ? 'At work now' : formatDuration(sum.workedMinutes)}</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 6, marginVertical: 8, flexWrap: 'wrap' }}>
              {sum.late ? <Badge text="Late" tone="warn" /> : <Badge text="On time" tone="ok" />}
              {sum.needsReview ? <Badge text="Flagged · counted" tone="info" icon="flag-outline" /> : null}
            </View>
            {sum.late && firstIn ? <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>{lateExplanation(firstIn.shiftStart, firstIn.graceMinutes)}</Text> : null}
            {day.events.map((e) => (
              <View key={e.id} style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: 10 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <Text style={{ color: colors.ink, fontWeight: '600' }}>
                    {e.eventType === 'check_in' ? 'In' : 'Out'} <Text style={{ fontFamily: mono }}>{formatTimeIst(e.occurredAt)}</Text>
                  </Text>
                  <Text style={{ color: e.verification === 'verified' ? colors.ok : e.verification === 'manual_correction' ? colors.accent : colors.warn, fontSize: 12, fontWeight: '600' }}>
                    {VERIFICATION_LABEL[e.verification]}
                  </Text>
                </View>
                {e.recordedOffline ? <Text style={{ color: colors.muted, marginTop: 2 }}>Saved on your phone without signal, sent at {formatTimeIst(e.receivedAt)}</Text> : null}
                {e.reason ? <Text style={{ color: colors.muted, marginTop: 2 }}>Your reason: {e.reason}</Text> : null}
                {e.note ? <Text style={{ color: colors.muted, marginTop: 2 }}>Your note: {e.note}</Text> : null}
                {e.reviewOutcome === 'rejected' ? <Text style={{ color: colors.warn, marginTop: 2, fontWeight: '600' }}>Not counted by your manager</Text> : null}
                {e.reviewNote ? <Text style={{ color: colors.muted, marginTop: 2 }}>Manager: “{e.reviewNote}”</Text> : null}
                {e.verification !== 'manual_correction' && !form ? (
                  <Button title="Wrong time? Ask for a fix" variant="ghost" onPress={() => setForm({ event: e })} />
                ) : null}
              </View>
            ))}
          </Card>
        );
      })}
    </Page>
  );
}
