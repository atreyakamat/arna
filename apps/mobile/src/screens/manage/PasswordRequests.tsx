import { useState } from 'react';
import { Share, Text, View } from 'react-native';
import { Badge, Button, Card, Empty, ErrorBanner, Loading, Page, Title, colors, mono } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';

/** Admin only: people who asked for a new sign-in code. The Admin generates one and sends it to them. */
export default function PasswordRequests() {
  const { passwordResets, employees } = useServices();
  const { data, error, loading, reload } = useAsync(() => passwordResets.list());
  useReloadOnFocus(reload);
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ name: string; phone: string; password: string } | null>(null);

  async function generate(id: string, employeeId: string, name: string, phone: string) {
    setBusy(id); setFail(null);
    try {
      const out = await employees.resetPassword(employeeId);
      setIssued({ name, phone, password: out.temporaryPassword });
      await reload({ silent: true });
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(null); }
  }
  async function dismiss(id: string) {
    setBusy(id); setFail(null);
    try { await passwordResets.dismiss(id); await reload({ silent: true }); } catch (e) { setFail(errorMessage(e)); } finally { setBusy(null); }
  }

  const waiting = (data ?? []).filter((r) => r.status === 'pending').length;
  return (
    <Page>
      <Title overline={waiting > 0 ? `${waiting} waiting` : 'Nothing waiting'}>Password requests</Title>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {issued ? (
        <Card tone="primary">
          <Text style={{ color: colors.ink, fontWeight: '700' }}>New code for {issued.name}</Text>
          <Text selectable style={{ fontFamily: mono, fontSize: 24, color: colors.ink, marginTop: 6 }}>{issued.password}</Text>
          <Text style={{ color: colors.muted, marginTop: 4 }}>Shown once. Send it privately. They sign in with it and then choose their own password. Their data and history stay.</Text>
          <Button title="Send it" icon="share-outline" onPress={() => void Share.share({ message: `Arna: your new temporary password is ${issued.password}. Sign in with ${issued.phone}, then choose your own password.` })} />
          <Button title="Done" variant="ghost" onPress={() => setIssued(null)} />
        </Card>
      ) : null}
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? <Empty title="No requests" icon="key-outline" /> : null}
      {(data ?? []).map((r) => (
        <Card key={r.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: colors.ink, fontWeight: '700', flex: 1 }}>{r.employeeName}</Text>
            <Badge text={r.status === 'pending' ? 'Waiting' : r.status === 'done' ? 'Code sent' : 'Dismissed'} tone={r.status === 'pending' ? 'warn' : r.status === 'done' ? 'ok' : 'neutral'} icon={null} />
          </View>
          <Text style={{ color: colors.muted }}>{r.employeePhone} · asked {new Date(r.requestedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</Text>
          {r.status === 'pending' ? (
            <View style={{ marginTop: 8 }}>
              <Button title="Generate new code" icon="key-outline" busy={busy === r.id} onPress={() => void generate(r.id, r.employeeId, r.employeeName, r.employeePhone)} />
              <Button title="Dismiss" variant="secondary" disabled={busy === r.id} onPress={() => void dismiss(r.id)} />
            </View>
          ) : null}
        </Card>
      ))}
    </Page>
  );
}
