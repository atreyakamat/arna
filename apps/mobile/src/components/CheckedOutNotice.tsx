import { Text, View } from 'react-native';
import { istDate } from '@arna/business-logic';
import { latestTap } from '@arna/services';
import { Icon, colors } from './ui';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

/** Says why tasks cannot be changed while the person is not checked in; the server does the refusing (0068, 0069). */
export function CheckedOutNotice({ version }: Readonly<{ version: number }>) {
  const { attendance } = useServices();
  const today = istDate();
  const { data } = useAsync(() => attendance.listMine({ from: today, to: today }), [version]);
  if (!data) return null;
  const last = latestTap(data, [])?.eventType;
  if (last === 'check_in') return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.subtle, borderRadius: 12, padding: 12, marginBottom: 8 }}>
      <Icon name="lock-closed-outline" color={colors.warn} size={18} />
      <Text style={{ color: colors.ink, flex: 1 }}>{last ? 'You have checked out. Check in again to update your tasks.' : 'Check in first to update your tasks.'}</Text>
    </View>
  );
}
