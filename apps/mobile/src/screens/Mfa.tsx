import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { mockTotpCode } from '@arna/services';
import { Button, ErrorBanner, Field, Screen, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices, usingSupabase } from '../services';
import { useSession } from '../session';

/** Enrol (first management sign-in) or verify (later sign-ins) a TOTP code. */
export default function Mfa() {
  const { auth } = useServices();
  const { session, refresh, signOut } = useSession();
  const enrolling = session?.mfa === 'enrol_required';
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (!enrolling || started.current) return;
    started.current = true;
    auth.startMfaEnrolment().then((r) => setSecret(r.secret)).catch((e) => setError(errorMessage(e)));
  }, [enrolling, auth]);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (enrolling) await auth.confirmMfaEnrolment(code);
      else await auth.verifyMfa(code);
      refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">
        <Title>{enrolling ? 'Set up two-factor sign-in' : 'Enter your code'}</Title>
        <Text style={{ color: colors.muted, marginBottom: 16 }}>
          {enrolling
            ? 'Add this key to an authenticator app on another device or in a password manager, then enter the 6-digit code.'
            : 'Enter the 6-digit code from your authenticator app.'}
        </Text>
        <ErrorBanner message={error} />
        {enrolling && secret ? (
          <View style={{ marginBottom: 16 }}>
            <Text selectable style={{ fontFamily: 'monospace', fontSize: 16, color: colors.ink }}>{secret}</Text>
            {/* TEST BUILD ONLY: the mock backend cannot be used with a real authenticator app. */}
            {!usingSupabase ? (
              <Text style={{ marginTop: 8, color: colors.warn, fontSize: 12 }}>Test build: current code is {mockTotpCode(secret, Date.now())}</Text>
            ) : null}
          </View>
        ) : null}
        <Field label="6-digit code" keyboardType="number-pad" maxLength={6} autoComplete="one-time-code" value={code}
          onChangeText={(t) => setCode(t.replace(/\D/g, ''))} />
        <Button title={enrolling ? 'Confirm and continue' : 'Verify'} onPress={() => void submit()} disabled={busy || code.length !== 6} />
        <Button title="Sign out" variant="secondary" onPress={() => void signOut()} />
      </ScrollView>
    </Screen>
  );
}
