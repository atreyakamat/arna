import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { formatDuration } from '@arna/business-logic';
import { loadTeamToday, type TeamStatus } from '@arna/services';
import type { AttendanceCorrection, AttendanceEvent } from '@arna/validation';
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, StatTile, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

const STATUS_TEXT: Record<TeamStatus, string> = { working: 'Working', done: 'Finished', not_in: 'Not in yet', off: 'Day off' };
const STATUS_TONE = { working: 'ok', done: 'info', not_in: 'warn', off: 'neutral' } as const;

/** Management: pending correction requests and flagged exceptions that need a review [SOW 3.4, 3.5]. */
export default function Attendance() {
  const services = useServices();
  const { attendance, employees, checklists } = services;
  const { data, error, loading, reload } = useAsync(async () => {
    const [corrections, flagged, people, exceptions, team] = await Promise.all([
      attendance.listCorrections({ status: 'pending' }),
      attendance.list({ reviewOnly: true }),
      employees.list(),
      checklists.listExceptions(),
      loadTeamToday(services),
    ]);
    return { corrections, flagged: flagged.filter((e) => !e.reviewedAt), people, exceptions: exceptions.filter((x) => x.status === 'pending'), team };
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
          <Text style={{ fontWeight: '700', fontSize: 16, color: colors.ink, marginBottom: 8 }}>Today</Text>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <StatTile value={data.team.counts.working} label="Working now" tone="ok" />
            <StatTile value={data.team.counts.notIn} label="Not in yet" tone={data.team.counts.notIn > 0 ? 'warn' : 'neutral'} />
            <StatTile value={data.team.counts.late} label="Late" tone={data.team.counts.late > 0 ? 'bad' : 'neutral'} />
            <StatTile value={data.team.counts.review} label="To review" tone={data.team.counts.review > 0 ? 'info' : 'neutral'} />
          </View>
          {data.team.rows.length === 0 ? <Empty title="No employees yet" /> : null}
          {data.team.rows.map((r) => (
            <Card key={r.employee.id}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ color: colors.ink, fontWeight: '600' }}>{r.employee.fullName}</Text>
                <Badge text={STATUS_TEXT[r.status]} tone={STATUS_TONE[r.status]} />
              </View>
              <Text style={{ color: colors.muted, marginTop: 4 }}>
                {r.summary.firstIn ? `In ${new Date(r.summary.firstIn).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })} · ${formatDuration(r.summary.workedMinutes)}` : r.status === 'off' ? 'Day off' : 'No check-in yet'}
                {r.summary.late ? ' · Late' : ''}{r.summary.needsReview ? ' · Needs review' : ''}
              </Text>
            </Card>
          ))}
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
