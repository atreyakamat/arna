import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { DEMO_ACCOUNTS } from '@arna/services';
import { Button, ErrorBanner, Field, Screen, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useSession } from '../session';

export default function SignIn() {
  const { signIn } = useSession();
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await signIn(phone, password);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 20, justifyContent: 'center', flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          <Title>Arna</Title>
          <Text style={{ color: colors.muted, marginBottom: 16 }}>Sign in with your phone number</Text>
          <ErrorBanner message={error} />
          <Field label="Phone number" keyboardType="phone-pad" autoComplete="username" placeholder="+91 98765 43210" value={phone} onChangeText={setPhone} />
          <Field label="Password" secureTextEntry autoComplete="current-password" value={password} onChangeText={setPassword} />
          <Button title={busy ? 'Signing in…' : 'Sign in'} onPress={() => void submit()} disabled={busy || !phone || !password} />
          <View style={{ marginTop: 20 }}>
            <Text style={{ color: colors.muted, fontSize: 12 }}>Demo (test build): {DEMO_ACCOUNTS.employee.phone} / {DEMO_ACCOUNTS.employee.password}</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
