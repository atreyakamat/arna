import { Text, View } from 'react-native';
import type { NewTask } from '@arna/services';
import { SubtaskEditor } from './Subtasks';
import { Button, Field, colors } from './ui';

const GROUPS = [
  { kind: 'daily', title: 'Daily', add: 'Add daily task' },
  { kind: 'monthly', title: 'Monthly', add: 'Add monthly task' },
  { kind: 'as_required', title: 'As required (optional)', add: 'Add as required task' },
] as const;

type Draft = NewTask & { key: number };

/** The new person's tasks while the account form is open: type, change or remove them before saving. */
export function TaskDrafts({ value, onChange }: Readonly<{ value: Draft[]; onChange: (v: Draft[]) => void }>) {
  const next = value.reduce((m, t) => Math.max(m, t.key), 0) + 1;
  const set = (key: number, patch: Partial<NewTask>) => onChange(value.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  return (
    <View>
      {GROUPS.map((g) => (
        <View key={g.kind} style={{ marginBottom: 12 }}>
          <Text style={{ color: colors.ink, fontWeight: '700', marginBottom: 6 }}>{g.title}</Text>
          {value.filter((t) => t.kind === g.kind).map((t, i) => (
            <View key={t.key}>
              <Field label={`${g.title.replace(' (optional)', '')} task ${i + 1}`} value={t.title} maxLength={120} autoFocus={t.title === ''} onChangeText={(title) => set(t.key, { title })} />
              {t.title.trim() ? (
                <>
                  <Field label="Description" value={t.description ?? ''} maxLength={500} multiline onChangeText={(description) => set(t.key, { description })} />
                  <SubtaskEditor value={t.steps ?? []} onChange={(steps) => set(t.key, { steps })} />
                </>
              ) : null}
              {g.kind === 'monthly' ? <Field label="Day of month (1 to 31)" value={t.day ? String(t.day) : ''} keyboardType="number-pad" maxLength={2} onChangeText={(d) => set(t.key, { day: Number(d.replace(/\D/g, '')) })} /> : null}
              <Text accessibilityRole="button" accessibilityLabel={`Remove ${t.title || 'empty task'}`} onPress={() => onChange(value.filter((x) => x.key !== t.key))}
                style={{ color: colors.accent, textDecorationLine: 'underline', paddingBottom: 10 }}>Remove</Text>
            </View>
          ))}
          <Button title={g.add} variant="secondary" icon="add-outline" onPress={() => onChange([...value, { key: next, kind: g.kind, title: '', ...(g.kind === 'monthly' ? { day: 15 } : {}) }])} />
        </View>
      ))}
    </View>
  );
}
