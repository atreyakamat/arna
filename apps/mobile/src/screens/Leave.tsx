import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { addDays, istDate } from '@arna/business-logic';
import { LEAVE_NOTICE_DAYS, type LeaveStatus } from '@arna/validation';
import { DateField, prettyDate } from '../components/DateField';
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, Page, SectionTitle, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const TONE = { pending: 'warn', approved: 'ok', rejected: 'bad', cancelled: 'neutral' } as const;
const LABEL: Record<LeaveStatus, string> = { pending: 'Waiting for a decision', approved: 'Approved', rejected: 'Not approved', cancelled: 'Withdrawn' };

/** Employee: ask for leave (at least 3 days ahead) and follow the answer. Approved leave becomes a day off. */
export default function Leave() {
  const { leave } = useServices();
  const router = useRouter();
  const { data, error, loading, reload } = useAsync(() => leave.listMine());
  const earliest = addDays(istDate(), LEAVE_NOTICE_DAYS);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function run(key: string, fn: () => Promise<unknown>, done: string) {
    setBusy(key); setFail(null); setNote(null);
    try { await fn(); setNote(done); await reload({ silent: true }); } catch (e) { setFail(errorMessage(e)); } finally { setBusy(null); }
  }
  const send = () => run('send', async () => {
    await leave.request({ startDate: from, endDate: to || from, reason: why });
    setFrom(''); setTo(''); setWhy('');
  }, 'Sent. Your manager has been told.');

  return (
    <Page>
      <Title overline="Time off">Leave</Title>
      <Card>
        <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 4 }}>Ask for leave</Text>
        <Text style={{ color: colors.muted, marginBottom: 10 }}>Ask at least {LEAVE_NOTICE_DAYS} days ahead. Your manager approves or says no. Approved days show as days off.</Text>
        <DateField label="First day" value={from} onChange={(v) => { setFrom(v); if (to && to < v) setTo(''); }} min={earliest} />
        <DateField label="Last day (leave empty for one day)" value={to} onChange={setTo} min={from || earliest} optional />
        <Field label="Why?" value={why} onChangeText={setWhy} maxLength={500} multiline />
        <ErrorBanner message={fail} />
        {note ? <Text accessibilityLiveRegion="polite" style={{ color: colors.onOkBg, backgroundColor: colors.okBg, padding: 10, borderRadius: 10, marginBottom: 8 }}>{note}</Text> : null}
        <Button title="Send request" busy={busy === 'send'} disabled={!from || why.trim().length < 3} onPress={() => void send()} />
      </Card>
      <SectionTitle>Your requests</SectionTitle>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? <Empty title="No leave requests yet" icon="calendar-outline" /> : null}
      {data?.map((l) => (
        <Card key={l.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: colors.ink, fontWeight: '700', flex: 1 }}>{prettyDate(l.startDate)}{l.endDate !== l.startDate ? ` to ${prettyDate(l.endDate)}` : ''}</Text>
            <Badge text={LABEL[l.status]} tone={TONE[l.status]} icon={null} />
          </View>
          <Text style={{ color: colors.muted, marginTop: 2 }}>{l.reason}</Text>
          {l.decisionNote ? <Text style={{ color: colors.ink, marginTop: 4 }}>Manager: “{l.decisionNote}”</Text> : null}
          {l.status === 'pending' || (l.status === 'approved' && l.startDate > istDate()) ? (
            <View style={{ marginTop: 8 }}>
              <Button title="Withdraw this request" variant="secondary" busy={busy === l.id} onPress={() => void run(l.id, () => leave.cancel(l.id), 'Withdrawn.')} />
            </View>
          ) : null}
        </Card>
      ))}
      <Button title="Back" variant="secondary" onPress={() => router.back()} />
    </Page>
  );
}
