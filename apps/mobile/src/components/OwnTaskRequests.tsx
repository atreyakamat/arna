import { useState } from 'react';
import { Text, View } from 'react-native';
import { formatDateTimeIst } from '@arna/business-logic';
import { describeTaskRule } from '@arna/services';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync, useReloadOnFocus } from '../useAsync';
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, colors } from './ui';

/**
 * Management: tasks staff want on their own checklist (0083). Admin or any Super User approves each one or says no with a
 * reason. With `employeeId`, only that person's, and nothing at all when none wait.
 */
export function OwnTaskRequests({ employeeId, onDecided }: Readonly<{ employeeId?: string; onDecided?: () => void }>) {
  const { checklists } = useServices();
  const { data, error, loading, reload } = useAsync(() => checklists.listOwnTaskRequests({ status: 'pending' }), [employeeId]);
  useReloadOnFocus(reload);
  const [saying, setSaying] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);

  async function decide(id: string, approve: boolean) {
    setBusy(id); setFail(null);
    try {
      await checklists.decideOwnTask({ id, approve, note: approve ? null : note.trim() });
      setSaying(null); setNote('');
    } catch (e) { setFail(errorMessage(e)); }
    // also after a failure: another manager may have decided it, or only the answer was lost
    await reload({ silent: true });
    onDecided?.();
    setBusy(null);
  }

  const rows = (data ?? []).filter((r) => !employeeId || r.employeeId === employeeId);
  const problem = fail ?? (error ? errorMessage(error) : null);
  return (
    <>
      <ErrorBanner message={problem} />
      {!employeeId && loading && !data ? <Loading /> : null}
      {!employeeId && data && rows.length === 0 ? <Empty title="Nothing waiting" hint="Tasks staff add for themselves show here until you approve them." /> : null}
      {rows.map((r) => (
        <Card key={r.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: colors.muted, flex: 1 }}>{r.employeeName ?? 'Employee'} wants to add</Text>
            <Badge text={r.recurrence.kind === 'daily' ? 'Daily' : describeTaskRule(r.recurrence)} tone="info" icon={null} />
          </View>
          <Text style={{ color: colors.ink, fontWeight: '700', fontSize: 16, marginTop: 2 }}>{r.title}</Text>
          {r.instructions ? <Text style={{ color: colors.ink, marginTop: 2 }}>{r.instructions}</Text> : null}
          <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{formatDateTimeIst(r.createdAt)}</Text>
          {saying === r.id ? (
            <View style={{ marginTop: 8 }}>
              <Field label="Why not? (the person sees this)" value={note} onChangeText={setNote} maxLength={500} multiline />
              <Button title="Say no" variant="danger" busy={busy === r.id} disabled={note.trim().length < 3} onPress={() => void decide(r.id, false)} />
              <Button title="Back" variant="ghost" onPress={() => { setSaying(null); setNote(''); }} />
            </View>
          ) : (
            <View style={{ marginTop: 8 }}>
              <Button title="Approve" icon="checkmark" busy={busy === r.id} disabled={busy !== null && busy !== r.id} onPress={() => void decide(r.id, true)} />
              <Button title="Say no…" variant="secondary" disabled={busy !== null} onPress={() => { setSaying(r.id); setNote(''); }} />
            </View>
          )}
        </Card>
      ))}
    </>
  );
}
