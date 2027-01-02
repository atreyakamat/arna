import { useState } from 'react';
import { Text, View } from 'react-native';
import { LEAVE_TYPE_LABEL, type LeaveStatus } from '@arna/validation';
import { prettyDate } from '../../components/DateField';
import { Badge, Button, Card, Chip, ChipRow, Empty, ErrorBanner, Field, Loading, Page, Title, colors } from '../../components/ui';
import { istDate } from '@arna/business-logic';
import { leaveSummary } from '@arna/services';
import { confirm } from '../../confirm';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';

const TONE = { pending: 'warn', approved: 'ok', rejected: 'bad', cancelled: 'neutral' } as const;
const FILTERS: { value: LeaveStatus | 'all'; label: string }[] = [
  { value: 'pending', label: 'Waiting' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Not approved' }, { value: 'all', label: 'All' },
];

/** Management: leave requests. Admin or any Super User approves or says no (with a reason). */
export default function LeaveRequests() {
  const { leave } = useServices();
  const [filter, setFilter] = useState<LeaveStatus | 'all'>('pending');
  const { data, error, loading, reload } = useAsync(() => leave.list());
  useReloadOnFocus(reload);
  const year = Number(istDate().slice(0, 4));
  const now = useAsync(() => leave.balances(year));
  const next = useAsync(() => leave.balances(year + 1));
  useReloadOnFocus(now.reload);
  const summaryOf = (l: NonNullable<typeof data>[number]) => leaveSummary(l, data ?? [], (l.startDate.startsWith(String(year + 1)) ? next.data : now.data) ?? []);
  const [saying, setSaying] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);

  async function run(id: string, fn: () => Promise<unknown>) {
    setBusy(id); setFail(null);
    try { await fn(); setSaying(null); setNote(''); await reload({ silent: true }); } catch (e) { setFail(errorMessage(e)); } finally { setBusy(null); }
  }
  const rows = (data ?? []).filter((l) => filter === 'all' || l.status === filter);
  const waiting = (data ?? []).filter((l) => l.status === 'pending').length;

  return (
    <Page>
      <Title overline={waiting > 0 ? `${waiting} waiting` : 'Nothing waiting'}>Leave requests</Title>
      <ChipRow>{FILTERS.map((f) => <Chip key={f.value} label={f.label} selected={filter === f.value} onPress={() => setFilter(f.value)} />)}</ChipRow>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {loading && !data ? <Loading /> : null}
      {data && rows.length === 0 ? <Empty title="Nothing here" icon="calendar-outline" /> : null}
      {rows.map((l) => (
        <Card key={l.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: colors.ink, fontWeight: '700', flex: 1 }}>{l.employeeName ?? 'Employee'}: {LEAVE_TYPE_LABEL[l.leaveType]}</Text>
            <Badge text={l.status === 'pending' ? 'Waiting' : l.status === 'rejected' ? 'Not approved' : l.status === 'cancelled' ? 'Withdrawn' : 'Approved'} tone={TONE[l.status]} icon={null} />
          </View>
          <Text style={{ color: colors.ink, marginTop: 2 }}>{prettyDate(l.startDate)}{l.endDate !== l.startDate ? ` to ${prettyDate(l.endDate)}` : ''}</Text>
          <Text style={{ color: colors.muted }}>“{l.reason}”</Text>
          {l.decisionNote ? <Text style={{ color: colors.muted, fontSize: 12 }}>{l.decidedByName ?? 'Manager'}: “{l.decisionNote}”</Text> : null}
          {l.status === 'pending' ? (() => {
            const s = summaryOf(l);
            return (
              <View style={{ marginTop: 8, padding: 10, borderRadius: 10, backgroundColor: colors.bg }}>
                {s.left ? <Text style={{ color: colors.ink, fontWeight: '700' }}>{s.left}</Text> : null}
                <Text style={{ color: colors.ink }}>{s.taken}</Text>
                {s.history.map((h) => <Text key={h} style={{ color: colors.muted, fontSize: 12 }}>{h}</Text>)}
              </View>
            );
          })() : null}
          {l.status === 'pending' ? (
            saying === l.id ? (
              <View style={{ marginTop: 8 }}>
                <Field label="Why not? (the person sees this)" value={note} onChangeText={setNote} maxLength={500} multiline />
                <Button title="Say no" variant="danger" busy={busy === l.id} disabled={note.trim().length < 3} onPress={() => void run(l.id, () => leave.decide({ id: l.id, approve: false, note: note.trim() }))} />
                <Button title="Back" variant="ghost" onPress={() => { setSaying(null); setNote(''); }} />
              </View>
            ) : (
              <View style={{ marginTop: 8 }}>
                <Button title="Approve" icon="checkmark" busy={busy === l.id} onPress={() => void run(l.id, () => leave.decide({ id: l.id, approve: true }))} />
                <Button title="Say no…" variant="secondary" onPress={() => { setSaying(l.id); setNote(''); }} />
              </View>
            )
          ) : l.status === 'approved' ? (
            <View style={{ marginTop: 8 }}><Button title="Take back" variant="secondary" busy={busy === l.id} onPress={() => confirm(`Take back ${l.employeeName ?? 'this person'}’s leave?`, 'Days already taken stay as leave. The other days become working days again, and the person is told.', 'Take back', () => void run(l.id, () => leave.cancel(l.id)))} /></View>
          ) : null}
        </Card>
      ))}
    </Page>
  );
}
