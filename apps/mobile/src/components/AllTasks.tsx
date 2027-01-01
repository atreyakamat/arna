import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { describeRecurrence, type ChecklistRecurrence, type MyTask } from '@arna/validation';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';
import { CheckedOutNotice } from './CheckedOutNotice';
import { WaitingTasks } from './MyTaskRequests';
import { Card, ErrorBanner, Icon, Loading, colors } from './ui';

const shortDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
const day = (iso: string) => shortDay.format(new Date(iso));

function detail(t: MyTask): string {
  if (t.doneAt) return `Done ${day(t.doneAt)}`;
  if (t.dueDate) return `Due ${day(`${t.dueDate}T12:00:00+05:30`)}`;
  return describeRecurrence(t.recurrence);
}

/** Every task of the given kinds, whether or not it is due now (0081). Without `canTick` it is for reading only. */
export function AllTasks({ version, kinds, title, note, emptyHint, canTick = false }: Readonly<{
  version: number; kinds: readonly ChecklistRecurrence['kind'][]; title: string; note?: string; emptyHint?: string; canTick?: boolean;
}>) {
  const { checklists } = useServices();
  const { data: all, error, reload } = useAsync(() => checklists.myAllTasks(), [version]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const data = all?.filter((t) => kinds.includes(t.recurrence.kind));
  if (!emptyHint && !data?.length) return null;

  async function toggle(itemId: string, done: boolean) {
    setBusyId(itemId); setFail(null);
    try { await checklists.tickMyTask(itemId, done); await reload({ silent: true }); }
    catch (e) { setFail(errorMessage(e)); } finally { setBusyId(null); }
  }

  return (
    <Card>
      <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>{title}</Text>
      {note ? <Text style={{ color: colors.muted, marginTop: 2, marginBottom: 6 }}>{note}</Text> : null}
      {canTick ? <CheckedOutNotice version={version} /> : null}
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {!data && !error ? <Loading /> : null}
      {data?.length === 0 ? <Text style={{ color: colors.muted, marginTop: 4 }}>{emptyHint}</Text> : null}
      {data?.map((t) => {
        const done = t.doneAt !== null;
        const locked = !canTick || busyId === t.itemId || (done && !t.canUndo);
        return (
          <Pressable key={t.itemId} accessibilityRole={canTick ? 'checkbox' : 'text'} accessibilityLabel={`${t.title}, ${detail(t)}`}
            accessibilityState={canTick ? { checked: done, disabled: locked } : undefined}
            disabled={locked} onPress={() => void toggle(t.itemId, !done)}
            style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12, minHeight: 48, borderTopWidth: 1, borderTopColor: colors.line }}>
            {canTick ? (
              <View style={{ width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: done ? colors.ok : colors.outline, backgroundColor: done ? colors.ok : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                {busyId === t.itemId ? <ActivityIndicator size="small" color={done ? colors.onSolid : colors.accent} />
                  : done ? <Icon name="checkmark" color={colors.onSolid} size={18} /> : null}
              </View>
            ) : null}
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.ink, textDecorationLine: done ? 'line-through' : 'none' }}>{t.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{detail(t)}</Text>
              {t.instructions ? <Text style={{ color: colors.muted, marginTop: 2 }}>{t.instructions}</Text> : null}
            </View>
          </Pressable>
        );
      })}
      <WaitingTasks version={version} kinds={kinds} />
    </Card>
  );
}
