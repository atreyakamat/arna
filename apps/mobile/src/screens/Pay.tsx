import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { formatRupees, penaltyStatement } from '@arna/business-logic';
import { PAY_ADJUSTMENT_STATUS_LABEL, sameName, type PayAdjustment, type PayAdjustmentStatus } from '@arna/validation';
import { prettyDate } from '../components/DateField';
import { BackLink, Badge, Button, Card, Empty, ErrorBanner, Field, Loading, Page, SectionTitle, Title, colors } from '../components/ui';
import { useMe } from '../components/Header';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const TONE: Record<PayAdjustmentStatus, 'warn' | 'ok' | 'bad' | 'neutral'> = {
  pending: 'warn', accepted: 'bad', disputed: 'warn', upheld: 'bad', given: 'ok', cancelled: 'neutral',
};
/** A penalty waiting for the employee: sign for it with their own name, or refuse it with a reason. */
function Waiting({ a, name, onDone }: Readonly<{ a: PayAdjustment; name: string; onDone: () => Promise<void> }>) {
  const { pay } = useServices();
  const [mode, setMode] = useState<'choose' | 'sign' | 'refuse'>('choose');
  const [typed, setTyped] = useState('');
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  async function send(work: () => Promise<unknown>) {
    setBusy(true); setFail(null);
    // reload after a failure too: it may have been cancelled or changed meanwhile
    try { await work(); } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); void onDone(); }
  }
  return (
    <Card tone="primary">
      <Text style={{ color: colors.ink, fontWeight: '700' }}>Penalty of {formatRupees(a.amountPaise)}</Text>
      <Text style={{ color: colors.muted, marginTop: 2 }}>{prettyDate(a.workDate)} · {a.reason}</Text>
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2, marginBottom: 8 }}>From {a.raisedByName ?? 'your manager'}. Nothing is taken from your salary unless you sign.</Text>
      {a.disputeReason ? <Text style={{ color: colors.ink, marginBottom: 4 }}>You said: “{a.disputeReason}”</Text> : null}
      {a.decisionNote ? <Text style={{ color: colors.ink, marginBottom: 8 }}>{a.decidedByName ?? 'Manager'}: “{a.decisionNote}”</Text> : null}
      <ErrorBanner message={fail} />
      {mode === 'sign' ? (
        <>
          <Text style={{ color: colors.ink, marginBottom: 10 }}>{penaltyStatement(a)}</Text>
          <Field label="Type your full name to sign" value={typed} onChangeText={setTyped} maxLength={200} hint={`Your name in the app: ${name}`} />
          <Button title={`Sign for ${formatRupees(a.amountPaise)}`} busy={busy} disabled={!sameName(typed, name)}
            onPress={() => void send(() => pay.sign({ id: a.id, name: typed, amountPaise: a.amountPaise, workDate: a.workDate, reason: a.reason }))} />
          <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>Once signed, you cannot take it back yourself.</Text>
          <Button title="Back" variant="secondary" disabled={busy} onPress={() => setMode('choose')} />
        </>
      ) : mode === 'refuse' ? (
        <>
          <Field label="Why do you not agree?" value={why} onChangeText={setWhy} maxLength={500} multiline />
          <Button title="Send" busy={busy} disabled={why.trim().length < 3} onPress={() => void send(() => pay.refuse({ id: a.id, reason: why }))} />
          <Button title="Back" variant="secondary" disabled={busy} onPress={() => setMode('choose')} />
        </>
      ) : (
        <>
          <Button title="I agree, sign" onPress={() => setMode('sign')} />
          <Button title="I do not agree" variant="secondary" onPress={() => setMode('refuse')} />
        </>
      )}
    </Card>
  );
}

function AdjustmentCard({ a }: Readonly<{ a: PayAdjustment }>) {
  return (
    <Card>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Text style={{ color: colors.ink, fontWeight: '700', flex: 1 }}>{a.kind === 'penalty' ? 'Penalty' : 'Incentive'} {formatRupees(a.amountPaise)}</Text>
        <Badge text={PAY_ADJUSTMENT_STATUS_LABEL[a.status]} tone={TONE[a.status]} icon={null} />
      </View>
      <Text style={{ color: colors.muted, marginTop: 2 }}>{prettyDate(a.workDate)} · {a.reason}</Text>
      {a.disputeReason ? <Text style={{ color: colors.ink, marginTop: 4 }}>You said: “{a.disputeReason}”</Text> : null}
      {a.signature ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>You signed: “{a.signature.statement}”</Text> : null}
      {a.decisionNote ? <Text style={{ color: colors.ink, marginTop: 4 }}>{a.decidedByName ?? 'Manager'}: “{a.decisionNote}”</Text> : null}
    </Card>
  );
}

/** Opened from a notice: the same thing with a way back. */
export default function Pay() {
  const router = useRouter();
  return (
    <Page>
      <BackLink onPress={() => router.back()} />
      <Title>Incentives and penalties</Title>
      <PayBody />
    </Page>
  );
}

/** Employee: penalties to answer, then past incentives and penalties. Salary is not shown to staff. */
export function PayBody() {
  const { pay } = useServices();
  const me = useMe();
  const { data, error, loading, reload } = useAsync(() => pay.myAdjustments());
  const adjustments = data ?? [];
  const waiting = adjustments.filter((a) => a.kind === 'penalty' && a.status === 'pending');
  const others = adjustments.filter((a) => !(a.kind === 'penalty' && a.status === 'pending'));
  const refresh = () => reload({ silent: true });
  return (
    <>
      <ErrorBanner message={error ? errorMessage(error) : null} onRetry={() => void reload()} />
      {loading && !data ? <Loading /> : null}
      {data ? (
        <>
          <Text style={{ color: colors.muted, marginBottom: 12 }}>An incentive counts as soon as it is given. A penalty counts only if you sign for it.</Text>
          {waiting.length > 0 ? <SectionTitle>To sign or refuse</SectionTitle> : null}
          {waiting.map((a) => <Waiting key={a.id} a={a} name={me.name} onDone={refresh} />)}
          {waiting.length > 0 && others.length > 0 ? <SectionTitle>Earlier</SectionTitle> : null}
          {adjustments.length === 0 ? <Empty title="None yet" hint="An incentive or penalty shows here once your manager adds it." icon="wallet-outline" /> : null}
          {others.map((a) => <AdjustmentCard key={a.id} a={a} />)}
        </>
      ) : null}
    </>
  );
}
