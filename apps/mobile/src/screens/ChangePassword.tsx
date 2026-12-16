import { useState } from 'react';
import { PASSWORD_RULES_HINT } from '@arna/validation';
import { ScrollView, Text } from 'react-native';
import { Button, ErrorBanner, Field, Screen, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useSession } from '../session';

export default function ChangePassword() {
  const { changePassword, signOut } = useSession();
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (next !== confirm) return setError('Passwords do not match.');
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
        <Field label="New password" secureTextEntry hint={PASSWORD_RULES_HINT} value={next} onChangeText={setNext} />
        <Field label="Confirm new password" secureTextEntry value={confirm} onChangeText={setConfirm} />
        <Button title="Save password" onPress={() => void submit()} disabled={busy || !next} />
        <Button title="Sign out" variant="secondary" onPress={() => void signOut()} />
      </ScrollView>
    </Screen>
  );
}
