import { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import type { ChecklistAssignment, ChecklistItem, ChecklistRecurrence } from '@arna/validation';
import { Badge, Button, Card, Chip, ChipRow, ErrorBanner, Field, Loading, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function describeRule(r: ChecklistRecurrence): string {
  switch (r.kind) {
    case 'daily': return 'Every working day';
    case 'weekdays': return r.days.map((d) => DAYS[d]).join(', ');
    case 'weekly': return `Every ${DAYS[r.day]}`;
    case 'as_required': return 'As required (sent from the web)';
    case 'monthly': return `Monthly, day ${r.day}`;
  }
}

type Draft = { title: string; instructions: string; recurrence: ChecklistRecurrence; targetTime: string; isRequired: boolean };
/** What this person really gets: their own settings for a task win over the item's. */
const draftOf = (i: ChecklistItem, a: ChecklistAssignment): Draft => ({
  title: i.title, instructions: i.instructions ?? '', recurrence: a.recurrence ?? i.recurrence,
  targetTime: a.targetTime ?? i.targetTime ?? '', isRequired: a.isRequired ?? i.isRequired,
});

function TaskForm({ draft, busy, onSave, onCancel }: { draft: Draft; busy: boolean; onSave: (d: Draft) => void; onCancel: () => void }) {
  const [v, setV] = useState(draft);
  const [monthDay, setMonthDay] = useState(draft.recurrence.kind === 'monthly' ? String(draft.recurrence.day) : '1');
  const r = v.recurrence;
  const day = Number(monthDay);
  const invalid = !v.title.trim() || (r.kind === 'weekdays' && r.days.length === 0) || (r.kind === 'monthly' && !(Number.isInteger(day) && day >= 1 && day <= 31));
  const rule = (recurrence: ChecklistRecurrence) => setV({ ...v, recurrence });
  return (
    <View style={{ backgroundColor: colors.subtle, borderRadius: 12, padding: 12, marginTop: 8 }}>
      <Field label="Task" value={v.title} onChangeText={(title) => setV({ ...v, title })} maxLength={120} />
      <Field label="Instructions (optional)" value={v.instructions} onChangeText={(instructions) => setV({ ...v, instructions })} maxLength={500} multiline />
      <Text style={{ color: colors.muted, marginBottom: 4 }}>Repeats</Text>
      <ChipRow>
        <Chip label="Every working day" selected={r.kind === 'daily'} onPress={() => rule({ kind: 'daily' })} />
        <Chip label="Chosen days" selected={r.kind === 'weekdays'} onPress={() => rule({ kind: 'weekdays', days: [1, 2, 3, 4, 5] })} />
        <Chip label="Weekly" selected={r.kind === 'weekly'} onPress={() => rule({ kind: 'weekly', day: 1 })} />
        <Chip label="Monthly" selected={r.kind === 'monthly'} onPress={() => rule({ kind: 'monthly', day: 1 })} />
      </ChipRow>
      {r.kind === 'weekdays' ? (
        <ChipRow>{DAYS.map((d, i) => <Chip key={d} label={d} selected={r.days.includes(i)} onPress={() => rule({ kind: 'weekdays', days: r.days.includes(i) ? r.days.filter((x) => x !== i) : [...r.days, i] })} />)}</ChipRow>
      ) : null}
      {r.kind === 'weekly' ? <ChipRow>{DAYS.map((d, i) => <Chip key={d} label={d} selected={r.day === i} onPress={() => rule({ kind: 'weekly', day: i })} />)}</ChipRow> : null}
      {r.kind === 'monthly' ? <Field label="Day of month (1 to 31)" value={monthDay} onChangeText={setMonthDay} keyboardType="number-pad" maxLength={2} /> : null}
      <Field label="Time (optional, 24-hour like 09:30)" value={v.targetTime} onChangeText={(targetTime) => setV({ ...v, targetTime })} maxLength={5} keyboardType="numbers-and-punctuation" />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 }}>
        <Text style={{ color: colors.ink, flex: 1 }}>Must be done before check-out</Text>
        <Switch value={v.isRequired} onValueChange={(isRequired) => setV({ ...v, isRequired })} accessibilityLabel="Required before check-out" />
      </View>
      <Button title="Save changes" busy={busy} disabled={invalid} onPress={() => onSave({ ...v, recurrence: r.kind === 'monthly' ? { kind: 'monthly', day } : r })} />
      <Button title="Cancel" variant="ghost" onPress={onCancel} />
    </View>
  );
}

/** One person's own checklist: add, change and delete their repeating tasks. Nobody else's tasks appear here. */
export function PersonTasks({ employeeId, name }: Readonly<{ employeeId: string; name: string }>) {
  const { checklists } = useServices();
  const { data, error, loading, reload } = useAsync(async () => {
    const [items, assignments] = await Promise.all([checklists.listItems(), checklists.listAssignments()]);
    return { items, assignments };
  }, [employeeId]);
  const [today, setToday] = useState(true);
  const [title, setTitle] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>, done: () => void) {
    setBusy(true); setFail(null);
    try { await fn(); done(); await reload({ silent: true }); } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }

  const tasks = (data?.assignments ?? []).filter((a) => a.employeeId === employeeId).flatMap((a) => {
    const item = data?.items.find((i) => i.id === a.itemId);
    return item && item.status !== 'inactive' && item.recurrence.kind !== 'as_required' ? [{ item, d: draftOf(item, a) }] : [];
  }).sort((a, b) => (a.d.targetTime || '99').localeCompare(b.d.targetTime || '99') || a.d.title.localeCompare(b.d.title));

  return (
    <Card>
      <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16, marginBottom: 8 }}>{name}&apos;s checklist{data ? ` (${tasks.length})` : ''}</Text>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
        <Text style={{ color: colors.ink, flex: 1 }}>Change today&apos;s list too</Text>
        <Switch value={today} onValueChange={setToday} accessibilityLabel="Change today's list too" />
      </View>
      <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 10 }}>{today ? 'Adds, edits and deletes show today. Ticked tasks and past days stay as they were.' : 'Adds, edits and deletes start tomorrow. Today stays as it is.'}</Text>
      <Field label="New task" value={title} onChangeText={setTitle} maxLength={120} placeholder="e.g. Water the plants" />
      <Button title="Add task" icon="add-outline" disabled={busy || !title.trim()} onPress={() => void run(() => checklists.savePersonTask({ employeeId, title, today }), () => setTitle(''))} />
      {loading && !data ? <Loading /> : null}
      {data && tasks.length === 0 ? <Text style={{ color: colors.muted, marginTop: 10 }}>No tasks yet. Write the first one above.</Text> : null}
      {tasks.map(({ item, d }) => (
        <View key={item.id} style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: 10, marginTop: 6 }}>
          <Text style={{ color: colors.ink, fontWeight: '600' }}>{d.title}</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>{describeRule(d.recurrence)}{d.targetTime ? ` · by ${d.targetTime}` : ''}{d.isRequired ? '' : ' · optional'}</Text>
          {d.instructions ? <Text style={{ color: colors.muted, fontSize: 12 }}>{d.instructions}</Text> : null}
          {item.status === 'paused' ? <Badge text="Paused" tone="warn" icon={null} /> : null}
          {editing === item.id ? (
            <TaskForm draft={d} busy={busy} onCancel={() => setEditing(null)} onSave={(v) => void run(
              () => checklists.savePersonTask({ employeeId, itemId: item.id, title: v.title, instructions: v.instructions || null, recurrence: v.recurrence, targetTime: v.targetTime.trim() || null, isRequired: v.isRequired, today }),
              () => setEditing(null))} />
          ) : deleting === item.id ? (
            <View>
              <Text style={{ color: colors.ink, marginTop: 6 }}>Delete this task for {name}?</Text>
              <Button title="Yes, delete" variant="dangerOutline" busy={busy} onPress={() => void run(() => checklists.removePersonTask({ employeeId, itemId: item.id, today }), () => setDeleting(null))} />
              <Button title="Keep" variant="ghost" onPress={() => setDeleting(null)} />
            </View>
          ) : (
            <ChipRow>
              <Chip label="Edit" selected={false} onPress={() => { setEditing(item.id); setDeleting(null); }} />
              <Chip label="Delete" selected={false} onPress={() => { setDeleting(item.id); setEditing(null); }} />
            </ChipRow>
          )}
        </View>
      ))}
    </Card>
  );
}
