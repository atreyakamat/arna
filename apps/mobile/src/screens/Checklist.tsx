import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import type { ChecklistOccurrence, ChecklistOccurrenceSource } from '@arna/validation';
import { CheckedOutNotice, type TaskLock } from '../components/CheckedOutNotice';
import { WaitingTasks } from '../components/MyTaskRequests';
import { SubtaskList } from '../components/Subtasks';
import { RowErrorText, TickBox, type RowError } from '../components/TickBox';
import { Card, ErrorBanner, Icon, Loading, ProgressBar, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const SOURCE_TAG = { schedule: null, monthly: 'Monthly', as_required: 'As required' } as const;
/** "Monthly · by 10:00". Required is the normal case, so only an optional line says so. */
function lineDetail(o: ChecklistOccurrence): string {
  return [o.extra ? 'Monthly' : SOURCE_TAG[o.source], o.isRequired || (o.source === 'as_required' && !o.extra) ? null : 'Optional', o.targetTime ? `by ${o.targetTime}` : null].filter(Boolean).join(' · ');
}

/**
 * Today's checklist. Tapping toggles done; the server refuses changes after check-out (0068) and for waived items.
 * `sources` narrows it to one kind of duty (the Tasks tab shows Daily, Monthly and As required separately);
 * left out, it shows everything, which is what the Home screen wants before check-out. Daily tasks the person added that
 * no manager has approved yet show at the end, not tickable and not counted (0083).
 * One line a task: a description opens with the arrow. Finished tasks fold into "3 done", except those ticked since the
 * screen was opened: they stay where they are, so the list never moves under the finger and a wrong tap is easy to undo.
 */
export function Checklist({ version = 0, sources, title = "Today's checklist", emptyHint, comingUp = true, lock = null, onChanged }: {
  onChanged?: () => void; version?: number; sources?: readonly ChecklistOccurrenceSource[]; title?: string; emptyHint?: string; comingUp?: boolean; lock?: TaskLock;
}) {
  const { checklists } = useServices();
  const { data: all, error, reload } = useAsync(() => checklists.myChecklist(), [version]);
  const [pending, setPending] = useState<Record<string, boolean>>({}); // ticks shown before the server has answered
  const shown = all?.map((o) => (o.id in pending ? { ...o, status: pending[o.id] ? ('completed' as const) : ('pending' as const) } : o));
  const data = (sources ? shown?.filter((o) => sources.includes(o.source)) : shown)
    ?.sort((a, b) => (a.targetTime ?? '99').localeCompare(b.targetTime ?? '99')); // lines with a time first
  const [open, setOpen] = useState<Record<string, boolean>>({}); // descriptions opened
  const [showDone, setShowDone] = useState(false);
  const [stay, setStay] = useState<Record<string, boolean>>({}); // ticked since the screen was opened
  useFocusEffect(useCallback(() => () => { setStay({}); setShowDone(false); }, []));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<RowError | null>(null);

  const [busyStep, setBusyStep] = useState<{ id: string; step: string } | null>(null);

  async function tick(id: string, step: string, done: boolean) {
    setBusyStep({ id, step });
    setActionError(null);
    setStay((v) => ({ ...v, [id]: true }));
    try {
      await checklists.tickStep(id, step, done);
      await reload({ silent: true });
      onChanged?.();
    } catch (e) {
      setActionError({ id, message: errorMessage(e) });
      await reload({ silent: true }).catch(() => undefined);
    } finally {
      setBusyStep(null);
    }
  }

  async function toggle(id: string, done: boolean) {
    setBusyId(id);
    setActionError(null);
    setStay((v) => ({ ...v, [id]: true }));
    setPending((p) => ({ ...p, [id]: done }));
    try {
      await checklists.complete(id, done);
      await reload();
      onChanged?.();
    } catch (e) {
      setActionError({ id, message: errorMessage(e) });
      await reload().catch(() => undefined);
    } finally {
      setPending((p) => { const next = { ...p }; delete next[id]; return next; });
      setBusyId(null);
    }
  }

  if (!data) {
    return (
      <Card>
        <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>{title}</Text>
        {error ? <ErrorBanner message={errorMessage(error)} onRetry={() => void reload()} /> : <Loading />}
      </Card>
    );
  }
  if (data.length === 0) {
    return (
      <Card>
        <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>{title}</Text>
        <Text style={{ color: colors.muted, marginTop: 4 }}>
          {emptyHint ?? 'Nothing to do today. Tasks your manager adds appear here.'}
        </Text>
        <WaitingTasks version={version} kinds={['daily']} />
        {comingUp ? <ComingUp version={version} lock={lock} /> : null}
      </Card>
    );
  }
  const left = data.filter((o) => o.isRequired && o.status === 'pending').length;
  // an unticked "as required" line is not counted: it is never something left undone
  const counted = data.filter((o) => o.status !== 'waived' && (o.source !== 'as_required' || o.status === 'completed'));
  const ticked = counted.filter((o) => o.status === 'completed').length;
  const folded = (o: ChecklistOccurrence) => o.status === 'completed' && !stay[o.id];
  const foldedLines = data.filter(folded);

  const line = (o: ChecklistOccurrence) => {
    const done = o.status === 'completed';
    const waived = o.status === 'waived';
    const steps = o.steps ?? [];
    // with subtasks, the task finishes when each one is ticked, so the big box only unticks
    const locked = lock !== null || waived || busyId === o.id || (steps.length > 0 && !done);
    const detail = waived ? 'Removed by your manager' : lineDetail(o);
    return (
      <View key={o.id} style={{ opacity: waived ? 0.5 : 1, borderTopWidth: 1, borderTopColor: colors.line }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={o.title}
            accessibilityHint={lock ? 'Check in to update your tasks' : steps.length > 0 && !done ? 'Tick each subtask below to finish this task' : undefined}
            accessibilityState={{ checked: done, disabled: locked }}
            disabled={locked}
            onPress={() => void toggle(o.id, !done)}
            style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 12, minHeight: 48 }}
          >
            <TickBox done={done} busy={busyId === o.id} locked={lock !== null} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: lock || done ? colors.muted : colors.ink, fontWeight: '600', textDecorationLine: done || waived ? 'line-through' : 'none' }}>{o.title}</Text>
              {detail ? <Text style={{ color: colors.muted, fontSize: 12 }}>{detail}</Text> : null}
            </View>
          </Pressable>
          {o.instructions ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`About ${o.title}`} accessibilityState={{ expanded: !!open[o.id] }}
              onPress={() => setOpen((v) => ({ ...v, [o.id]: !v[o.id] }))}
              style={{ width: 44, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={open[o.id] ? 'chevron-up' : 'chevron-down'} color={colors.muted} size={18} />
            </Pressable>
          ) : null}
        </View>
        {open[o.id] && o.instructions ? <Text style={{ color: colors.muted, marginLeft: 40, marginBottom: 10 }}>{o.instructions}</Text> : null}
        {steps.length > 0 ? (
          <View style={{ marginLeft: 40, marginBottom: 4 }}>
            <SubtaskList steps={steps} done={done ? steps : o.stepsDone} disabled={waived || lock !== null} busy={busyStep?.id === o.id ? busyStep.step : null}
              onTick={(step, v) => void tick(o.id, step, v)} />
          </View>
        ) : null}
        <RowErrorText error={actionError} id={o.id} />
      </View>
    );
  };
  return (
    <Card>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>{title}</Text>
        <Text style={{ color: colors.accent, fontWeight: '700' }}>{ticked}/{counted.length}</Text>
      </View>
      <Text style={{ color: left > 0 ? colors.warn : colors.ok, marginTop: 2, marginBottom: 10 }}>
        {left > 0 ? `${left} required, not done yet` : 'Required items done'}
      </Text>
      <ProgressBar done={ticked} total={counted.length} label="Checklist progress" />
      <View style={{ height: 6 }} />
      <CheckedOutNotice lock={lock} />
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {data.filter((o) => !folded(o)).map(line)}
      {foldedLines.length > 0 ? (
        <View style={{ borderTopWidth: 1, borderTopColor: colors.line }}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: showDone }} accessibilityLabel={`${foldedLines.length} done`}
            accessibilityHint={showDone ? 'Hides finished tasks' : 'Shows finished tasks'} onPress={() => setShowDone(!showDone)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}>
            <View style={{ width: 28, alignItems: 'center' }}><Icon name="checkmark-circle" color={colors.ok} size={22} /></View>
            <Text style={{ color: colors.muted, fontWeight: '600', flex: 1 }}>{foldedLines.length} done</Text>
            <View style={{ width: 44, alignItems: 'center' }}><Icon name={showDone ? 'chevron-up' : 'chevron-down'} color={colors.muted} size={18} /></View>
          </Pressable>
          {showDone ? foldedLines.map(line) : null}
        </View>
      ) : null}
      <WaitingTasks version={version} kinds={['daily']} />
      {comingUp ? <ComingUp version={version} lock={lock} /> : null}
    </Card>
  );
}

const shortDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
const dueText = (d: string) => shortDay.format(new Date(`${d}T00:00:00Z`));

/** Monthly duties due in the next 7 days (0041). They can be ticked early; then they show as done on the day. */
function ComingUp({ version, lock }: Readonly<{ version: number; lock: TaskLock }>) {
  const { checklists } = useServices();
  const { data: all, reload } = useAsync(() => checklists.myUpcoming(), [version]);
  const data = all?.filter((u) => u.status === 'pending'); // only what is still to do
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fail, setFail] = useState<RowError | null>(null);
  if (!data || data.length === 0) return null;
  async function tick(itemId: string) {
    setBusyId(itemId); setFail(null);
    try { await checklists.completeEarly(itemId, true); await reload({ silent: true }); }
    catch (e) { setFail({ id: itemId, message: errorMessage(e) }); } finally { setBusyId(null); }
  }
  return (
    <View style={{ marginTop: 10, borderRadius: 12, backgroundColor: colors.subtle, padding: 12 }}>
      <Text style={{ fontWeight: '700', color: colors.ink }}>Coming up in the next 7 days</Text>
      <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 4 }}>Monthly tasks. Tick one here when it is done.</Text>
      {data.map((u) => {
        const locked = lock !== null || busyId === u.itemId;
        return (
          <View key={u.itemId}>
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: false, disabled: locked }} accessibilityLabel={`${u.title}, due ${dueText(u.dueDate)}`}
              disabled={locked} onPress={() => void tick(u.itemId)}
              style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12, minHeight: 48 }}>
              <TickBox busy={busyId === u.itemId} locked={lock !== null} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: lock ? colors.muted : colors.ink, fontWeight: '600' }}>{u.title}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>Due {dueText(u.dueDate)}</Text>
              </View>
            </Pressable>
            <RowErrorText error={fail} id={u.itemId} />
          </View>
        );
      })}
    </View>
  );
}
