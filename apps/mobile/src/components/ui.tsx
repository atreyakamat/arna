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
  title, onPress, variant = 'primary', disabled,
}: { title: string; onPress: () => void; variant?: 'primary' | 'secondary'; disabled?: boolean }) {
  const primary = variant === 'primary';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      style={[styles.button, primary ? styles.buttonPrimary : styles.buttonSecondary, disabled && { opacity: 0.5 }]}
    >
      <Text style={[styles.buttonText, !primary && { color: colors.ink }]}>{title}</Text>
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
