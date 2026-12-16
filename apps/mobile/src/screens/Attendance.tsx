import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { AttendanceCorrection, AttendanceEvent } from '@arna/validation';
import { Button, Card, Empty, ErrorBanner, Field, Loading, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

/** Management: pending correction requests and flagged exceptions that need a review [SOW 3.4, 3.5]. */
export default function Attendance() {
  const { attendance, employees, checklists } = useServices();
  const { data, error, loading, reload } = useAsync(async () => {
    const [corrections, flagged, people, exceptions] = await Promise.all([
      attendance.listCorrections({ status: 'pending' }),
      attendance.list({ reviewOnly: true }),
      employees.list(),
      checklists.listExceptions(),
    ]);
    return { corrections, flagged: flagged.filter((e) => !e.reviewedAt), people, exceptions: exceptions.filter((x) => x.status === 'pending') };
  });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const name = (id: string) => data?.people.find((p) => p.id === id)?.fullName ?? 'Employee';

  async function run(id: string, fn: () => Promise<unknown>) {
    setBusy(id);
    setFail(null);
    try { await fn(); await reload(); } catch (e) { setFail(errorMessage(e)); } finally { setBusy(null); }
  }
  const decide = (c: AttendanceCorrection, approve: boolean) =>
    run(c.id, () => attendance.decideCorrection({ id: c.id, approve, note: notes[c.id] ?? null }));
  const review = (e: AttendanceEvent) => run(e.id, () => attendance.reviewEvent(e.id, null));

  return (
    <ScrollView contentContainerStyle={{ padding: 20 }}>
      <Title>Attendance</Title>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {loading && !data ? <Loading /> : null}
      {data ? (
        <>
          <Text style={{ fontWeight: '600', color: colors.ink, marginVertical: 8 }}>Correction requests ({data.corrections.length})</Text>
          {data.corrections.length === 0 ? <Empty title="No requests waiting" /> : null}
          {data.corrections.map((c) => (
            <Card key={c.id}>
              <Text style={{ color: colors.ink, fontWeight: '600' }}>{c.employeeName ?? 'Employee'}</Text>
              <Text style={{ color: colors.muted }}>wants a {c.requestedEventType === 'check_in' ? 'check-in' : 'check-out'} at {when(c.requestedTime)}{c.attendanceEventId ? '' : ' (missed punch)'}</Text>
              <Text style={{ color: colors.ink, marginVertical: 6 }}>“{c.reason}”</Text>
              <Field label="Note (required to reject)" value={notes[c.id] ?? ''} onChangeText={(t) => setNotes((n) => ({ ...n, [c.id]: t }))} maxLength={500} />
              <Button title="Approve" disabled={busy === c.id} onPress={() => void decide(c, true)} />
              <View style={{ height: 8 }} />
              <Button title="Reject" variant="secondary" disabled={busy === c.id || !(notes[c.id] ?? '').trim()} onPress={() => void decide(c, false)} />
            </Card>
          ))}
          <Text style={{ fontWeight: '600', color: colors.ink, marginVertical: 8 }}>Exceptions to review ({data.flagged.length})</Text>
          {data.flagged.length === 0 ? <Empty title="Nothing to review" /> : null}
          {data.flagged.map((e) => (
            <Card key={e.id}>
              <Text style={{ color: colors.ink, fontWeight: '600' }}>{name(e.employeeId)} · {e.eventType === 'check_in' ? 'Check-in' : 'Check-out'}</Text>
              <Text style={{ color: colors.muted }}>{when(e.occurredAt)} · {e.verification.replace(/_/g, ' ')}{e.distanceM !== null ? ` · ${Math.round(e.distanceM)} m away` : ''}</Text>
              {e.reason ? <Text style={{ color: colors.ink, marginVertical: 6 }}>Reason: {e.reason}</Text> : null}
              <Button title="Mark reviewed" variant="secondary" disabled={busy === e.id} onPress={() => void review(e)} />
            </Card>
          ))}
          <Text style={{ fontWeight: '600', color: colors.ink, marginVertical: 8 }}>Check-outs with checklist items left ({data.exceptions.length})</Text>
          {data.exceptions.length === 0 ? <Empty title="None" /> : null}
          {data.exceptions.map((x) => (
            <Card key={x.id}>
              <Text style={{ color: colors.ink, fontWeight: '600' }}>{x.employeeName ?? name(x.employeeId)}</Text>
              <Text style={{ color: colors.muted }}>{when(x.createdAt)}</Text>
              <Text style={{ color: colors.ink, marginVertical: 6 }}>Reason: {x.reason}</Text>
              <Text style={{ color: colors.muted }}>Not done: {x.blockedItems.map((b) => b.title).join(', ')}</Text>
            </Card>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}
