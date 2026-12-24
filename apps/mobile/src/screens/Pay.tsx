import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { formatHours, formatRupees, istDate } from '@arna/business-logic';
import { PAY_ADJUSTMENT_STATUS_LABEL, type MySalary, type PayAdjustment, type PayAdjustmentStatus, type PayRate } from '@arna/validation';
import { prettyDate } from '../components/DateField';
import { BackLink, Badge, Button, Card, Empty, ErrorBanner, Field, Loading, Page, SectionTitle, Title, colors } from '../components/ui';
import { confirm } from '../confirm';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const TONE: Record<PayAdjustmentStatus, 'warn' | 'ok' | 'bad' | 'neutral'> = {
  pending: 'warn', accepted: 'bad', disputed: 'warn', upheld: 'bad', given: 'ok', cancelled: 'neutral',
};
const longMonth = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const monthTitle = (m: string) => longMonth.format(new Date(`${m.slice(0, 7)}-01T00:00:00Z`));

/** A penalty waiting for the employee: accept it, or dispute it with a reason. */
function Waiting({ a, onDone }: Readonly<{ a: PayAdjustment; onDone: () => Promise<void> }>) {
  const { pay } = useServices();
  const [disputing, setDisputing] = useState(false);
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState<'accept' | 'dispute' | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  async function answer(accept: boolean) {
    setBusy(accept ? 'accept' : 'dispute'); setFail(null);
    try { await pay.respond({ id: a.id, accept, reason: accept ? null : why }); await onDone(); }
    catch (e) { setFail(errorMessage(e)); } finally { setBusy(null); }
  }
  return (
    <Card tone="primary">
      <Text style={{ color: colors.ink, fontWeight: '700' }}>Penalty of {formatRupees(a.amountPaise)}</Text>
      <Text style={{ color: colors.muted, marginTop: 2 }}>{prettyDate(a.workDate)} · {a.reason}</Text>
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2, marginBottom: 8 }}>From {a.raisedByName ?? 'your manager'}. It counts in your salary only once you accept it, or a manager decides a dispute.</Text>
      <ErrorBanner message={fail} />
      {disputing ? (
        <>
          <Field label="Why do you dispute it?" value={why} onChangeText={setWhy} maxLength={500} multiline />
          <Button title="Send dispute" busy={busy === 'dispute'} disabled={why.trim().length < 3} onPress={() => void answer(false)} />
          <Button title="Back" variant="secondary" onPress={() => setDisputing(false)} />
        </>
      ) : (
        <>
          <Button title="Accept" busy={busy === 'accept'} onPress={() => confirm(`Accept ${formatRupees(a.amountPaise)} penalty?`, 'It will count in your salary. You cannot dispute it afterwards.', 'Accept', () => void answer(true))} />
          <Button title="Dispute" variant="secondary" onPress={() => setDisputing(true)} />
        </>
      )}
    </Card>
  );
}

const payWords = (r: PayRate) => `${formatRupees(r.amountPaise)} ${r.basis === 'hourly' ? '/ hour' : 'a month'}`;

function RateCard({ rates, today, adjustmentPaise }: Readonly<{ rates: PayRate[]; today: string; adjustmentPaise: number | null }>) {
  const rateNow = rates.find((r) => r.effectiveFrom <= today) ?? null;
  const next = [...rates].reverse().find((r) => r.effectiveFrom > today) ?? null;
  return (
    <Card>
      <Text style={{ color: colors.muted }}>{rateNow?.basis === 'hourly' ? 'Hourly rate' : 'Monthly salary'}</Text>
      <Text style={{ color: colors.ink, fontSize: 22, fontWeight: '700' }}>{rateNow ? payWords(rateNow) : 'Not set yet'}</Text>
      {next ? <Text style={{ color: colors.muted, marginTop: 2 }}>{payWords(next)} from {prettyDate(next.effectiveFrom)}</Text> : null}
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>
        {rateNow?.basis === 'hourly'
          ? 'Pay = hours checked in × your rate + incentives − penalties. A day you forget to check out counts 0 hours until your manager fixes it.'
          : 'A day\'s pay comes off for each working day you are absent without leave, and for leave beyond your allowance. Paid leave, weekly offs and holidays are paid. Incentives are added and penalties taken off.'}
        {adjustmentPaise === null ? '' : ` A penalty is usually ${formatRupees(adjustmentPaise)}.`}
      </Text>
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
      {a.decisionNote ? <Text style={{ color: colors.ink, marginTop: 4 }}>{a.decidedByName ?? 'Manager'}: “{a.decisionNote}”</Text> : null}
    </Card>
  );
}

function StatementCard({ l }: Readonly<{ l: MySalary }>) {
  const extras = [
    `${l.daysPresent} days present`, l.basis === 'hourly' ? formatHours(l.workedMinutes) : null,
    l.unpaidDays > 0 ? `${l.unpaidDays} unpaid ${l.unpaidDays === 1 ? 'day' : 'days'} (−${formatRupees(l.deductionPaise)})` : null,
    l.overtimeMinutes > 0 ? `${formatHours(l.overtimeMinutes)} overtime` : null, `base ${formatRupees(l.basePaise)}`,
    l.incentives > 0 ? `+${formatRupees(l.incentivePaise)} incentives` : null,
    l.penalties > 0 ? `−${formatRupees(l.penaltyPaise)} penalties` : null,
  ].filter(Boolean).join(' · ');
  return (
    <Card>
      <Text style={{ color: colors.ink, fontWeight: '700' }}>{monthTitle(l.month)}</Text>
      <Text style={{ color: colors.ink, fontSize: 20, fontWeight: '700', marginTop: 2 }}>{formatRupees(l.totalPaise)}</Text>
      <Text style={{ color: colors.muted, marginTop: 2 }}>{extras}</Text>
    </Card>
  );
}

/** Employee: my hourly rate, penalties to answer, penalties and incentives, and finalised salary statements (0042). */
export default function Pay() {
  const { pay } = useServices();
  const router = useRouter();
  const today = istDate();
  const { data, error, loading, reload } = useAsync(() => Promise.all([pay.listRates(), pay.myAdjustments(), pay.mySalary(), pay.settings()]));
  const [rates, adjustments, salary, settings] = data ?? [[], [], [], null];
  const waiting = adjustments.filter((a) => a.kind === 'penalty' && a.status === 'pending');
  const others = adjustments.filter((a) => !(a.kind === 'penalty' && a.status === 'pending'));
  const refresh = () => reload({ silent: true });
  return (
    <Page>
      <BackLink onPress={() => router.back()} />
      <Title overline="Salary">My pay</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} onRetry={() => void reload()} />
      {loading && !data ? <Loading /> : null}
      {data ? (
        <>
          <RateCard rates={rates} today={today} adjustmentPaise={settings?.adjustmentPaise ?? null} />
          {waiting.length > 0 ? <SectionTitle>To answer</SectionTitle> : null}
          {waiting.map((a) => <Waiting key={a.id} a={a} onDone={refresh} />)}
          <SectionTitle>Penalties and incentives</SectionTitle>
          {others.length === 0 ? <Empty title="None yet" icon="wallet-outline" /> : null}
          {others.map((a) => <AdjustmentCard key={a.id} a={a} />)}
          <SectionTitle>Salary statements</SectionTitle>
          {salary.length === 0 ? <Empty title="No finalised months yet" hint="A month shows here once your manager finalises it." icon="document-text-outline" /> : null}
          {salary.map((l) => <StatementCard key={l.month} l={l} />)}
        </>
      ) : null}
    </Page>
  );
}
