import { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { istDate } from '@arna/business-logic';
import type { AssignedItem } from '@arna/validation';
import { DateField } from './DateField';
import { SubtaskEditor } from './Subtasks';
import { Button, ErrorBanner, Field, Segmented, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';

/** Change a task after giving it. The person is told. */
export function EditTask({ item, onDone }: { item: AssignedItem; onDone: (saved: boolean) => void }) {
  const { assigned } = useServices();
  const [title, setTitle] = useState(item.title);
  const [details, setDetails] = useState(item.details ?? '');
  const [steps, setSteps] = useState(item.steps ?? []);
  const [due, setDue] = useState(item.dueDate ?? '');
  const [priority, setPriority] = useState(item.priority);
  const [required, setRequired] = useState(item.isRequired);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);

  async function save() {
    setBusy(true); setFail(null);
    try {
      await assigned.update({ id: item.id, title, details: details.trim() || null, dueDate: due || null, priority, isRequired: required, steps });
      onDone(true);
    } catch (e) { setFail(errorMessage(e)); setBusy(false); }
  }

  return (
    <View style={{ marginTop: 10, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10 }}>
      <ErrorBanner message={fail} />
      <Field label="Title" value={title} onChangeText={setTitle} maxLength={120} />
      <Field label="Description" value={details} onChangeText={setDetails} maxLength={1000} multiline />
      {item.kind !== 'info' ? <SubtaskEditor value={steps} onChange={setSteps} /> : null}
      <DateField label="Deadline" value={due} onChange={setDue} min={istDate()} optional />
      <Segmented value={priority} onChange={setPriority} options={[{ value: 'normal', label: 'Normal' }, { value: 'high', label: 'Urgent' }]} />
      {item.kind !== 'info' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <Text style={{ color: colors.ink }}>Required: managers are told if it is left at check-out</Text>
          <Switch value={required} onValueChange={setRequired} accessibilityLabel="Required task" />
        </View>
      ) : null}
      <Button title="Save changes" busy={busy} disabled={!title.trim()} onPress={() => void save()} />
      <Button title="Cancel" variant="ghost" onPress={() => onDone(false)} />
    </View>
  );
}
