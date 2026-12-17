import { useEffect, useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { VERIFICATION_LABEL, formatDateTimeIst, formatTimeIst } from '@arna/business-logic';
import { loadReviewQueue } from '@arna/services';
import { Header } from '../../components/Header';
import { Badge, Button, Card, Empty, ErrorBanner, Field, InfoLine, Loading, Page, Quote, Segmented, Title, colors } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';
import { useReviewCount } from '../../reviewCount';

type Tab = 'gps' | 'corrections' | 'early';

/**
 * Management decisions on attendance [SOW 3.4, 3.5, 4.2]. Three queues, oldest first:
 * - Location exceptions: check-ins/outs made outside the work area or without GPS. Accepting records that the
 *   explanation is fine; the original record is never changed.
 * - Correction requests: an employee forgot to check in/out or the time was wrong. Approving adds a corrected record.
 * - Early check-outs: left with required checklist items open.
 */
export default function Approvals() {
  const services = useServices();
  const { data, error, loading, reload } = useAsync(async () => {
    const [queue, places] = await Promise.all([loadReviewQueue(services), services.workplaces.list()]);
    return { queue, places };
  });
  useReloadOnFocus(reload);
  const { setCount } = useReviewCount();
  const total = data?.queue.total;
  useEffect(() => { if (total !== undefined) setCount(total); }, [total, setCount]);
  const [tab, setTab] = useState<Tab>('gps');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const note = (id: string) => (notes[id] ?? '').trim();
  const place = (id: string | null) => data?.places.find((w) => w.id === id)?.name ?? 'workplace';

  async function run(id: string, fn: () => Promise<unknown>) {
    setBusy(id);
    setFail(null);
    try { await fn(); setNotes((n) => ({ ...n, [id]: '' })); await reload(); } catch (e) { setFail(errorMessage(e)); } finally { setBusy(null); }
  }

  const q = data?.queue;
  const noteField = (id: string, rejectNeedsNote: boolean) => (
    <Field label={rejectNeedsNote ? 'Note (needed to reject)' : 'Note (optional)'} value={notes[id] ?? ''} placeholder="The employee sees this note"
      onChangeText={(t) => setNotes((n) => ({ ...n, [id]: t }))} maxLength={500} multiline />
  );
  const decisionRow = (id: string, onReject: () => void, onApprove: () => void, approveLabel: string) => (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      <View style={{ flex: 1 }}><Button title="Reject" variant="dangerOutline" disabled={busy === id || !note(id)} onPress={onReject} /></View>
      <View style={{ flex: 1 }}><Button title={approveLabel} variant="success" busy={busy === id} onPress={onApprove} /></View>
    </View>
  );

  return (
    <Page header={<Header />} refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => void reload()} />}>
      <Title>Approvals</Title>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {loading && !data ? <Loading /> : null}
      {q ? (
        <>
          <Segmented<Tab> value={tab} onChange={setTab} options={[
            { value: 'gps', label: `Location (${q.gps.length})` },
            { value: 'corrections', label: `Corrections (${q.corrections.length})` },
            { value: 'early', label: `Left early (${q.earlyCheckouts.length})` },
          ]} />

          {tab === 'gps' ? (
            <>
              <Text style={{ color: colors.muted, marginBottom: 12 }}>Check-ins and check-outs that could not be confirmed at the workplace. Read the reason and accept it, or ask the employee about it.</Text>
              {q.gps.length === 0 ? <Empty title="No location exceptions" /> : null}
              {q.gps.map(({ event: e, employeeName }) => (
                <Card key={e.id} tone="danger">
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <Text style={{ fontWeight: '700', fontSize: 16, color: colors.ink, flex: 1 }}>{employeeName}</Text>
                    <Badge text={VERIFICATION_LABEL[e.verification]} tone="bad" />
                  </View>
                  <View style={{ marginTop: 8 }}>
                    <InfoLine label={e.eventType === 'check_in' ? 'Checked in' : 'Checked out'} value={formatDateTimeIst(e.occurredAt)} />
                    <InfoLine label="Workplace" value={place(e.workplaceId)} />
                    {e.distanceM !== null ? <InfoLine label="Distance" value={`${Math.round(e.distanceM)} m away`} valueColor={colors.danger} /> : null}
                  </View>
                  {e.reason ? <Quote>{e.reason}</Quote> : <Text style={{ color: colors.muted, marginVertical: 8 }}>No reason given.</Text>}
                  {noteField(e.id, false)}
                  <Button title="Accept reason" variant="success" icon="checkmark" busy={busy === e.id}
                    onPress={() => void run(e.id, () => services.attendance.reviewEvent(e.id, note(e.id) || null))} />
                </Card>
              ))}
            </>
          ) : null}

          {tab === 'corrections' ? (
            <>
              <Text style={{ color: colors.muted, marginBottom: 12 }}>Employees who forgot to check in or out, or whose time was wrong. Approving adds the corrected time to their record.</Text>
              {q.corrections.length === 0 ? <Empty title="No correction requests" /> : null}
              {q.corrections.map((c) => (
                <Card key={c.id}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <Text style={{ fontWeight: '700', fontSize: 16, color: colors.ink, flex: 1 }}>{c.employeeName ?? 'Employee'}</Text>
                    <Badge text={c.attendanceEventId ? 'Wrong time' : 'Missed punch'} tone="warn" />
                  </View>
                  <View style={{ marginTop: 8 }}>
                    <InfoLine label={c.requestedEventType === 'check_in' ? 'Check-in at' : 'Check-out at'} value={formatDateTimeIst(c.requestedTime)} />
                    <InfoLine label="Asked" value={formatDateTimeIst(c.createdAt)} />
                  </View>
                  <Quote>{c.reason}</Quote>
                  {noteField(c.id, true)}
                  {decisionRow(c.id,
                    () => void run(c.id, () => services.attendance.decideCorrection({ id: c.id, approve: false, note: note(c.id) })),
                    () => void run(c.id, () => services.attendance.decideCorrection({ id: c.id, approve: true, note: note(c.id) || null })),
                    'Approve')}
                </Card>
              ))}
            </>
          ) : null}

          {tab === 'early' ? (
            <>
              <Text style={{ color: colors.muted, marginBottom: 12 }}>Employees who checked out before finishing required checklist items.</Text>
              {q.earlyCheckouts.length === 0 ? <Empty title="No early check-outs" /> : null}
              {q.earlyCheckouts.map((x) => (
                <Card key={x.id}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <Text style={{ fontWeight: '700', fontSize: 16, color: colors.ink, flex: 1 }}>{x.employeeName ?? 'Employee'}</Text>
                    <Badge text={`Left ${formatTimeIst(x.createdAt)}`} tone="warn" />
                  </View>
                  <Quote>{x.reason}</Quote>
                  <Text style={{ color: colors.muted, fontWeight: '600', marginBottom: 4 }}>Not done</Text>
                  {x.blockedItems.map((b) => <Text key={b.id} style={{ color: colors.ink, marginBottom: 2 }}>• {b.title}</Text>)}
                  <View style={{ height: 10 }} />
                  {noteField(x.id, true)}
                  {decisionRow(x.id,
                    () => void run(x.id, () => services.checklists.decideException({ id: x.id, approve: false, note: note(x.id) })),
                    () => void run(x.id, () => services.checklists.decideException({ id: x.id, approve: true, note: note(x.id) || null })),
                    'Accept')}
                </Card>
              ))}
            </>
          ) : null}
        </>
      ) : null}
    </Page>
  );
}
