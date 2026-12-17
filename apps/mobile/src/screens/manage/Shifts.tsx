import { useState } from 'react';
import { Text } from 'react-native';
import { Button, Card, Empty, ErrorBanner, Field, Loading, Page, SectionTitle, Title, colors } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';

/** Shifts: name, start, end and the late grace. Same rules as the web dashboard. */
export default function Shifts() {
  const { schedules } = useServices();
  const { data, error, loading, reload } = useAsync(() => schedules.listShifts());
  useReloadOnFocus(reload);
  const [name, setName] = useState('');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  const [grace, setGrace] = useState('10');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function add() {
    setBusy(true); setFail(null); setNote(null);
    try {
      await schedules.createShift({ name, startTime: start, endTime: end, graceMinutes: Number(grace) } as never);
      setName(''); setNote('Shift added');
      await reload({ silent: true });
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }

  return (
    <Page>
      <Title>Shifts</Title>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {note ? <Text accessibilityRole="alert" style={{ color: colors.ok, marginBottom: 8 }}>{note}</Text> : null}
      <Card>
        <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 6 }}>Add a shift</Text>
        <Field label="Name" value={name} onChangeText={setName} maxLength={60} placeholder="Day" />
        <Field label="Starts (HH:MM, 24 hour)" value={start} onChangeText={setStart} keyboardType="numbers-and-punctuation" />
        <Field label="Ends (HH:MM, 24 hour)" value={end} onChangeText={setEnd} keyboardType="numbers-and-punctuation" hint="A shift must end on the same day it starts." />
        <Field label="Late after (minutes grace)" value={grace} onChangeText={setGrace} keyboardType="number-pad" />
        <Button title="Add shift" onPress={() => void add()} busy={busy} disabled={!name.trim()} />
      </Card>
      <SectionTitle>Your shifts</SectionTitle>
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? <Empty title="No shifts yet" hint="Add one above, then give people work days." /> : null}
      {data?.map((s) => (
        <Card key={s.id}>
          <Text style={{ fontWeight: '700', color: colors.ink }}>{s.name}</Text>
          <Text style={{ color: colors.muted }}>{s.startTime} to {s.endTime} · late after {s.graceMinutes} min</Text>
        </Card>
      ))}
    </Page>
  );
}
