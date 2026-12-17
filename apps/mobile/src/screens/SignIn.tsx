import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { DEMO_ACCOUNTS } from '@arna/services';
import { Banner, Button, ErrorBanner, Field, PhoneField, Screen, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { usingSupabase } from '../services';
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
          {!usingSupabase ? (
            <Banner tone="bad" icon="alert-circle" title="Demo mode: not connected" detail="This build is not connected to the real system. Nothing you do here is saved. Tell the developer." />
          ) : null}
          <Title>Arna</Title>
          <Text style={{ color: colors.muted, marginBottom: 16 }}>Sign in with your phone number</Text>
          <ErrorBanner message={error} />
          <PhoneField value={phone} onChange={setPhone} />
          <Field label="Password" secureTextEntry autoComplete="current-password" value={password} onChangeText={setPassword} />
          <Button title={busy ? 'Signing in…' : 'Sign in'} onPress={() => void submit()} disabled={busy || !phone || !password} />
          <Text style={{ color: colors.muted, fontSize: 13, marginTop: 14 }}>Forgot your password? Ask your manager to reset it. They give you a new temporary password, and you choose your own after signing in.</Text>
          {!usingSupabase ? (
            <View style={{ marginTop: 20 }}>
              <Text style={{ color: colors.muted, fontSize: 12 }}>Demo data only: {DEMO_ACCOUNTS.employee.phone} / {DEMO_ACCOUNTS.employee.password}</Text>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
