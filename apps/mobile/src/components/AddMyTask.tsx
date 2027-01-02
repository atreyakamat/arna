import { useState } from 'react';
import { Text, View } from 'react-native';
import { CheckedOutNotice, type TaskLock } from './CheckedOutNotice';
import { Button, Card, Chip, ChipRow, ErrorBanner, Field, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';

export type OwnKind = 'daily' | 'monthly' | 'as_required';
const KINDS: readonly { value: OwnKind; label: string }[] = [
  { value: 'daily', label: 'Daily' }, { value: 'as_required', label: 'As required' }, { value: 'monthly', label: 'Monthly' },
];

/**
 * Staff add a task for themselves. With `kind` it is a repeating one, set to that list at first: it waits until a manager
 * approves it (0083). Without, it is a one-time task (0071). Staff cannot change or delete either afterwards.
 */
export function AddMyTask({ kind: start, lock = null, onAdded }: Readonly<{ kind?: OwnKind; lock?: TaskLock; onAdded: (kind?: OwnKind) => void }>) {
  const { assigned, checklists } = useServices();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [kind, setKind] = useState<OwnKind>(start ?? 'daily');
  const [monthDay, setMonthDay] = useState('15');
  const day = Number(monthDay);
  const monthly = !!start && kind === 'monthly';
  const badDay = monthly && !(Number.isInteger(day) && day >= 1 && day <= 31);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setFail(null);
    try {
      const note = details.trim() || null;
      await (start ? checklists.addMyDailyTask({ title, instructions: note, kind, day: monthly ? day : null }) : assigned.addMine({ title, details: note }));
      setTitle('');
      setDetails('');
      setKind(start ?? 'daily');
      setMonthDay('15');
      setOpen(false);
      onAdded(start ? kind : undefined);
    } catch (e) {
      setFail(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!open) return <View style={{ marginBottom: 12 }}><Button title="Add a task" icon="add" variant="secondary" onPress={() => setOpen(true)} /></View>;
  return (
    <Card>
      <CheckedOutNotice lock={lock} />
      <Field label="Task" value={title} onChangeText={setTitle} maxLength={120} />
      {start ? (
        <ChipRow>
          {KINDS.map((k) => <Chip key={k.value} label={k.label} selected={kind === k.value} onPress={() => setKind(k.value)} />)}
        </ChipRow>
      ) : null}
      {monthly ? <Field label="Day of the month (1-31)" value={monthDay} onChangeText={setMonthDay} keyboardType="number-pad" maxLength={2} /> : null}
      <Field label="Details (optional)" value={details} onChangeText={setDetails} maxLength={start ? 500 : 1000} multiline />
      <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 8 }}>
        {start ? 'It shows in your list as not approved until a manager approves it. Only they can change or delete it.' : 'Your manager is told. Only they can change or delete it.'}
      </Text>
      <ErrorBanner message={fail} />
      <Button title="Add task" busy={busy} disabled={lock !== null || title.trim().length === 0 || badDay} onPress={() => void save()} />
      <Button title="Cancel" variant="ghost" disabled={busy} onPress={() => { setOpen(false); setFail(null); }} />
    </Card>
  );
}
