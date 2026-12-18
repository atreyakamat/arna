import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Card, ErrorBanner, Icon, ProgressBar, colors } from '../components/ui';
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
  if (data && data.length === 0) {
    return (
      <Card>
        <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>Today's checklist</Text>
        <Text style={{ color: colors.muted, marginTop: 4 }}>
          Nothing to do today. New duties your manager adds start from the next day, so a new joiner sees them tomorrow.
        </Text>
      </Card>
    );
  }
  const left = data?.filter((o) => o.isRequired && o.status === 'pending').length ?? 0;
  return (
    <Card>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>Today's checklist</Text>
        <Text style={{ color: colors.primary, fontWeight: '700' }}>{data?.filter((o) => o.status === 'completed').length ?? 0}/{data?.filter((o) => o.status !== 'waived').length ?? 0}</Text>
      </View>
      <Text style={{ color: left > 0 ? colors.warn : colors.ok, marginTop: 2, marginBottom: 10 }}>
        {left > 0 ? `${left} required before check-out` : 'Required items done'}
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
            <View style={{ width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: done ? colors.ok : colors.outline, backgroundColor: done ? colors.ok : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              {done ? <Icon name="checkmark" color={colors.onSolid} size={18} /> : null}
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
