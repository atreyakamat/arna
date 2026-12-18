import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { addDays, formatDateShort, istDate } from '@arna/business-logic';
import { Card, ErrorBanner, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

/**
 * Duties from the last 7 days that were never ticked ("not done yesterday"). Ticking one here records it as done
 * late; it never blocks check-in or check-out. Shown only when something is left.
 */
export function MissedDuties({ version = 0 }: { version?: number }) {
  const { checklists } = useServices();
  const { data, error, reload } = useAsync(() => checklists.myMissed(), [version]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  if (!data || data.length === 0) return error ? <ErrorBanner message={errorMessage(error)} /> : null;
  const yesterday = addDays(istDate(), -1);

  async function tick(id: string) {
    setBusyId(id);
    setActionError(null);
    try {
      await checklists.completeMissed(id);
      await reload();
    } catch (e) {
      setActionError(errorMessage(e));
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
      <ErrorBanner message={actionError} />
      {data.map((o) => (
        <Pressable
          key={o.id}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: false, disabled: busyId === o.id }}
          accessibilityLabel={`${o.title}, not done ${o.date === yesterday ? 'yesterday' : formatDateShort(o.date)}`}
          disabled={busyId === o.id}
          onPress={() => void tick(o.id)}
          style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12, minHeight: 48 }}
        >
          <View style={{ width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: colors.warn }} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.ink }}>{o.title}</Text>
            <Text style={{ color: colors.warn, fontSize: 12 }}>Not done {o.date === yesterday ? 'yesterday' : formatDateShort(o.date)}</Text>
          </View>
        </Pressable>
      ))}
    </Card>
  );
}
