import { useState } from 'react';
import { Text } from 'react-native';
import { Button, Card, Chip, ChipRow, ErrorBanner, Field, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';

/** Staff add a task for themselves, one-time (0071) or repeating: daily, monthly or as required (0076). Only a manager can change or delete it afterwards. */
export function AddMyTask({ daily = false, onAdded }: Readonly<{ daily?: boolean; onAdded: () => void }>) {
  const { assigned, checklists } = useServices();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [kind, setKind] = useState<'daily' | 'monthly' | 'as_required'>('daily');
  const [monthDay, setMonthDay] = useState('15');
  const day = Number(monthDay);
  const badDay = daily && kind === 'monthly' && !(Number.isInteger(day) && day >= 1 && day <= 31);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setFail(null);
    try {
      const note = details.trim() || null;
      await (daily ? checklists.addMyDailyTask({ title, instructions: note, kind, day: kind === 'monthly' ? day : null }) : assigned.addMine({ title, details: note }));
      setTitle('');
      setDetails('');
      setKind('daily');
      setMonthDay('15');
      setOpen(false);
      onAdded();
    } catch (e) {
      setFail(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!open) return <Button title={daily ? 'Add to my checklist' : 'Add a task'} icon="add" variant="secondary" onPress={() => setOpen(true)} />;
  return (
    <Card>
      <ErrorBanner message={fail} />
      <Field label="Task" value={title} onChangeText={setTitle} maxLength={120} />
      {daily ? (
        <ChipRow>
          {(['daily', 'monthly', 'as_required'] as const).map((k) => (
            <Chip key={k} label={{ daily: 'Daily', monthly: 'Monthly', as_required: 'As required' }[k]} selected={kind === k} onPress={() => setKind(k)} />
          ))}
        </ChipRow>
      ) : null}
      {daily && kind === 'monthly' ? <Field label="Day of the month (1-31)" value={monthDay} onChangeText={setMonthDay} keyboardType="number-pad" maxLength={2} /> : null}
      <Field label="Details (optional)" value={details} onChangeText={setDetails} maxLength={daily ? 500 : 1000} multiline />
      <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 8 }}>Your manager is told. Only they can change or delete it.</Text>
      <Button title="Add task" busy={busy} disabled={title.trim().length === 0 || badDay} onPress={() => void save()} />
      <Button title="Cancel" variant="ghost" disabled={busy} onPress={() => { setOpen(false); setFail(null); }} />
    </Card>
  );
}
