import { useState } from 'react';
import { passwordChecks } from '@arna/validation';
import { ScrollView, Text } from 'react-native';
import { Button, ErrorBanner, PasswordField, Screen, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useSession } from '../session';

export default function ChangePassword() {
  const { changePassword, signOut } = useSession();
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const checks = passwordChecks(next);
  const strong = checks.every((c) => c.ok);
  const mismatch = confirm.length > 0 && next !== confirm;
  const matches = confirm.length > 0 && next === confirm;

  async function submit() {
    if (!strong) return setError('Your new password does not meet all the rules below.');
    if (next !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    setError(null);
    try {
      await changePassword(next);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">
        <Title>Set a new password</Title>
        <Text style={{ color: colors.muted, marginBottom: 16 }}>You must change your temporary password before continuing.</Text>
        <ErrorBanner message={error} />
        <PasswordField label="New password" value={next} onChangeText={setNext} />
        {checks.map((c) => (
          <Text key={c.label} style={{ color: c.ok ? colors.good : colors.muted, marginBottom: 2, fontSize: 13 }}>
            {c.ok ? '✓' : '○'} {c.label}
          </Text>
        ))}
        <Text style={{ height: 12 }} />
        <PasswordField label="Confirm new password" value={confirm} onChangeText={setConfirm} error={mismatch ? 'Passwords do not match yet.' : undefined} />
        {matches ? <Text style={{ color: colors.good, marginBottom: 8, fontSize: 13 }}>✓ Passwords match</Text> : null}
        <Button title={busy ? 'Saving…' : 'Save password'} onPress={() => void submit()} disabled={busy || !strong || !matches} />
        <Button title="Sign out" variant="secondary" onPress={() => void signOut()} />
      </ScrollView>
    </Screen>
  );
}
