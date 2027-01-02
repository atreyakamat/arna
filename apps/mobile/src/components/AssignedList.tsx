import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { formatDateShort, istDate } from '@arna/business-logic';
import { ASSIGNED_ITEM_STATUS_LABEL, isItemActive, itemBlocksCheckout, type AssignedItem } from '@arna/validation';
import { CheckedOutNotice, type TaskLock } from './CheckedOutNotice';
import { SubtaskList } from './Subtasks';
import { RowErrorText, type RowError } from './TickBox';
import { TaskChat } from './TaskChat';
import { Badge, Button, Card, Empty, ErrorBanner, Field, Icon, Loading, colors, type Tone } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

/** At most two labels: what makes it pressing, then where it stands. Everything else is in the line under the title. */
function labels(x: AssignedItem, today: string): { text: string; tone: Tone }[] {
  const overdue = x.dueDate !== null && x.dueDate < today;
  const out: { text: string; tone: Tone }[] = [];
  if (x.status === 'changes_requested') out.push({ text: ASSIGNED_ITEM_STATUS_LABEL[x.status], tone: 'bad' });
  if (overdue) out.push({ text: `Late · was due ${formatDateShort(x.dueDate!)}`, tone: 'bad' });
  if (x.priority === 'high') out.push({ text: 'Urgent', tone: 'bad' });
  if (x.dueDate !== null && !overdue) out.push({ text: x.dueDate === today ? 'Due today' : `Due ${formatDateShort(x.dueDate)}`, tone: x.dueDate === today ? 'warn' : 'neutral' });
  if (x.status === 'accepted' || x.status === 'in_progress') out.push({ text: ASSIGNED_ITEM_STATUS_LABEL[x.status], tone: 'info' });
  return out.slice(0, 2);
}

/** "Follow-up from Arpan · optional · needs approval" */
function about(x: AssignedItem): string {
  const from = x.assignedById === x.assigneeId ? 'Added by you' : x.assignedByName ? `From ${x.assignedByName}` : null;
  const who = x.kind === 'follow_up' ? (x.assignedByName ? `Follow-up from ${x.assignedByName}` : 'Follow-up') : x.kind === 'info' ? (x.assignedByName ? `For your information, from ${x.assignedByName}` : 'For your information') : from;
  return [who, x.isRequired || x.kind === 'info' ? null : 'optional', x.requiresApproval ? 'needs approval when done' : null].filter(Boolean).join(' · ');
}

/** Opens the chat and photos of one task. */
function ChatButton({ title, open, onPress }: Readonly<{ title: string; open: boolean; onPress: () => void }>) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${open ? 'Hide chat' : 'Chat and photos'}: ${title}`} onPress={onPress}
      style={{ minHeight: 48, minWidth: 84, marginTop: 4, paddingHorizontal: 14, borderRadius: 24, borderWidth: 1.5, borderColor: open ? colors.accent : colors.outline, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
      <Icon name={open ? 'chatbubble' : 'chatbubble-outline'} color={colors.accent} size={18} />
      <Text style={{ color: colors.accent, fontWeight: '700' }}>{open ? 'Hide' : 'Chat'}</Text>
    </Pressable>
  );
}

/** Tasks, follow-ups and information that a manager gave this person. Finish a task with an optional note; read information with "Got it". */
export function AssignedList({ version = 0, onChanged, focusId, emptyText, lock = null }: { version?: number; onChanged?: () => void; focusId?: string; emptyText?: string; lock?: TaskLock }) {
  const { assigned } = useServices();
  const { data, error, reload } = useAsync(() => assigned.listMine(), [version]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [chatId, setChatId] = useState<string | null>(focusId ?? null);
  useEffect(() => { if (focusId) setChatId(focusId); }, [focusId]);
  const [note, setNote] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fail, setFail] = useState<RowError | null>(null);
  const today = istDate();

  async function step(x: AssignedItem, action: 'accept' | 'start') {
    setBusyId(x.id);
    setFail(null);
    try {
      await (action === 'accept' ? assigned.accept(x.id) : assigned.start(x.id));
      await reload({ silent: true });
      onChanged?.();
    } catch (e) {
      setFail({ id: x.id, message: errorMessage(e) });
    } finally {
      setBusyId(null);
    }
  }

  const [busyStep, setBusyStep] = useState<{ id: string; step: string } | null>(null);

  async function tick(x: AssignedItem, subtask: string, done: boolean) {
    setBusyStep({ id: x.id, step: subtask });
    setFail(null);
    try {
      await assigned.tickStep(x.id, subtask, done);
      await reload({ silent: true });
    } catch (e) {
      setFail({ id: x.id, message: errorMessage(e) });
      await reload({ silent: true }).catch(() => undefined);
    } finally {
      setBusyStep(null);
    }
  }

  async function finish(x: AssignedItem, withNote: string | null) {
    setBusyId(x.id);
    setFail(null);
    try {
      await assigned.complete({ id: x.id, note: withNote });
      setOpenId(null);
      setNote('');
      await reload({ silent: true });
      onChanged?.();
    } catch (e) {
      setFail({ id: x.id, message: errorMessage(e) });
      await reload({ silent: true }).catch(() => undefined);
    } finally {
      setBusyId(null);
    }
  }

  if (!data && !error) return emptyText ? <Loading /> : null;
  const open = (data?.filter((x) => isItemActive(x.status)) ?? []).sort((a, b) =>
    Number(b.status === 'changes_requested') - Number(a.status === 'changes_requested')
    || Number(b.priority === 'high') - Number(a.priority === 'high') || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
  const waiting = data?.filter((x) => x.status === 'submitted') ?? [];
  const done = data?.filter((x) => x.status === 'done') ?? [];
  // nothing was ever given: stay out of the way on Home, but never leave a whole tab blank
  if (data?.length === 0) return emptyText ? <Empty title={emptyText} hint="Tasks your manager sends you appear here." /> : null;
  const shut = (x: AssignedItem) => lock !== null && x.kind !== 'info'; // information can be read at any time
  /** The one thing to do next: accept it, start it, finish it. */
  const main = (x: AssignedItem, left: number) => {
    const busy = busyId === x.id;
    if (x.kind === 'info') return <Button title="Got it" icon="checkmark" busy={busy} onPress={() => void finish(x, null)} />;
    if (x.status === 'open') return <Button title="Accept" busy={busy} disabled={shut(x)} onPress={() => void step(x, 'accept')} />;
    if (x.status === 'accepted' || x.status === 'changes_requested') return <Button title="Start" icon="play-outline" busy={busy} disabled={shut(x)} onPress={() => void step(x, 'start')} />;
    return <Button title="Done" icon="checkmark" disabled={shut(x) || busyId !== null || left > 0} onPress={() => { setOpenId(x.id); setNote(''); }} />;
  };
  const mustDo = open.filter((x) => itemBlocksCheckout(x, today)).length;

  return (
    <Card>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>Your one-time tasks</Text>
        <Text style={{ color: colors.accent, fontWeight: '700' }}>{open.length} open</Text>
      </View>
      <Text style={{ color: mustDo > 0 ? colors.warn : colors.ok, marginTop: 2, marginBottom: 6 }}>
        {open.length === 0 ? 'All done. Nice.' : mustDo > 0 ? `${mustDo} to finish today` : 'Nothing you must finish today'}
      </Text>
      <CheckedOutNotice lock={lock} />
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {open.map((x, i) => {
        const overdue = x.dueDate !== null && x.dueDate < today;
        const carried = x.dueDate === null ? x.createdAt.slice(0, 10) < today && !itemBlocksCheckout(x, today) && x.isRequired : overdue;
        const expanded = openId === x.id;
        const tags = labels(x, today);
        const line = about(x);
        const left = (x.steps?.length ?? 0) - (x.stepsDone?.length ?? 0);
        return (
          <View key={x.id} style={{ paddingVertical: 12, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: colors.line }}>
            {tags.length > 0 ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>{tags.map((t) => <Badge key={t.text} text={t.text} tone={t.tone} icon={null} />)}</View>
            ) : null}
            <Text style={{ color: colors.ink, fontWeight: '600', fontSize: 16 }}>{x.title}</Text>
            {line ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{line}</Text> : null}
            {x.details ? <Text style={{ color: colors.muted, marginTop: 2 }}>{x.details}</Text> : null}
            <SubtaskList steps={x.steps ?? []} done={x.stepsDone} disabled={lock !== null} busy={busyStep?.id === x.id ? busyStep.step : null} onTick={(s, v) => void tick(x, s, v)} />
            {carried && !overdue ? <Text style={{ color: colors.warn, fontSize: 12, marginTop: 2 }}>Carried over: not done yet. Tick it when it is done.</Text> : null}
            {x.status === 'changes_requested' && x.decisionNote ? <Text style={{ color: colors.danger, marginTop: 4 }}>Changes asked: “{x.decisionNote}”</Text> : null}
            {expanded ? (
              <View style={{ marginTop: 8 }}>
                <Field label="Note (optional)" hint="For example: what you found, or who you spoke to." value={note} onChangeText={setNote} maxLength={500} multiline />
                <Button title={x.requiresApproval ? 'Send for approval' : 'Mark as done'} busy={busyId === x.id} disabled={shut(x)} onPress={() => void finish(x, note.trim() || null)} />
                <Button title="Not yet" variant="ghost" disabled={busyId === x.id} onPress={() => { setOpenId(null); setNote(''); }} />
              </View>
            ) : (
              <View style={{ marginTop: 8 }}>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1 }}>{main(x, left)}</View>
                  <ChatButton title={x.title} open={chatId === x.id} onPress={() => setChatId(chatId === x.id ? null : x.id)} />
                </View>
                {x.kind !== 'info' && left > 0 ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>Tick {left === 1 ? 'the last subtask' : `all ${left} subtasks left`} to finish.</Text> : null}
                {x.kind !== 'info' && x.status !== 'in_progress' && left === 0 ? <Button title="Already done" variant="ghost" disabled={shut(x) || busyId !== null} onPress={() => { setOpenId(x.id); setNote(''); }} /> : null}
                {chatId === x.id ? <TaskChat itemId={x.id} open /> : null}
              </View>
            )}
            <RowErrorText error={fail} id={x.id} />
          </View>
        );
      })}
      {waiting.length > 0 ? (
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 8 }}>
          Waiting for approval: {waiting.map((x) => x.title).join(', ')}
        </Text>
      ) : null}
      {done.length > 0 ? (
        <View style={{ marginTop: 10 }}>
          <Text style={{ color: colors.muted, fontWeight: '700' }}>Finished lately</Text>
          {done.slice(0, 5).map((x) => (
            <View key={x.id} style={{ paddingTop: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="checkmark-circle" color={colors.ok} size={18} />
                <Text style={{ color: colors.ink, flex: 1 }}>{x.title}</Text>
                <ChatButton title={x.title} open={chatId === x.id} onPress={() => setChatId(chatId === x.id ? null : x.id)} />
              </View>
              {chatId === x.id ? <TaskChat itemId={x.id} open /> : null}
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}
