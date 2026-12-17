import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Chip, ChipRow, Field, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

/** Pick a department, or make a new one on the spot. */
export function DepartmentPicker({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const { departments } = useServices();
  const list = useAsync(() => departments.list());
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await departments.create(name);
      await list.reload({ silent: true });
      onChange(created);
      setAdding(false);
      setName('');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ fontWeight: '600', color: colors.ink, marginBottom: 6 }}>Department</Text>
      <ChipRow>
        <Chip label="None" selected={value === ''} onPress={() => !disabled && onChange('')} />
        {(list.data ?? []).map((d) => <Chip key={d} label={d} selected={value === d} onPress={() => !disabled && onChange(d)} />)}
        {disabled ? null : <Chip label="+ New" selected={adding} onPress={() => setAdding((a) => !a)} />}
      </ChipRow>
      {adding ? (
        <View>
          <Field label="New department name" value={name} onChangeText={setName} maxLength={80} placeholder="e.g. Housekeeping" error={error ?? undefined} />
          <Button title="Add department" icon="add" onPress={() => void add()} busy={busy} disabled={!name.trim()} />
        </View>
      ) : null}
    </View>
  );
}
