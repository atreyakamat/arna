import { useState } from 'react';
import { Text } from 'react-native';
import type { Shift } from '@arna/validation';
import { Button, Card, ErrorBanner, Field, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';

/** Quick shift creation inside another flow (adding a person). Same rules as the Shifts screen. */
export function NewShift({ onCreated, onCancel }: { onCreated: (s: Shift) => void; onCancel?: () => void }) {
  const { schedules } = useServices();
  const [name, setName] = useState('');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('18:00');
  const [grace, setGrace] = useState('15');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true); setError(null);
    try {
      const s = await schedules.createShift({ name, startTime: start, endTime: end, graceMinutes: Number(grace) });
      setName('');
      onCreated(s);
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }
  return (
    <Card>
      <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 6 }}>New shift</Text>
      <ErrorBanner message={error} />
      <Field label="Name" value={name} onChangeText={setName} maxLength={60} placeholder="Day" />
      <Field label="Starts (HH:MM, 24 hour)" value={start} onChangeText={setStart} keyboardType="numbers-and-punctuation" />
      <Field label="Ends (HH:MM, 24 hour)" value={end} onChangeText={setEnd} keyboardType="numbers-and-punctuation" hint="A shift must end on the same day it starts." />
      <Field label="Late after (minutes grace)" value={grace} onChangeText={setGrace} keyboardType="number-pad" />
      <Button title="Add shift" onPress={() => void save()} busy={busy} disabled={!name.trim()} />
      {onCancel ? <Button title="Cancel" variant="secondary" onPress={onCancel} /> : null}
    </Card>
  );
}
