import { useState } from 'react';
import { Text } from 'react-native';
import { Button, Card, ErrorBanner, Field, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';

/** Staff add a task for themselves, one-time (0071) or daily (0072). Only a manager can change or delete it afterwards. */
export function AddMyTask({ daily = false, onAdded }: Readonly<{ daily?: boolean; onAdded: () => void }>) {
  const { assigned, checklists } = useServices();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setFail(null);
    try {
      const note = details.trim() || null;
      await (daily ? checklists.addMyDailyTask({ title, instructions: note }) : assigned.addMine({ title, details: note }));
      setTitle('');
      setDetails('');
      setOpen(false);
      onAdded();
    } catch (e) {
      setFail(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!open) return <Button title={daily ? 'Add a daily task' : 'Add a task'} icon="add" variant="secondary" onPress={() => setOpen(true)} />;
  return (
    <Card>
      <ErrorBanner message={fail} />
      <Field label="Task" value={title} onChangeText={setTitle} maxLength={120} />
      <Field label="Details (optional)" value={details} onChangeText={setDetails} maxLength={daily ? 500 : 1000} multiline />
      <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 8 }}>Your manager is told. Only they can change or delete it.</Text>
      <Button title="Add task" busy={busy} disabled={title.trim().length === 0} onPress={() => void save()} />
      <Button title="Cancel" variant="ghost" disabled={busy} onPress={() => { setOpen(false); setFail(null); }} />
    </Card>
  );
}
