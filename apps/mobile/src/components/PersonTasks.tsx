import { useRef, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { addDays, formatDateShort, istDate } from '@arna/business-logic';
import { taskStartsToday } from '@arna/shared';
import { describeTaskChange, describeTaskRule } from '@arna/services';
import type { ChecklistAssignment, ChecklistItem, ChecklistRecurrence } from '@arna/validation';
import { Button, Card, Chip, ChipRow, ErrorBanner, Field, Loading, ProgressBar, colors } from './ui';
import { SubtaskEditor, SubtaskList } from './Subtasks';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useSession } from '../session';
import { useAsync, useReloadOnFocus } from '../useAsync';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const day = (d: string) => formatDateShort(d);

const SECTIONS = [
  { kind: 'daily', title: 'Daily', hint: 'Every working day' },
  { kind: 'monthly', title: 'Monthly', hint: 'Once a month, the 15th unless you change it. All monthly tasks show in their daily list on the 15th' },
  { kind: 'as_required', title: 'As required (optional)', hint: 'Shows only when you press Send today' },
] as const;
type Kind = (typeof SECTIONS)[number]['kind'];
const kindOf = (r: ChecklistRecurrence): Kind => (r.kind === 'monthly' || r.kind === 'as_required' ? r.kind : 'daily');

export const describeRule = describeTaskRule;

/** The rule a task gets when it is moved to another list; monthly starts on the 15th. */
const ruleFor = (kind: Kind): ChecklistRecurrence => (kind === 'monthly' ? { kind, day: 15 } : { kind });

type Draft = { title: string; instructions: string; steps: string[]; recurrence: ChecklistRecurrence; targetTime: string; isRequired: boolean };
/** What this person really gets: their own settings for a task win over the item's. */
const draftOf = (i: ChecklistItem, a: ChecklistAssignment): Draft => ({
  title: i.title, instructions: i.instructions ?? '', steps: i.steps ?? [], recurrence: a.recurrence ?? i.recurrence,
  targetTime: a.targetTime ?? i.targetTime ?? '', isRequired: a.isRequired ?? i.isRequired,
});

function TaskForm({ draft, busy, onSave, onCancel }: { draft: Draft; busy: boolean; onSave: (d: Draft) => void; onCancel: () => void }) {
  const [v, setV] = useState(draft);
  const [monthDay, setMonthDay] = useState(draft.recurrence.kind === 'monthly' ? String(draft.recurrence.day) : '15');
  const r = v.recurrence;
  const day = Number(monthDay);
  const invalid = !v.title.trim() || (r.kind === 'weekdays' && r.days.length === 0) || (r.kind === 'monthly' && !(Number.isInteger(day) && day >= 1 && day <= 31));
  const rule = (recurrence: ChecklistRecurrence) => setV({ ...v, recurrence });
  return (
    <View style={{ backgroundColor: colors.subtle, borderRadius: 12, padding: 12, marginTop: 8 }}>
      <Field label="Task" value={v.title} onChangeText={(title) => setV({ ...v, title })} maxLength={120} />
      <Field label="Description" value={v.instructions} onChangeText={(instructions) => setV({ ...v, instructions })} maxLength={500} multiline />
      <SubtaskEditor value={v.steps} onChange={(steps) => setV({ ...v, steps })} />
      <Text style={{ color: colors.muted, marginBottom: 4 }}>Goes in</Text>
      <ChipRow>
        {(['daily', 'monthly', 'as_required'] as const).map((k) => (
          <Chip key={k} label={{ daily: 'Daily', monthly: 'Monthly', as_required: 'As required' }[k]} selected={kindOf(r) === k}
            onPress={() => { if (kindOf(r) !== k) { rule(ruleFor(k)); setMonthDay('15'); } }} />
        ))}
      </ChipRow>
      {kindOf(r) === 'daily' ? (
        <>
          <Text style={{ color: colors.muted, marginBottom: 4 }}>Repeats</Text>
          <ChipRow>
            <Chip label="Every working day" selected={r.kind === 'daily'} onPress={() => rule({ kind: 'daily' })} />
            <Chip label="Chosen days" selected={r.kind === 'weekdays'} onPress={() => rule({ kind: 'weekdays', days: [1, 2, 3, 4, 5] })} />
            <Chip label="Weekly" selected={r.kind === 'weekly'} onPress={() => rule({ kind: 'weekly', day: 1 })} />
          </ChipRow>
        </>
      ) : null}
      {r.kind === 'weekdays' ? (
        <ChipRow>{DAYS.map((d, i) => <Chip key={d} label={d} selected={r.days.includes(i)} onPress={() => rule({ kind: 'weekdays', days: r.days.includes(i) ? r.days.filter((x) => x !== i) : [...r.days, i] })} />)}</ChipRow>
      ) : null}
      {r.kind === 'weekly' ? <ChipRow>{DAYS.map((d, i) => <Chip key={d} label={d} selected={r.day === i} onPress={() => rule({ kind: 'weekly', day: i })} />)}</ChipRow> : null}
      {r.kind === 'monthly' ? <Field label="Day of month (1 to 31)" value={monthDay} onChangeText={setMonthDay} keyboardType="number-pad" maxLength={2} /> : null}
      <Field label="Time (optional, 24-hour like 09:30)" value={v.targetTime} onChangeText={(targetTime) => setV({ ...v, targetTime })} maxLength={5} keyboardType="numbers-and-punctuation" />
      {r.kind !== 'as_required' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 }}>
          <Text style={{ color: colors.ink, flex: 1 }}>Required: managers are told if it is left at check-out</Text>
          <Switch value={v.isRequired} onValueChange={(isRequired) => setV({ ...v, isRequired })} accessibilityLabel="Required task" />
        </View>
      ) : null}
      <Button title="Save changes" busy={busy} disabled={invalid} onPress={() => onSave({ ...v, recurrence: r.kind === 'monthly' ? { kind: 'monthly', day } : r })} />
      <Button title="Cancel" variant="ghost" onPress={onCancel} />
    </View>
  );
}

type NewOne = { title: string; instructions: string | null; steps: string[]; recurrence: ChecklistRecurrence };

function AddRow({ kind, busy, onAdd }: { kind: Kind; busy: boolean; onAdd: (task: NewOne, done: () => void) => void }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [steps, setSteps] = useState<string[]>([]);
  const [monthDay, setMonthDay] = useState('15'); // the monthly task day
  const n = Number(monthDay);
  const ok = !!title.trim() && (kind !== 'monthly' || (Number.isInteger(n) && n >= 1 && n <= 31));
  const name = kind === 'as_required' ? 'as required' : kind;
  return (
    <View style={{ marginTop: 8 }}>
      <Field label={`New ${name} task`} value={title} onChangeText={setTitle} maxLength={120} />
      {title.trim() ? (
        <>
          <Field label="Description" value={description} onChangeText={setDescription} maxLength={500} multiline />
          <SubtaskEditor value={steps} onChange={setSteps} />
        </>
      ) : null}
      {kind === 'monthly' ? <Field label="Day of month (1 to 31)" value={monthDay} onChangeText={setMonthDay} keyboardType="number-pad" maxLength={2} /> : null}
      <Button title={`Add ${name} task`} variant="secondary" icon="add-outline" disabled={busy || !ok}
        onPress={() => onAdd({ title, instructions: description.trim() || null, steps, recurrence: kind === 'monthly' ? { kind, day: n } : { kind } },
          () => { setTitle(''); setDescription(''); setSteps([]); })} />
    </View>
  );
}

/** One person's own checklist: daily, monthly and as-required tasks, with the record of every change. */
export function PersonTasks({ employeeId, name }: Readonly<{ employeeId: string; name: string }>) {
  const { checklists } = useServices();
  const { session } = useSession();
  const { data, error, loading, reload } = useAsync(async () => {
    const [list, todays] = await Promise.all([checklists.listPersonTasks(employeeId), checklists.listOccurrences({ date: istDate(), employeeId })]);
    return { list, todays };
  }, [employeeId]);
  useReloadOnFocus(reload); // their ticks show by themselves
  const [showToday, setShowToday] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  // the change record is only fetched when someone opens it
  const history = useAsync(async () => (showHistory ? checklists.listTaskChanges(employeeId) : null), [employeeId, showHistory]);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const saving = useRef(false); // a second tap before the screen redraws must not send twice
  async function run(fn: () => Promise<unknown>, done: () => void) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true); setFail(null); setNote(null);
    try { await fn(); done(); } catch (e) { setFail(errorMessage(e)); }
    // also after a failure: if only the answer was lost, the list still shows what was really saved
    await reload({ silent: true });
    if (showHistory) await history.reload({ silent: true });
    saving.current = false;
    setBusy(false);
  }
  const send = (itemId: string) => run(async () => {
    const r = await checklists.sendAsRequired({ itemId, employeeIds: [employeeId] });
    setNote(r.sent ? 'Sent for today.' : r.already ? "Already on today's list." : 'Not sent: not working today.');
  }, () => undefined);

  const today = istDate();
  const todays = (data?.todays ?? []).filter((o) => o.status !== 'waived' && (o.source !== 'as_required' || o.status === 'completed'));
  const doneToday = todays.filter((o) => o.status === 'completed').length;
  const tasks = (data?.list ?? []).filter((t) => t.item.status !== 'inactive')
    .map(({ item, assignment: a }) => ({ item, a, d: draftOf(item, a) }))
    .sort((a, b) => (a.d.targetTime || '99').localeCompare(b.d.targetTime || '99') || a.d.title.localeCompare(b.d.title));

  return (
    <Card>
      <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>{name}&apos;s checklist</Text>
      <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 8 }}>Add, edit or delete below. {taskStartsToday(session?.role, today) ? 'Changes show today. A task already done today stays on the list.' : `Changes start tomorrow (${day(addDays(today, 1))}); today’s list stays the same.`}</Text>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {note ? <Text accessibilityLiveRegion="polite" style={{ color: colors.ok, marginBottom: 6 }}>{note}</Text> : null}
      {loading && !data ? <Loading /> : null}
      {data ? (
        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: 10 }}>
          <Text style={{ color: colors.ink, fontWeight: '700' }}>{todays.length === 0 ? 'Today: no list yet' : `Today: ${doneToday} of ${todays.length} done`}</Text>
          {todays.length > 0 ? (
            <>
              <View style={{ marginTop: 8 }}><ProgressBar done={doneToday} total={todays.length} label="Done today" /></View>
              <Button title={showToday ? "Hide today's list" : "See today's list"} variant="ghost" onPress={() => setShowToday((v) => !v)} />
              {showToday ? todays.map((o) => (
                <View key={o.id} style={{ paddingVertical: 3 }}>
                  <Text style={{ color: o.status === 'completed' ? colors.ok : colors.ink }}>{o.status === 'completed' ? '✓' : '○'} {o.title}</Text>
                  <SubtaskList steps={o.steps ?? []} done={o.stepsDone} />
                </View>
              )) : null}
            </>
          ) : null}
        </View>
      ) : null}
      {SECTIONS.map((s) => {
        const list = tasks.filter((t) => kindOf(t.d.recurrence) === s.kind);
        return (
          <View key={s.kind} style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: 10 }}>
            <Text style={{ color: colors.ink, fontWeight: '700' }}>{s.title} ({list.length})</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{s.hint}</Text>
            {list.map(({ item, a, d }) => (
              <View key={item.id} style={{ paddingTop: 10 }}>
                <Text style={{ color: colors.ink }}>{d.title}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>
                  {[d.recurrence.kind === 'daily' || d.recurrence.kind === 'as_required' ? null : describeTaskRule(d.recurrence), d.targetTime ? `by ${d.targetTime}` : null,
                    d.isRequired || s.kind === 'as_required' ? null : 'optional', a.startsOn && a.startsOn > today ? `from ${day(a.startsOn)}` : null].filter(Boolean).join(' · ')}
                </Text>
                {d.instructions ? <Text style={{ color: colors.muted, fontSize: 12 }}>{d.instructions}</Text> : null}
                {editing !== item.id && d.steps.length > 0 ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{d.steps.map((x) => `• ${x}`).join('\n')}</Text> : null}
                {editing === item.id ? (
                  <TaskForm draft={d} busy={busy} onCancel={() => setEditing(null)} onSave={(v) => void run(
                    () => checklists.savePersonTask({ employeeId, itemId: item.id, title: v.title, instructions: v.instructions || null, steps: v.steps, recurrence: v.recurrence, targetTime: v.targetTime.trim() || null, isRequired: v.isRequired }),
                    () => setEditing(null))} />
                ) : deleting === item.id ? (
                  <View>
                    <Text style={{ color: colors.ink, marginTop: 6 }}>Delete this task for {name}?</Text>
                    <Button title="Yes, delete" variant="dangerOutline" busy={busy} onPress={() => void run(() => checklists.removePersonTask({ employeeId, itemId: item.id }), () => setDeleting(null))} />
                    <Button title="Keep" variant="ghost" onPress={() => setDeleting(null)} />
                  </View>
                ) : (
                  <ChipRow>
                    {s.kind === 'as_required' ? <Chip label="Send today" selected={false} onPress={() => void send(item.id)} /> : null}
                    <Chip label="Edit" selected={false} onPress={() => { setEditing(item.id); setDeleting(null); }} />
                    <Chip label="Delete" selected={false} onPress={() => { setDeleting(item.id); setEditing(null); }} />
                  </ChipRow>
                )}
              </View>
            ))}
            <AddRow kind={s.kind} busy={busy} onAdd={(task, done) => void run(() => checklists.savePersonTask({ employeeId, ...task }), done)} />
          </View>
        );
      })}
      <Button title={showHistory ? 'Hide change history' : 'Change history'} variant="ghost" onPress={() => setShowHistory((v) => !v)} />
      {showHistory && history.loading && !history.data ? <Loading /> : null}
      {showHistory && history.error ? <ErrorBanner message={errorMessage(history.error)} /> : null}
      {showHistory ? history.data?.map((c) => (
        <View key={c.id} style={{ paddingVertical: 6 }}>
          <Text style={{ color: colors.ink, fontSize: 13 }}>{describeTaskChange(c)}</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>{formatDateShort(istDate(new Date(c.at)))} {new Date(c.at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })} · {c.actorName} · from {day(c.effectiveOn)}</Text>
        </View>
      )) : null}
    </Card>
  );
}
