import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { addDays, formatDateShort, istDate } from '@arna/business-logic';
import type { TaskLock } from '../components/CheckedOutNotice';
import { RowErrorText, TickBox, type RowError } from '../components/TickBox';
import { Card, ErrorBanner, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

/**
 * Duties from the last 7 days that were never ticked ("not done yesterday"). Ticking one here records it as done
 * late; it never blocks check-in or check-out. Shown only when something is left.
 */
export function MissedDuties({ version = 0, lock = null }: { version?: number; lock?: TaskLock }) {
  const { checklists } = useServices();
  const { data, error, reload } = useAsync(() => checklists.myMissed(), [version]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<RowError | null>(null);
  if (!data || data.length === 0) return error ? <ErrorBanner message={errorMessage(error)} /> : null;
  const yesterday = addDays(istDate(), -1);

  async function tick(id: string) {
    setBusyId(id);
    setActionError(null);
    try {
      await checklists.completeMissed(id);
      await reload();
    } catch (e) {
      setActionError({ id, message: errorMessage(e) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card>
      <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>Not done earlier</Text>
      <Text style={{ color: colors.muted, marginTop: 2, marginBottom: 6 }}>
        If you did these, tick them. They count as done late.
      </Text>
      {data.map((o) => (
        <View key={o.id}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: false, disabled: lock !== null || busyId === o.id }}
          accessibilityLabel={`${o.title}, not done ${o.date === yesterday ? 'yesterday' : formatDateShort(o.date)}`}
          disabled={lock !== null || busyId === o.id}
          onPress={() => void tick(o.id)}
          style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12, minHeight: 48 }}
        >
          <TickBox busy={busyId === o.id} locked={lock !== null} border={colors.warn} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: lock ? colors.muted : colors.ink, fontWeight: '600' }}>{o.title}</Text>
            <Text style={{ color: colors.warn, fontSize: 12 }}>Not done {o.date === yesterday ? 'yesterday' : formatDateShort(o.date)}</Text>
          </View>
        </Pressable>
        <RowErrorText error={actionError} id={o.id} />
        </View>
      ))}
    </Card>
  );
}
