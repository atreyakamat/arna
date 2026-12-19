import { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { istDate } from '@arna/business-logic';
import { MAX_OVERDUE_REMINDERS, type AssignedItem } from '@arna/validation';
import { Button, Chip, ChipRow, ErrorBanner, Field, colors } from './ui';
import { DateField } from './DateField';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

/** SOW 5.5 and 5.6 for one task: reminder settings, the task it follows up, and a new linked follow-up task. */
export function FollowUpPanel({ item, onChanged }: { item: AssignedItem; onChanged: () => void }) {
  const { assigned } = useServices();
  const { data, error, reload } = useAsync(() => assigned.links(item.id), [item.id]);
  const [enabled, setEnabled] = useState(item.followUpEnabled);
  const [max, setMax] = useState(item.maxOverdueReminders);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const name = item.assigneeName ?? 'the person';

  async function saveReminders() {
    setBusy(true); setFail(null); setNote(null);
    try {
      await assigned.setFollowUp({ id: item.id, enabled, maxOverdueReminders: max });
      setNote('Reminders saved.');
      onChanged();
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }
  async function addFollowUp() {
    setBusy(true); setFail(null); setNote(null);
    try {
      await assigned.createFollowUp({ parentId: item.id, title, dueDate: due || null });
      setTitle(''); setDue('');
      setNote('Follow-up sent.');
      await reload({ silent: true });
      onChanged();
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }

  return (
    <View style={{ marginTop: 8, gap: 8 }}>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {data?.parent ? <Text style={{ color: colors.ink, fontWeight: '700' }}>{`Follows up: ${data.parent.title}`}</Text> : null}
      {data && data.followUps.length > 0 ? (
        <View>
          <Text style={{ color: colors.ink, fontWeight: '700' }}>Follow-ups of this task</Text>
          {data.followUps.map((f) => <Text key={f.id} style={{ color: colors.muted }}>{`• ${f.title}${f.dueDate ? ` · due ${f.dueDate}` : ''}`}</Text>)}
        </View>
      ) : null}
      {item.kind !== 'info' ? (
        <View>
          <Text style={{ color: colors.ink, fontWeight: '700', marginBottom: 4 }}>Reminders</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <Text style={{ color: colors.ink, flex: 1 }}>{`Remind ${name} about the deadline`}</Text>
            <Switch value={enabled} onValueChange={setEnabled} accessibilityLabel={`Remind ${name} about the deadline`} />
          </View>
          <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 6 }}>
            {`A heads-up the day before, a message on the day, then reminders while it is overdue. They arrive during ${name}'s working hours only. ${item.dueDate ? '' : 'This task has no deadline, so nothing is sent.'}`}
          </Text>
          <Text style={{ color: colors.ink, marginBottom: 4 }}>Overdue reminders</Text>
          {enabled ? (
            <ChipRow>
              {Array.from({ length: MAX_OVERDUE_REMINDERS + 1 }, (_, n) => <Chip key={n} label={String(n)} selected={max === n} onPress={() => setMax(n)} />)}
            </ChipRow>
          ) : null}
          <Button title="Save reminders" variant="secondary" busy={busy} onPress={() => void saveReminders()} />
        </View>
      ) : null}
      <View>
        <Text style={{ color: colors.ink, fontWeight: '700', marginBottom: 4 }}>{`Add a follow-up task for ${name}`}</Text>
        <Field label="Follow-up title" value={title} onChangeText={setTitle} maxLength={120} />
        <DateField label="Follow-up due date" value={due} onChange={setDue} min={istDate()} optional />
        <Button title="Add follow-up" busy={busy} disabled={title.trim().length === 0} onPress={() => void addFollowUp()} />
      </View>
      {note ? <Text accessibilityLiveRegion="polite" style={{ color: colors.onOkBg, backgroundColor: colors.okBg, padding: 10, borderRadius: 10 }}>{note}</Text> : null}
    </View>
  );
}
