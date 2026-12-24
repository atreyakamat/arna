import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { istDate } from '@arna/business-logic';
import { isItemActive } from '@arna/validation';
import { Card, ErrorBanner, Loading, SectionTitle, colors, mono } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

/** What is still to do today: unticked checklist lines (by time) and open tasks due today or with no date. */
export function ComingUpToday({ version, onChanged }: Readonly<{ version: number; onChanged: () => void }>) {
  const { checklists, assigned } = useServices();
  const { data, error, reload } = useAsync(async () => {
    const [lines, given] = await Promise.all([checklists.myChecklist(), assigned.listMine()]);
    const today = istDate();
    return {
      lines: lines.filter((o) => o.status === 'pending').sort((a, b) => (a.targetTime ?? '99').localeCompare(b.targetTime ?? '99') || a.title.localeCompare(b.title)),
      tasks: given.filter((x) => x.kind !== 'info' && isItemActive(x.status) && x.status !== 'submitted' && (x.dueDate === null || x.dueDate <= today)),
    };
  }, [version]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);

  async function tick(id: string) {
    setBusyId(id); setFail(null);
    try { await checklists.complete(id, true); } catch (e) { setFail(errorMessage(e)); } finally {
      await reload({ silent: true }).catch(() => undefined);
      setBusyId(null);
      onChanged();
    }
  }

  const row = { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingVertical: 8 } as const;
  const box = { width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: colors.outline } as const;
  return (
    <>
      <SectionTitle>Coming up today</SectionTitle>
      <Card>
        <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} onRetry={() => void reload()} />
        {!data && !error ? <Loading /> : null}
        {data && data.lines.length + data.tasks.length === 0 ? <Text style={{ color: colors.muted }}>Nothing left to do today.</Text> : null}
        {data?.lines.map((o) => (
          <Pressable key={o.id} accessibilityRole="checkbox" accessibilityState={{ checked: false, disabled: busyId === o.id }} disabled={busyId === o.id} onPress={() => void tick(o.id)} style={row}>
            <View style={[box, { alignItems: 'center', justifyContent: 'center' }]}>{busyId === o.id ? <ActivityIndicator size="small" color={colors.accent} /> : null}</View>
            <Text style={{ color: colors.ink, flex: 1 }}>{o.title}</Text>
            {o.targetTime ? <Text style={{ color: colors.muted, fontFamily: mono }}>{o.targetTime}</Text> : null}
          </Pressable>
        ))}
        {data?.tasks.map((x) => (
          <View key={x.id} style={row}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.ink }}>{x.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>Task from your manager · finish it in the list above</Text>
            </View>
          </View>
        ))}
      </Card>
    </>
  );
}
