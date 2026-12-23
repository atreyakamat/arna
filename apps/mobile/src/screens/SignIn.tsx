import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { DEMO_ACCOUNTS } from '@arna/services';
import { Banner, Button, ErrorBanner, Field, PhoneField, Screen, Title, colors } from '../components/ui';
import { CompanyLogo } from '../components/Logo';
import { errorMessage } from '../errors';
import { useServices, usingSupabase } from '../services';
import { useSession } from '../session';

export default function SignIn() {
  const { signIn } = useSession();
  const { auth } = useServices();
  const [forgot, setForgot] = useState(false);
  const [asked, setAsked] = useState(false);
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

  async function askForReset() {
    setBusy(true);
    setError(null);
    try {
      await auth.requestPasswordReset(phone);
      setAsked(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen brand={false}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 20, justifyContent: 'center', flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          {!usingSupabase ? (
            <Banner tone="bad" icon="alert-circle" title="Demo mode: not connected" detail="This build is not connected to the real system. Nothing you do here is saved. Tell the developer." />
          ) : null}
          <View style={{ marginBottom: 16, gap: 12 }}>
            <CompanyLogo />
            <Text style={{ fontSize: 20, fontWeight: '700', color: colors.ink, textAlign: 'center' }}>Arna One</Text>
          </View>
          <Text style={{ color: colors.muted, marginBottom: 16 }}>{forgot ? 'Ask the Admin for a new code' : 'Sign in with your phone number'}</Text>
          <ErrorBanner message={error} />
          {forgot && asked ? (
            <>
              <Banner tone="ok" icon="checkmark-circle" title="Request sent" detail="If that number has an Arna account, the Admin has been asked for a new code. They will send it to you. Sign in with it, then choose your own password. Your data and history stay as they are." />
              <Button title="Back to sign in" variant="secondary" onPress={() => { setForgot(false); setAsked(false); }} />
            </>
          ) : forgot ? (
            <>
              <PhoneField value={phone} onChange={setPhone} />
              <Button title={busy ? 'Sending…' : 'Ask the Admin for a new code'} onPress={() => void askForReset()} disabled={busy || !phone} />
              <View style={{ height: 10 }} />
              <Button title="Back to sign in" variant="secondary" onPress={() => { setForgot(false); setError(null); }} />
            </>
          ) : (
            <>
              <PhoneField value={phone} onChange={setPhone} />
              <Field label="Password" secureTextEntry autoComplete="current-password" value={password} onChangeText={setPassword} />
              <Button title={busy ? 'Signing in…' : 'Sign in'} onPress={() => void submit()} disabled={busy || !phone || !password} />
              <View style={{ height: 10 }} />
              <Button title="Forgot your password?" variant="ghost" onPress={() => { setForgot(true); setError(null); }} />
            </>
          )}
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
