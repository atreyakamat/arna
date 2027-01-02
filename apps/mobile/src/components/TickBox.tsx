import { ActivityIndicator, View } from 'react-native';
import { ErrorBanner, Icon, colors } from './ui';

/** Something that went wrong with one task, shown beside that task and not at the top of a long list. */
export interface RowError { id: string; message: string }

export const RowErrorText = ({ error, id }: Readonly<{ error: RowError | null; id: string }>) =>
  error?.id === id ? <View accessibilityLiveRegion="polite"><ErrorBanner message={error.message} /></View> : null;

function Mark({ done, busy, locked }: Readonly<{ done: boolean; busy: boolean; locked: boolean }>) {
  if (busy) return <ActivityIndicator size="small" color={done ? colors.onSolid : colors.accent} />;
  if (done) return <Icon name="checkmark" color={colors.onSolid} size={18} />;
  return locked ? <Icon name="lock-closed-outline" color={colors.muted} size={14} /> : null;
}

/** The box beside a task. Locked (not checked in) it is grey with a small lock, so it does not look ready to tap. */
export function TickBox({ done = false, busy = false, locked = false, border }: Readonly<{ done?: boolean; busy?: boolean; locked?: boolean; border?: string }>) {
  const fill = done ? colors.ok : locked ? colors.subtle : 'transparent';
  return (
    <View style={{ width: 28, height: 28, borderRadius: 8, borderWidth: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: fill,
      borderColor: done ? colors.ok : locked ? colors.line : (border ?? colors.outline), opacity: done && locked ? 0.5 : 1 }}>
      <Mark done={done} busy={busy} locked={locked} />
    </View>
  );
}
