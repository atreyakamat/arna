import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { istDate } from '@arna/business-logic';
import { ASSIGNED_ITEM_KIND_LABEL, ASSIGNED_ITEM_STATUS_LABEL, isItemActive, itemBlocksCheckout, type AssignedItem } from '@arna/validation';
import { CheckedOutNotice, type TaskLock } from './CheckedOutNotice';
import { SubtaskList } from './Subtasks';
import { RowErrorText, type RowError } from './TickBox';
import { TaskChat } from './TaskChat';
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const TONE = { task: 'info', follow_up: 'warn', info: 'neutral' } as const;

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
        const left = (x.steps?.length ?? 0) - (x.stepsDone?.length ?? 0);
        return (
          <View key={x.id} style={{ paddingVertical: 12, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: colors.line }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
              {x.priority === 'high' ? <Badge text="Urgent" tone="bad" icon={null} /> : null}
              <Badge text={ASSIGNED_ITEM_KIND_LABEL[x.kind]} tone={TONE[x.kind]} icon={null} />
              {x.isRequired ? <Badge text="Required" tone="neutral" icon={null} /> : null}
              {x.dueDate ? <Badge text={overdue ? `Not done · was due ${x.dueDate}` : x.dueDate === today ? 'Due today' : `Due ${x.dueDate}`} tone={overdue ? 'bad' : 'warn'} icon={null} /> : null}
              {x.kind !== 'info' && x.status !== 'open' ? <Badge text={ASSIGNED_ITEM_STATUS_LABEL[x.status]} tone={x.status === 'changes_requested' ? 'bad' : 'info'} icon={null} /> : null}
              {x.requiresApproval ? <Badge text="Needs approval" tone="neutral" icon={null} /> : null}
            </View>
            <Text style={{ color: colors.ink, fontWeight: '600', fontSize: 16 }}>{x.title}</Text>
            {x.details ? <Text style={{ color: colors.muted, marginTop: 2 }}>{x.details}</Text> : null}
            <SubtaskList steps={x.steps ?? []} done={x.stepsDone} disabled={lock !== null} busy={busyStep?.id === x.id ? busyStep.step : null} onTick={(s, v) => void tick(x, s, v)} />
            {x.assignedByName ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{x.assignedById === x.assigneeId ? 'Added by you' : `From ${x.assignedByName}`}</Text> : null}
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
                <Button title={chatId === x.id ? 'Hide chat and photos' : 'Chat and photos'} icon="chatbubble-outline" variant="ghost" onPress={() => setChatId(chatId === x.id ? null : x.id)} />
                {chatId === x.id ? <TaskChat itemId={x.id} open /> : null}
                {x.kind === 'info' ? <Button title="Got it" icon="checkmark" busy={busyId === x.id} onPress={() => void finish(x, null)} /> : null}
                {x.kind !== 'info' && x.status === 'open' ? <Button title="Accept" icon="hand-left-outline" busy={busyId === x.id} disabled={shut(x)} onPress={() => void step(x, 'accept')} /> : null}
                {x.kind !== 'info' && (x.status === 'accepted' || x.status === 'changes_requested') ? <Button title="Start working" icon="play-outline" variant="secondary" busy={busyId === x.id} disabled={shut(x)} onPress={() => void step(x, 'start')} /> : null}
                {x.kind !== 'info' ? <Button title={x.requiresApproval ? 'Done, send for approval…' : 'Done…'} icon="checkmark" variant="secondary" disabled={shut(x) || busyId !== null || left > 0} onPress={() => { setOpenId(x.id); setNote(''); }} /> : null}
                {x.kind !== 'info' && left > 0 ? <Text style={{ color: colors.muted, fontSize: 12, textAlign: 'center' }}>Tick {left === 1 ? 'the last subtask' : `all ${left} subtasks left`} to finish.</Text> : null}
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
          <Text style={{ color: colors.muted, fontWeight: '700', fontSize: 13 }}>Finished lately</Text>
          {done.slice(0, 5).map((x) => (
            <View key={x.id} style={{ paddingTop: 8 }}>
              <Text style={{ color: colors.ink }}>{x.title}</Text>
              <Button title={chatId === x.id ? 'Hide chat and photos' : 'Message about this'} icon="chatbubble-outline" variant="ghost" onPress={() => setChatId(chatId === x.id ? null : x.id)} />
              {chatId === x.id ? <TaskChat itemId={x.id} open /> : null}
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}
