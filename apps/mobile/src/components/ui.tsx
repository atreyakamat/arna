import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export const colors = {
  ink: '#0f172a', muted: '#64748b', line: '#e2e8f0', bg: '#f8fafc', card: '#ffffff',
  danger: '#dc2626', dangerBg: '#fef2f2', ok: '#166534', okBg: '#dcfce7',
};

export const Screen = ({ children }: { children: ReactNode }) => (
  <SafeAreaView style={styles.screen}>{children}</SafeAreaView>
);

export function Button({
  title, onPress, variant = 'primary', disabled, large,
}: { title: string; onPress: () => void; variant?: 'primary' | 'secondary' | 'success' | 'danger'; disabled?: boolean; large?: boolean }) {
  const primary = variant !== 'secondary';
  const bg = variant === 'success' ? '#15803d' : variant === 'danger' ? colors.danger : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      style={[styles.button, primary ? styles.buttonPrimary : styles.buttonSecondary, bg ? { backgroundColor: bg } : null, large ? { paddingVertical: 18, borderRadius: 14 } : null, disabled && { opacity: 0.5 }]}
    >
      <Text style={[styles.buttonText, !primary && { color: colors.ink }, large ? { fontSize: 20 } : null]}>{title}</Text>
    </Pressable>
  );
}

export function Field({ label, error, hint, ...p }: TextInputProps & { label: string; error?: string; hint?: string }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput {...p} accessibilityLabel={label} placeholderTextColor={colors.muted} style={styles.input} />
      {hint && !error ? <Text style={styles.hint}>{hint}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

export const ErrorBanner = ({ message }: { message?: string | null }) =>
  message ? (
    <View accessibilityRole="alert" style={styles.banner}>
      <Text style={{ color: colors.danger }}>{message}</Text>
    </View>
  ) : null;

export const Loading = () => (
  <View style={styles.center}><ActivityIndicator accessibilityLabel="Loading" /></View>
);

export const Empty = ({ title, hint }: { title: string; hint?: string }) => (
  <View style={styles.empty}>
    <Text style={{ fontWeight: '600', color: colors.ink }}>{title}</Text>
    {hint ? <Text style={{ color: colors.muted, marginTop: 4, textAlign: 'center' }}>{hint}</Text> : null}
  </View>
);

export const Card = ({ children }: { children: ReactNode }) => <View style={styles.card}>{children}</View>;

type Tone = 'ok' | 'bad' | 'warn' | 'info' | 'neutral';
const TONES: Record<Tone, { bg: string; fg: string }> = {
  ok: { bg: colors.okBg, fg: colors.ok }, bad: { bg: colors.dangerBg, fg: colors.danger },
  warn: { bg: '#fef3c7', fg: '#92400e' }, info: { bg: '#e0f2fe', fg: '#075985' }, neutral: { bg: '#f1f5f9', fg: colors.muted },
};

/** Small coloured label. Always carries text, so colour is never the only signal. */
export function Badge({ text, tone = 'neutral' }: { text: string; tone?: Tone }) {
  const t = TONES[tone];
  return (
    <View style={{ backgroundColor: t.bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' }}>
      <Text style={{ color: t.fg, fontSize: 12, fontWeight: '700' }}>{text}</Text>
    </View>
  );
}

/** Horizontal progress bar with an accessible value. */
export function ProgressBar({ done, total, label }: { done: number; total: number; label: string }) {
  const pct = total <= 0 ? 0 : Math.max(0, Math.min(100, Math.round((done / total) * 100)));
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: pct }}>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.line, overflow: 'hidden' }}>
        <View style={{ width: `${pct}%`, height: 8, backgroundColor: pct === 100 ? colors.ok : '#2563eb' }} />
      </View>
    </View>
  );
}

/** Big number with a caption, for overview rows. */
export function StatTile({ value, label, tone = 'neutral' }: { value: number | string; label: string; tone?: Tone }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flex: 1, minWidth: 90, backgroundColor: TONES[tone].bg, borderRadius: 12, padding: 12 }}>
      <Text style={{ fontSize: 26, fontWeight: '800', color: TONES[tone].fg }}>{value}</Text>
      <Text style={{ fontSize: 12, color: TONES[tone].fg }}>{label}</Text>
    </View>
  );
}

export const Title = ({ children }: { children: ReactNode }) => <Text style={styles.title}>{children}</Text>;

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  title: { fontSize: 22, fontWeight: '700', color: colors.ink, marginBottom: 12 },
  label: { fontSize: 13, fontWeight: '600', color: colors.ink, marginBottom: 4 },
  input: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, color: colors.ink, backgroundColor: '#fff' },
  hint: { fontSize: 12, color: colors.muted, marginTop: 4 },
  error: { fontSize: 12, color: colors.danger, marginTop: 4 },
  button: { borderRadius: 8, paddingVertical: 12, alignItems: 'center', marginTop: 4 },
  buttonPrimary: { backgroundColor: colors.ink },
  buttonSecondary: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#cbd5e1' },
  buttonText: { color: '#fff', fontWeight: '600', fontSize: 16 },
  banner: { backgroundColor: colors.dangerBg, padding: 10, borderRadius: 8, marginBottom: 12 },
  empty: { alignItems: 'center', justifyContent: 'center', paddingVertical: 40, paddingHorizontal: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: '#cbd5e1', borderRadius: 8 },
  card: { backgroundColor: colors.card, borderRadius: 10, borderWidth: 1, borderColor: colors.line, padding: 14, marginBottom: 10 },
});

/** Password input with a show/hide toggle. */
export function PasswordField({ label, error, hint, ...p }: TextInputProps & { label: string; error?: string; hint?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={styles.label}>{label}</Text>
      <View>
        <TextInput {...p} secureTextEntry={!shown} autoCapitalize="none" autoCorrect={false} accessibilityLabel={label}
          placeholderTextColor={colors.muted} style={[styles.input, { paddingRight: 64 }]} />
        <Pressable onPress={() => setShown((v) => !v)} accessibilityRole="button" accessibilityLabel={shown ? `Hide ${label}` : `Show ${label}`}
          style={{ position: 'absolute', right: 0, top: 0, bottom: 0, justifyContent: 'center', paddingHorizontal: 14 }}>
          <Text style={{ color: colors.muted, fontWeight: '600' }}>{shown ? 'Hide' : 'Show'}</Text>
        </Pressable>
      </View>
      {hint && !error ? <Text style={styles.hint}>{hint}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </View>
  );
}
