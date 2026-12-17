import { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { formatDateTimeIst } from '@arna/business-logic';
import { loadReviewQueue } from '@arna/services';
import { Header } from '../../components/Header';
import { Badge, Button, Card, Empty, ErrorBanner, Field, InfoLine, Loading, Page, Quote, Title, colors } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useCounts } from '../../reviewCount';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';

/**
 * Correction requests: the one attendance item that needs a manager's decision, because approving adds a
 * corrected time to the employee's record [SOW 3.4]. Everything else is flagged in Activity, not approved.
 */
export default function Requests() {
  const services = useServices();
  const counts = useCounts();
  const { data, error, loading, reload } = useAsync(() => loadReviewQueue(services));
  useReloadOnFocus(reload);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const note = (id: string) => (notes[id] ?? '').trim();

  async function decide(id: string, approve: boolean) {
    setBusy(id);
    setFail(null);
    try {
      await services.attendance.decideCorrection({ id, approve, note: note(id) || null });
      await reload();
      counts.refresh();
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(null); }
  }

  return (
    <Page header={<Header />} refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => void reload()} />}>
      <Title>Requests</Title>
      <Text style={{ color: colors.muted, marginBottom: 16 }}>
        Employees who forgot to check in or out, or whose time was wrong. Approving adds the corrected time to their record. Rejecting needs a note.
      </Text>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {loading && !data ? <Loading /> : null}
      {data && data.corrections.length === 0 ? <Empty title="No requests waiting" /> : null}
      {data?.corrections.map((c) => (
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
          <Field label="Note (needed to reject)" placeholder="The employee sees this note" value={notes[c.id] ?? ''}
            onChangeText={(t) => setNotes((n) => ({ ...n, [c.id]: t }))} maxLength={500} multiline />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><Button title="Reject" variant="dangerOutline" disabled={busy === c.id || !note(c.id)} onPress={() => void decide(c.id, false)} /></View>
            <View style={{ flex: 1 }}><Button title="Approve" variant="success" busy={busy === c.id} onPress={() => void decide(c.id, true)} /></View>
          </View>
        </Card>
      ))}
    </Page>
  );
}
