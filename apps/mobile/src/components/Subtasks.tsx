import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { Icon, ProgressBar, colors } from './ui';

/** Manager's side: one box per subtask. Blank boxes are ignored when saved. */
export function SubtaskEditor({ value, onChange }: Readonly<{ value: string[]; onChange: (v: string[]) => void }>) {
  const add = () => { if (value.length < 30) onChange([...value, '']); };
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ color: colors.ink, fontWeight: '600', marginBottom: 6 }}>Subtasks (optional)</Text>
      {value.map((step, i) => (
        // the boxes are a plain ordered list: position is their identity
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent }} />
          <TextInput value={step} maxLength={120} autoFocus={step === ''} placeholder="For example: Master bedroom" placeholderTextColor={colors.muted}
            accessibilityLabel={`Subtask ${i + 1}`} onSubmitEditing={add} blurOnSubmit={false}
            onChangeText={(t) => onChange(value.map((x, n) => (n === i ? t : x)))}
            style={{ flex: 1, minHeight: 44, borderWidth: 1, borderColor: colors.outline, borderRadius: 10, paddingHorizontal: 12, color: colors.ink, backgroundColor: colors.card }} />
          <Pressable accessibilityRole="button" accessibilityLabel={`Remove subtask ${i + 1}`} onPress={() => onChange(value.filter((_, n) => n !== i))}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="close" color={colors.muted} size={20} />
          </Pressable>
        </View>
      ))}
      <Pressable accessibilityRole="button" onPress={add} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }}>
        <Icon name="add" color={colors.accent} size={20} />
        <Text style={{ color: colors.accent, fontWeight: '700' }}>Add subtask</Text>
      </Pressable>
    </View>
  );
}

/** Subtasks under a task, with how many are done. With onTick they can be ticked; without it they are only shown. */
export function SubtaskList({ steps, done = [], onTick, busy, disabled }: Readonly<{
  steps: string[]; done?: string[]; onTick?: (step: string, done: boolean) => void; busy?: string | null; disabled?: boolean;
}>) {
  if (steps.length === 0) return null;
  const count = steps.filter((s) => done.includes(s)).length;
  return (
    <View style={{ marginTop: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 2 }}>
        <View style={{ flex: 1 }}><ProgressBar done={count} total={steps.length} label="Subtasks done" /></View>
        <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '700' }}>{count}/{steps.length}</Text>
      </View>
      {steps.map((step) => {
        const ticked = done.includes(step);
        const box = (
          <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: ticked ? colors.ok : disabled ? colors.line : colors.outline, backgroundColor: ticked ? colors.ok : disabled ? colors.subtle : 'transparent', opacity: ticked && disabled ? 0.5 : 1, alignItems: 'center', justifyContent: 'center' }}>
            {busy === step ? <ActivityIndicator size="small" color={colors.accent} /> : ticked ? <Icon name="checkmark" color={colors.onSolid} size={14} /> : null}
          </View>
        );
        const label = <Text style={{ flex: 1, color: ticked || disabled ? colors.muted : colors.ink, textDecorationLine: ticked ? 'line-through' : 'none' }}>{step}</Text>;
        return onTick ? (
          <Pressable key={step} accessibilityRole="checkbox" accessibilityLabel={step} accessibilityState={{ checked: ticked, disabled: disabled || busy !== null && busy !== undefined }}
            disabled={disabled || !!busy} onPress={() => onTick(step, !ticked)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
            {box}{label}
          </Pressable>
        ) : (
          <View key={step} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 }}>{box}{label}</View>
        );
      })}
    </View>
  );
}
