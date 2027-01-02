import { Text, View } from 'react-native';
import { istDate } from '@arna/business-logic';
import { latestTap } from '@arna/services';
import { Icon, colors } from './ui';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

/** Why tasks cannot be changed now: not checked in yet today, or already checked out. Null when they can. */
export type TaskLock = 'before' | 'after' | null;

/**
 * Whether the boxes are greyed out. The server does the refusing (0068, 0069); while the answer is unknown (still
 * loading, no signal) nothing is greyed, so a person who is checked in is never held up by this.
 */
export function useTaskLock(version: number): TaskLock {
  const { attendance } = useServices();
  const { data, error } = useAsync(() => { const today = istDate(); return attendance.listMine({ from: today, to: today }); }, [version]);
  if (!data || error) return null;
  const last = latestTap(data, [])?.eventType;
  if (last === 'check_in') return null;
  return last ? 'after' : 'before';
}

/** Says why the boxes below are grey. */
export function CheckedOutNotice({ lock }: Readonly<{ lock: TaskLock }>) {
  if (!lock) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.subtle, borderRadius: 12, padding: 12, marginBottom: 8 }}>
      <Icon name="lock-closed-outline" color={colors.warn} size={18} />
      <Text style={{ color: colors.ink, flex: 1 }}>{lock === 'after' ? 'You have checked out. Check in again to update your tasks.' : 'Check in first to update your tasks.'}</Text>
    </View>
  );
}
