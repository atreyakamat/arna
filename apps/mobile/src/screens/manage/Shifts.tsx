import { useState } from 'react';
import { Text, View } from 'react-native';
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
  const [grace, setGrace] = useState('15');
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function add() {
    setBusy(true); setFail(null); setNote(null);
    try {
      const input = { name, startTime: start, endTime: end, graceMinutes: Number(grace) } as never;
      if (editing) await schedules.updateShift(editing, input); else await schedules.createShift(input);
      setNote(editing ? 'Shift changed' : 'Shift added');
      setName(''); setEditing(null);
      await reload({ silent: true });
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }

  async function remove(id: string) {
    setBusy(true); setFail(null); setNote(null);
    try { await schedules.removeShift(id); setNote('Shift removed'); setRemoving(null); await reload({ silent: true }); }
    catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }

  return (
    <Page>
      <Title>Shifts</Title>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {note ? <Text accessibilityRole="alert" style={{ color: colors.ok, marginBottom: 8 }}>{note}</Text> : null}
      <Card>
        <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 6 }}>{editing ? 'Change this shift' : 'Add a shift'}</Text>
        <Field label="Name" value={name} onChangeText={setName} maxLength={60} placeholder="Day" />
        <Field label="Starts (HH:MM, 24 hour)" value={start} onChangeText={setStart} keyboardType="numbers-and-punctuation" />
        <Field label="Ends (HH:MM, 24 hour)" value={end} onChangeText={setEnd} keyboardType="numbers-and-punctuation" hint="A shift must end on the same day it starts." />
        <Field label="Late after (minutes grace)" value={grace} onChangeText={setGrace} keyboardType="number-pad" />
        <Button title={editing ? 'Save changes' : 'Add shift'} onPress={() => void add()} busy={busy} disabled={!name.trim()} />
        {editing ? <Button title="Cancel" variant="secondary" onPress={() => { setEditing(null); setName(''); setFail(null); }} /> : null}
      </Card>
      <SectionTitle>Your shifts</SectionTitle>
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? <Empty title="No shifts yet" hint="Add one above, then give people work days." /> : null}
      {data?.map((s) => (
        <Card key={s.id}>
          <Text style={{ fontWeight: '700', color: colors.ink }}>{s.name}</Text>
          <Text style={{ color: colors.muted }}>{s.startTime} to {s.endTime} · late after {s.graceMinutes} min</Text>
          {removing === s.id ? (
            <View style={{ marginTop: 8, gap: 6 }}>
              <Text style={{ color: colors.ink }}>Remove this shift?</Text>
              <Button title="Yes, remove" variant="danger" busy={busy} onPress={() => void remove(s.id)} />
              <Button title="No" variant="secondary" onPress={() => setRemoving(null)} />
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              <View style={{ flex: 1 }}><Button title="Edit" variant="secondary" onPress={() => { setEditing(s.id); setName(s.name); setStart(s.startTime); setEnd(s.endTime); setGrace(String(s.graceMinutes)); setFail(null); setNote(null); }} /></View>
              <View style={{ flex: 1 }}><Button title="Remove" variant="secondary" onPress={() => { setRemoving(s.id); setFail(null); }} /></View>
            </View>
          )}
        </Card>
      ))}
    </Page>
  );
}
