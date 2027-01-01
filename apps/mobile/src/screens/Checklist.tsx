import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import type { ChecklistOccurrence, ChecklistOccurrenceSource } from '@arna/validation';
import { CheckedOutNotice } from '../components/CheckedOutNotice';
import { WaitingTasks } from '../components/MyTaskRequests';
import { SubtaskList } from '../components/Subtasks';
import { Card, ErrorBanner, Icon, Loading, ProgressBar, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

function TickMark({ busy, done }: Readonly<{ busy: boolean; done: boolean }>) {
  if (busy) return <ActivityIndicator size="small" color={done ? colors.onSolid : colors.accent} />;
  return done ? <Icon name="checkmark" color={colors.onSolid} size={18} /> : null;
}

const SOURCE_TAG = { schedule: null, monthly: 'Monthly', as_required: 'As required' } as const;
/** "As required · Required · by 10:00" */
function lineDetail(o: ChecklistOccurrence): string {
  return [o.extra ? 'Monthly' : SOURCE_TAG[o.source], o.source === 'as_required' && !o.extra ? null : o.isRequired ? 'Required' : 'Optional', o.targetTime ? `by ${o.targetTime}` : null].filter(Boolean).join(' · ');
}

/**
 * Today's checklist. Tapping toggles done; the server refuses changes after check-out (0068) and for waived items.
 * `sources` narrows it to one kind of duty (the Tasks tab shows Daily, Monthly and As required separately);
 * left out, it shows everything, which is what the Home screen wants before check-out. Daily tasks the person added that
 * no manager has approved yet show at the end, not tickable and not counted (0083).
 */
export function Checklist({ version = 0, sources, title = "Today's checklist", emptyHint, comingUp = true, onChanged }: {
  onChanged?: () => void; version?: number; sources?: readonly ChecklistOccurrenceSource[]; title?: string; emptyHint?: string; comingUp?: boolean;
}) {
  const { checklists } = useServices();
  const { data: all, error, reload } = useAsync(() => checklists.myChecklist(), [version]);
  const [pending, setPending] = useState<Record<string, boolean>>({}); // ticks shown before the server has answered
  const shown = all?.map((o) => (o.id in pending ? { ...o, status: pending[o.id] ? ('completed' as const) : ('pending' as const) } : o));
  const data = sources ? shown?.filter((o) => sources.includes(o.source)) : shown;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [busyStep, setBusyStep] = useState<{ id: string; step: string } | null>(null);

  async function tick(id: string, step: string, done: boolean) {
    setBusyStep({ id, step });
    setActionError(null);
    try {
      await checklists.tickStep(id, step, done);
      await reload({ silent: true });
      onChanged?.();
    } catch (e) {
      setActionError(errorMessage(e));
      await reload({ silent: true }).catch(() => undefined);
    } finally {
      setBusyStep(null);
    }
  }

  async function toggle(id: string, done: boolean) {
    setBusyId(id);
    setActionError(null);
    setPending((p) => ({ ...p, [id]: done }));
    try {
      await checklists.complete(id, done);
      await reload();
      onChanged?.();
    } catch (e) {
      setActionError(errorMessage(e));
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
  if (data && data.length === 0) {
    return (
      <Card>
        <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>{title}</Text>
        <Text style={{ color: colors.muted, marginTop: 4 }}>
          {emptyHint ?? 'Nothing to do today. Tasks your manager adds appear here.'}
        </Text>
        <WaitingTasks version={version} kinds={['daily']} />
        {comingUp ? <ComingUp version={version} /> : null}
      </Card>
    );
  }
  const left = data?.filter((o) => o.isRequired && o.status === 'pending').length ?? 0;
  // an unticked "as required" line is not counted: it is never something left undone
  const counted = data?.filter((o) => o.status !== 'waived' && (o.source !== 'as_required' || o.status === 'completed')) ?? [];
  const ticked = counted.filter((o) => o.status === 'completed').length;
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
      <CheckedOutNotice version={version} />
      <ErrorBanner message={actionError ?? (error ? errorMessage(error) : null)} />
      {data?.map((o) => {
        const done = o.status === 'completed';
        const waived = o.status === 'waived';
        const steps = o.steps ?? [];
        // with subtasks, the task finishes when each one is ticked, so the big box only unticks
        const locked = waived || busyId === o.id || (steps.length > 0 && !done);
        return (
          <View key={o.id} style={{ paddingVertical: 4, opacity: waived ? 0.5 : 1, borderTopWidth: 1, borderTopColor: colors.line }}>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={o.title}
            accessibilityHint={steps.length > 0 && !done ? 'Tick each subtask below to finish this task' : undefined}
            accessibilityState={{ checked: done, disabled: locked }}
            disabled={locked}
            onPress={() => void toggle(o.id, !done)}
            style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 12, minHeight: 48 }}
          >
            <View style={{ width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: done ? colors.ok : colors.outline, backgroundColor: done ? colors.ok : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              <TickMark busy={busyId === o.id} done={done} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.ink, textDecorationLine: done || waived ? 'line-through' : 'none' }}>{o.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>
                {waived ? 'Removed by your manager' : lineDetail(o)}
              </Text>
              {o.instructions ? <Text style={{ color: colors.muted, marginTop: 2 }}>{o.instructions}</Text> : null}
            </View>
          </Pressable>
          {steps.length > 0 ? (
            <View style={{ marginLeft: 40 }}>
              <SubtaskList steps={steps} done={done ? steps : o.stepsDone} disabled={waived} busy={busyStep?.id === o.id ? busyStep.step : null}
                onTick={(step, v) => void tick(o.id, step, v)} />
            </View>
          ) : null}
          </View>
        );
      })}
      <WaitingTasks version={version} kinds={['daily']} />
      {comingUp ? <ComingUp version={version} /> : null}
    </Card>
  );
}

const shortDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
const dueText = (d: string) => shortDay.format(new Date(`${d}T00:00:00Z`));

/** Monthly duties due in the next 7 days (0041). They can be ticked early; then they show as done on the day. */
function ComingUp({ version }: Readonly<{ version: number }>) {
  const { checklists } = useServices();
  const { data: all, reload } = useAsync(() => checklists.myUpcoming(), [version]);
  const data = all?.filter((u) => u.status === 'pending'); // only what is still to do
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  if (!data || data.length === 0) return null;
  async function toggle(itemId: string, done: boolean) {
    setBusyId(itemId); setFail(null);
    try { await checklists.completeEarly(itemId, done); await reload({ silent: true }); }
    catch (e) { setFail(errorMessage(e)); } finally { setBusyId(null); }
  }
  return (
    <View style={{ marginTop: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.danger, backgroundColor: colors.dangerBg, padding: 10 }}>
      <Text style={{ fontWeight: '700', color: colors.onDangerBg }}>Coming up soon, please prepare</Text>
      <Text style={{ color: colors.onDangerBg, fontSize: 12, marginBottom: 4 }}>Monthly tasks due in the next 7 days. Tick one here when it is done.</Text>
      <ErrorBanner message={fail} />
      {data.map((u) => {
        const done = false; // ticked ones leave the list
        return (
          <Pressable key={u.itemId} accessibilityRole="checkbox" accessibilityState={{ checked: done, disabled: busyId === u.itemId }}
            accessibilityLabel={`${u.title}, due ${dueText(u.dueDate)}`}
            disabled={busyId === u.itemId || u.status === 'waived'} onPress={() => void toggle(u.itemId, !done)}
            style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12, minHeight: 48 }}>
            <View style={{ width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: done ? colors.ok : colors.outline, backgroundColor: done ? colors.ok : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              {done ? <Icon name="checkmark" color={colors.onSolid} size={18} /> : null}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.onDangerBg, fontWeight: '600', textDecorationLine: done ? 'line-through' : 'none' }}>{u.title}</Text>
              <Text style={{ color: colors.onDangerBg, fontSize: 12 }}>Due {dueText(u.dueDate)}{done ? ' · done early' : ''}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
