import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { useRouter } from 'expo-router';
import { optionalEmailSchema, passwordChecks, validationMessage } from '@arna/validation';
import { Button, Card, ErrorBanner, Field, Page, PasswordField, SectionTitle, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useSession } from '../session';

/** My account: the email used to get back in if the password is forgotten, and changing the password. */
export default function Account() {
  const { employees } = useServices();
  const { session, changePassword } = useSession();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [emailNote, setEmailNote] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'email' | 'pw' | null>(null);
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pwNote, setPwNote] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    employees.getDetails(session!.profileId).then((d) => { if (live) { setEmail(d.contactEmail ?? ''); setLoaded(true); } }).catch(() => live && setLoaded(true));
    return () => { live = false; };
  }, [employees, session]);

  async function saveEmail() {
    setBusy('email'); setEmailError(null); setEmailNote(null);
    try {
      const parsed = optionalEmailSchema.safeParse(email);
      if (!parsed.success) throw new Error(validationMessage(parsed.error));
      const saved = await employees.setMyEmail(email);
      setEmail(saved ?? '');
      setEmailNote(saved ? 'Email saved' : 'Email removed');
    } catch (e) { setEmailError(errorMessage(e)); } finally { setBusy(null); }
  }

  const checks = passwordChecks(next);
  const strong = checks.every((c) => c.ok);
  const matches = confirm.length > 0 && next === confirm;
  async function savePassword() {
    setBusy('pw'); setPwError(null); setPwNote(null);
    try {
      await changePassword(next);
      setNext(''); setConfirm(''); setPwNote('Password changed. Use the new one next time you sign in.');
    } catch (e) { setPwError(errorMessage(e)); } finally { setBusy(null); }
  }

  return (
    <Page>
      <Title>My account</Title>
      <SectionTitle>Email (for a forgotten password)</SectionTitle>
      <Card>
        <Text style={{ color: colors.muted, marginBottom: 8 }}>Optional. Add an email so a forgotten password can be reset without waiting for your manager.</Text>
        <ErrorBanner message={emailError} />
        {emailNote ? <Text accessibilityRole="alert" style={{ color: colors.ok, marginBottom: 8 }}>{emailNote}</Text> : null}
        <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" editable={loaded} placeholder="name@example.com" />
        <Button title="Save email" onPress={() => void saveEmail()} busy={busy === 'email'} disabled={!loaded} />
      </Card>
      <SectionTitle>Change password</SectionTitle>
      <Card>
        <ErrorBanner message={pwError} />
        {pwNote ? <Text accessibilityRole="alert" style={{ color: colors.ok, marginBottom: 8 }}>{pwNote}</Text> : null}
        <PasswordField label="New password" value={next} onChangeText={setNext} />
        {next.length > 0 ? checks.map((c) => (
          <Text key={c.label} style={{ color: c.ok ? colors.good : colors.muted, marginBottom: 2, fontSize: 13 }}>{c.ok ? '✓' : '○'} {c.label}</Text>
        )) : null}
        <Text style={{ height: 12 }} />
        <PasswordField label="Confirm new password" value={confirm} onChangeText={setConfirm} error={confirm.length > 0 && !matches ? 'Passwords do not match yet.' : undefined} />
        <Button title="Change password" onPress={() => void savePassword()} busy={busy === 'pw'} disabled={!strong || !matches} />
      </Card>
      <Button title="Back" variant="secondary" onPress={() => router.back()} />
    </Page>
  );
}
