import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Card, ErrorBanner, ProgressBar, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

/** Today's checklist. Tapping toggles done; the server refuses changes after check-out and for waived items. */
export function Checklist({ version = 0 }: { version?: number }) {
  const { checklists } = useServices();
  const { data, error, reload } = useAsync(() => checklists.myChecklist(), [version]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function toggle(id: string, done: boolean) {
    setBusyId(id);
    setActionError(null);
    try {
      await checklists.complete(id, done);
      await reload();
    } catch (e) {
      setActionError(errorMessage(e));
      await reload().catch(() => undefined);
    } finally {
      setBusyId(null);
    }
  }

  if (!data && !error) return null;
  if (data && data.length === 0) return null; // nothing assigned or due today
  const left = data?.filter((o) => o.isRequired && o.status === 'pending').length ?? 0;
  return (
    <Card>
      <Text style={{ fontWeight: '700', color: colors.ink }}>Today's checklist</Text>
      <Text style={{ color: left > 0 ? colors.danger : colors.ok, marginVertical: 4 }}>
        {left > 0 ? `${left} required item${left === 1 ? '' : 's'} left before you can check out` : 'All required items done. You can check out.'}
      </Text>
      <ProgressBar done={data?.filter((o) => o.status === 'completed').length ?? 0} total={data?.filter((o) => o.status !== 'waived').length ?? 0} label="Checklist progress" />
      <View style={{ height: 6 }} />
      <ErrorBanner message={actionError ?? (error ? errorMessage(error) : null)} />
      {data?.map((o) => {
        const done = o.status === 'completed';
        const waived = o.status === 'waived';
        return (
          <Pressable
            key={o.id}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: done, disabled: waived || busyId === o.id }}
            disabled={waived || busyId === o.id}
            onPress={() => void toggle(o.id, !done)}
            style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12, minHeight: 48, opacity: waived ? 0.5 : 1 }}
          >
            <View style={{ width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: done ? colors.ok : colors.muted, alignItems: 'center', justifyContent: 'center' }}>
              {done ? <Text style={{ color: colors.ok, fontWeight: '800' }}>✓</Text> : null}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.ink, textDecorationLine: done || waived ? 'line-through' : 'none' }}>{o.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>
                {waived ? 'Removed by your manager' : `${o.isRequired ? 'Required' : 'Optional'}${o.targetTime ? ` · by ${o.targetTime}` : ''}`}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </Card>
  );
}
