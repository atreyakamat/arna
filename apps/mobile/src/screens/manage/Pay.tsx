import { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import { formatRupees, istDate } from '@arna/business-logic';
import { PAY_ADJUSTMENT_STATUS_LABEL, SALARY_DAY_BASES, SALARY_DAY_BASIS_LABEL, type PayAdjustment, type PaySettings, type PayAdjustmentKind, type PayBasis, type SalaryDayBasis } from '@arna/validation';
import { Header } from '../../components/Header';
import { DateField } from '../../components/DateField';
import { Button, Card, Chip, ChipRow, Empty, ErrorBanner, Field, Loading, Page, SectionTitle, Title, colors } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useSession } from '../../session';
import { useAsync, useReloadOnFocus } from '../../useAsync';

const TABS = [['rules', 'Leave & rules'], ['rates', 'Salaries'], ['money', 'Penalties & incentives'], ['month', 'Month']] as const;
type Tab = (typeof TABS)[number][0];
/** This month and the two before, as YYYY-MM. */
const recentMonths = () => [0, 1, 2].map((i) => { const d = new Date(`${istDate().slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - i); return d.toISOString().slice(0, 7); });

/** Management: leave allowance, penalty rules, salaries, penalties and incentives, and closing a month. */
export default function Pay() {
  const { pay, employees } = useServices();
  const asked = useLocalSearchParams<{ tab?: string }>().tab;
  const [tab, setTab] = useState<Tab>('month');
  useEffect(() => { const t = TABS.find(([k]) => k === asked); if (t) setTab(t[0]); }, [asked]);
  const [month, setMonth] = useState(istDate().slice(0, 7));
  const { data, error, loading, reload } = useAsync(async () => {
    const [settings, rates, people, adjustments, salary] = await Promise.all([pay.settings(), pay.listRates(), employees.list(), pay.listAdjustments({ month }), pay.salaryMonth(month)]);
    return { settings, rates, staff: people.filter((p) => p.role === 'employee' && p.isActive), adjustments, salary };
  }, [month]);
  useReloadOnFocus(reload);
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const run = async (what: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(what); setFail(null); setNote(null);
    try { await fn(); setNote(ok); await reload({ silent: true }); return true; } catch (e) { setFail(errorMessage(e)); return false; } finally { setBusy(null); }
  };
  const shared = { busy, run };

  return (
    <Page header={<Header />}>
      <Title>Pay</Title>
      <ChipRow>{TABS.map(([k, label]) => <Chip key={k} label={label} selected={tab === k} onPress={() => { setTab(k); setNote(null); setFail(null); }} />)}</ChipRow>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {note ? <Text accessibilityRole="alert" style={{ color: colors.ok, fontWeight: '600', marginBottom: 8 }}>✓ {note}</Text> : null}
      {loading && !data ? <Loading /> : null}
      {data && tab === 'rules' ? <Rules settings={data.settings} {...shared} /> : null}
      {data && tab === 'rates' ? <Salaries data={data} {...shared} /> : null}
      {data && (tab === 'money' || tab === 'month') ? <ChipRow>{recentMonths().map((m) => <Chip key={m} label={m} selected={month === m} onPress={() => setMonth(m)} />)}</ChipRow> : null}
      {data && tab === 'money' ? <Money data={data} {...shared} /> : null}
      {data && tab === 'month' ? <Month data={data} month={month} {...shared} /> : null}
    </Page>
  );
}

type Shared = { busy: string | null; run: (what: string, fn: () => Promise<unknown>, ok: string) => Promise<boolean> };
type Data = {
  rates: Awaited<ReturnType<ReturnType<typeof useServices>['pay']['listRates']>>;
  staff: Awaited<ReturnType<ReturnType<typeof useServices>['employees']['list']>>;
  adjustments: PayAdjustment[];
  salary: Awaited<ReturnType<ReturnType<typeof useServices>['pay']['salaryMonth']>>;
  settings: PaySettings;
};
const amount = (v: string) => (v.trim() === '' ? undefined : Number(v));

function Rules({ settings, busy, run }: Shared & { settings: PaySettings }) {
  const { pay } = useServices();
  const wasSplit = settings.casualLeaveDays !== null && settings.sickLeaveDays !== null;
  const [split, setSplit] = useState(wasSplit);
  const [annual, setAnnual] = useState(String(settings.annualLeaveDays));
  const [casual, setCasual] = useState(String(settings.casualLeaveDays ?? ''));
  const [sick, setSick] = useState(String(settings.sickLeaveDays ?? ''));
  const [penalty, setPenalty] = useState(String(settings.adjustmentPaise / 100));
  const [basis, setBasis] = useState<SalaryDayBasis>(settings.dayBasis);
  return (
    <>
      <Card>
        <SectionTitle>Paid leave a year</SectionTitle>
        <ChipRow>
          <Chip label="One total" selected={!split} onPress={() => setSplit(false)} />
          <Chip label="Casual and sick separately" selected={split} onPress={() => setSplit(true)} />
        </ChipRow>
        {split ? (
          <>
            <Field label="Casual leave days" value={casual} onChangeText={setCasual} keyboardType="number-pad" maxLength={2} />
            <Field label="Sick leave days" value={sick} onChangeText={setSick} keyboardType="number-pad" maxLength={2} />
          </>
        ) : <Field label="Days" value={annual} onChangeText={setAnnual} keyboardType="number-pad" maxLength={2} hint="Casual and sick together. Days beyond this are unpaid." />}
      </Card>
      <Card>
        <SectionTitle>Penalties and salary</SectionTitle>
        <Field label="Usual penalty (₹)" value={penalty} onChangeText={setPenalty} keyboardType="decimal-pad" />
        <Text style={{ color: colors.muted, marginBottom: 6 }}>A day’s pay is the monthly salary divided by</Text>
        <ChipRow>{SALARY_DAY_BASES.map((b) => <Chip key={b} label={SALARY_DAY_BASIS_LABEL[b]} selected={basis === b} onPress={() => setBasis(b)} />)}</ChipRow>
      </Card>
      <Button title="Save rules" busy={busy === 'rules'} onPress={() => void run('rules', () => pay.setSettings({
        penaltyRupees: amount(penalty), dayBasis: basis,
        ...(split ? { splitLeave: true, casualLeaveDays: amount(casual), sickLeaveDays: amount(sick) }
          : { splitLeave: wasSplit ? false : undefined, annualLeaveDays: amount(annual) }),
      }), 'Rules saved')} />
    </>
  );
}

function Salaries({ data, busy, run }: Shared & { data: Data }) {
  const { pay } = useServices();
  const today = istDate();
  const [who, setWho] = useState<string | null>(null);
  const [basis, setBasis] = useState<PayBasis>('monthly');
  const [rupees, setRupees] = useState('');
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  if (data.staff.length === 0) return <Empty title="No active employees yet" />;
  return (
    <>
      {data.staff.map((p) => {
        const now = data.rates.find((r) => r.employeeId === p.id && r.effectiveFrom <= today);
        return (
          <Card key={p.id}>
            <Text style={{ color: colors.ink, fontWeight: '700' }}>{p.fullName}</Text>
            <Text style={{ color: now ? colors.muted : colors.danger, marginBottom: 6 }}>{now ? `${formatRupees(now.amountPaise)} ${now.basis === 'monthly' ? 'a month' : 'an hour'}` : 'No pay set'}</Text>
            {who === p.id ? (
              <>
                <ChipRow>
                  <Chip label="Monthly" selected={basis === 'monthly'} onPress={() => setBasis('monthly')} />
                  <Chip label="By the hour" selected={basis === 'hourly'} onPress={() => setBasis('hourly')} />
                </ChipRow>
                <Field label={basis === 'monthly' ? '₹ a month' : '₹ an hour'} value={rupees} onChangeText={setRupees} keyboardType="decimal-pad" />
                <DateField label="From" value={from} onChange={setFrom} />
                <Button title="Save pay" busy={busy === 'rate'} disabled={!(Number(rupees) > 0)} onPress={() => void run('rate', () => pay.setRate({ employeeId: p.id, basis, rupees: Number(rupees), effectiveFrom: from }), `Pay saved for ${p.fullName}`).then((ok) => { if (ok) { setWho(null); setRupees(''); } })} />
                <Button title="Cancel" variant="ghost" onPress={() => setWho(null)} />
              </>
            ) : <Button title={now ? 'Change pay' : 'Set pay'} variant="secondary" onPress={() => { setWho(p.id); setRupees(''); }} />}
          </Card>
        );
      })}
    </>
  );
}

function Money({ data, busy, run }: Shared & { data: Data }) {
  const { pay } = useServices();
  const { session } = useSession();
  const [who, setWho] = useState('');
  const [kind, setKind] = useState<PayAdjustmentKind>('penalty');
  const [day, setDay] = useState(istDate());
  const [reason, setReason] = useState('');
  const [rupees, setRupees] = useState('');
  const [acting, setActing] = useState<string | null>(null);
  const [why, setWhy] = useState('');
  const closed = () => { setActing(null); setWhy(''); };
  return (
    <>
      <Card>
        <SectionTitle>Give a penalty or incentive</SectionTitle>
        <ChipRow>{data.staff.map((p) => <Chip key={p.id} label={p.fullName} selected={who === p.id} onPress={() => setWho(p.id)} />)}</ChipRow>
        <ChipRow>
          <Chip label="Penalty" selected={kind === 'penalty'} onPress={() => setKind('penalty')} />
          <Chip label="Incentive" selected={kind === 'incentive'} onPress={() => setKind('incentive')} />
        </ChipRow>
        <Field label="Amount (₹)" value={rupees} onChangeText={setRupees} keyboardType="decimal-pad" hint={kind === 'penalty' ? `Leave empty for the usual ${formatRupees(data.settings.adjustmentPaise)}` : undefined} />
        <DateField label="Day it is about" value={day} onChange={setDay} max={istDate()} />
        <Field label="Reason (the employee sees this)" value={reason} onChangeText={setReason} maxLength={500} multiline />
        <Button title={kind === 'penalty' ? 'Send penalty' : 'Give incentive'} busy={busy === 'raise'} disabled={!who || reason.trim().length < 3 || (kind === 'incentive' && !(Number(rupees) > 0))}
          onPress={() => void run('raise', () => pay.raise({ employeeId: who, kind, workDate: day, reason, rupees: amount(rupees) ?? null }), kind === 'penalty' ? 'Penalty sent. It counts only once they sign for it.' : 'Incentive given').then((ok) => { if (ok) { setReason(''); setRupees(''); } })} />
      </Card>
      {data.adjustments.length === 0 ? <Empty title="Nothing this month" /> : null}
      {data.adjustments.map((a) => (
        <Card key={a.id}>
          <Text style={{ color: colors.ink, fontWeight: '700' }}>{a.employeeName ?? 'Employee'}: {a.kind === 'penalty' ? 'Penalty' : 'Incentive'} {formatRupees(a.amountPaise)}</Text>
          <Text style={{ color: colors.muted }}>{PAY_ADJUSTMENT_STATUS_LABEL[a.status]} · {a.workDate} · “{a.reason}”</Text>
          {a.disputeReason ? <Text style={{ color: colors.ink, marginTop: 4 }}>Does not agree: “{a.disputeReason}”</Text> : null}
          {a.signature ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>Signed by {a.signature.signedName}</Text> : null}
          {a.status === 'disputed' && a.raisedById === session?.profileId ? <Text style={{ color: colors.muted, fontSize: 12 }}>Another manager answers this, because you raised it.</Text> : null}
          {a.status === 'cancelled' ? null : acting === a.id ? (
            <View style={{ marginTop: 8 }}>
              <Field label="Note (the employee sees this)" value={why} onChangeText={setWhy} maxLength={500} multiline />
              {a.status === 'disputed' && a.raisedById !== session?.profileId ? <Button title="Ask them again" busy={busy === a.id} disabled={why.trim().length < 3} onPress={() => void run(a.id, () => pay.decideDispute({ id: a.id, askAgain: true, note: why }), 'Asked again. It counts only if they sign.').then((ok) => ok && closed())} /> : null}
              <Button title={`Cancel this ${a.kind}`} variant="danger" busy={busy === a.id} disabled={why.trim().length < 3} onPress={() => void run(a.id, () => pay.cancel({ id: a.id, note: why }), 'Cancelled').then((ok) => ok && closed())} />
              <Button title="Back" variant="ghost" onPress={closed} />
            </View>
          ) : <Button title={a.status === 'disputed' ? 'Answer…' : 'Cancel…'} variant="secondary" onPress={() => { setActing(a.id); setWhy(''); }} />}
        </Card>
      ))}
    </>
  );
}

function Month({ data, month, busy, run }: Shared & { data: Data; month: string }) {
  const { pay } = useServices();
  const [confirm, setConfirm] = useState(false);
  const [reason, setReason] = useState('');
  const s = data.salary;
  const total = s.lines.reduce((n, l) => n + l.totalPaise, 0);
  const over = month < istDate().slice(0, 7);
  return (
    <>
      <Card>
        <Text style={{ color: colors.ink, fontWeight: '700' }}>{s.status === 'final' ? 'Finalised' : 'Draft'} · total {formatRupees(total)}</Text>
        <Text style={{ color: colors.muted }}>{s.status === 'final' ? `By ${s.finalisedByName ?? 'a manager'}` : over ? 'Check the numbers, then finalise.' : 'It can be finalised once the month is over.'}</Text>
        {s.status === 'draft' && over ? (
          <Button title={confirm ? 'Yes, freeze these numbers' : 'Finalise month…'} busy={busy === 'fin'} onPress={() => (confirm ? void run('fin', () => pay.finalise(month), 'Month finalised').then(() => setConfirm(false)) : setConfirm(true))} />
        ) : null}
        {s.status === 'final' ? (
          <>
            <Field label="Why reopen? (kept in the audit log)" value={reason} onChangeText={setReason} maxLength={500} />
            <Button title="Reopen month" variant="secondary" busy={busy === 'open'} disabled={reason.trim().length < 3} onPress={() => void run('open', () => pay.reopen(month, reason), 'Month reopened').then((ok) => ok && setReason(''))} />
          </>
        ) : null}
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>CSV, PDF and the Excel statement download from the web dashboard.</Text>
      </Card>
      {s.lines.map((l) => (
        <Card key={l.employeeId}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={{ color: colors.ink, fontWeight: '700', flex: 1 }}>{l.fullName}</Text>
            <Text style={{ color: colors.ink, fontWeight: '700' }}>{formatRupees(l.totalPaise)}</Text>
          </View>
          <Text style={{ color: colors.muted }}>{l.basis === null ? 'No pay set' : `Present ${l.daysPresent}, paid leave ${l.paidLeaveDays}, unpaid ${l.unpaidDays}${l.halfDays > 0 ? `, half days ${l.halfDays}` : ''}`}</Text>
        </Card>
      ))}
    </>
  );
}
