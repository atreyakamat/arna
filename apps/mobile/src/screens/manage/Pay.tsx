import { useEffect, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { formatDateShort, formatHours, formatRupees, addDays, istDate, payPeriodTitle } from '@arna/business-logic';
import { PAY_ADJUSTMENT_STATUS_LABEL, SALARY_DAY_BASES, SALARY_DAY_BASIS_LABEL, type PayAdjustment, type PaySettings, type PayAdjustmentKind, type PayBasis, type SalaryDayBasis } from '@arna/validation';
import { salaryTotals, salaryWarnings, unpaidWhy } from '@arna/services';
import { Header } from '../../components/Header';
import { DateField } from '../../components/DateField';
import { BackLink, Button, Card, Chip, ChipRow, Empty, ErrorBanner, Field, Loading, Page, SectionTitle, Title, colors, styles } from '../../components/ui';
import { errorMessage } from '../../errors';
import { saveSalarySheet } from '../../salaryFile';
import { useServices } from '../../services';
import { useSession } from '../../session';
import { useAsync, useReloadOnFocus } from '../../useAsync';

const TABS = [['month', 'Salary sheet'], ['money', 'Penalties & incentives'], ['rates', 'Pay per person']] as const;
/** The rules are set once, so they are opened from Settings and have no chip here. */
type Tab = (typeof TABS)[number][0] | 'rules';

/** Management: leave allowance, penalty rules, salaries, penalties and incentives, and closing a month. */
export default function Pay() {
  const router = useRouter();
  const { pay, employees } = useServices();
  const asked = useLocalSearchParams<{ tab?: string }>().tab;
  const [tab, setTab] = useState<Tab>('month');
  useEffect(() => { const t = asked === 'rules' ? 'rules' : TABS.find(([k]) => k === asked)?.[0]; if (t) setTab(t); }, [asked]);
  // any day of the pay period on screen, null for the running one; the server says where it begins and ends
  const [date, setDate] = useState<string | null>(null);
  const { data, error, loading, reload } = useAsync(async () => {
    const [period, running] = await Promise.all([pay.period(date ?? undefined), pay.period()]);
    const [settings, rates, people, adjustments, salary] = await Promise.all([pay.settings(), pay.listRates(), employees.list(),
      pay.listAdjustments({ from: period.start, to: period.end }), pay.salaryMonth(period.start)]);
    return { period, running, settings, rates, staff: people.filter((p) => p.role === 'employee' && p.isActive), adjustments, salary };
  }, [date]);
  useReloadOnFocus(reload);
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const run: Shared['run'] = async (what, fn, ok) => {
    setBusy(what); setFail(null); setNote(null);
    try { const got = await fn(); setNote(typeof ok === 'string' ? ok : ok(got)); await reload({ silent: true }); return true; } catch (e) { setFail(errorMessage(e)); return false; } finally { setBusy(null); }
  };
  const shared = { busy, run };

  return (
    <Page header={<Header />}>
      {tab === 'rules' ? <BackLink onPress={() => router.navigate('/more')} /> : null}
      <Title>{tab === 'rules' ? 'Leave and pay rules' : 'Pay'}</Title>
      {tab === 'rules' ? null : <ChipRow>{TABS.map(([k, label]) => <Chip key={k} label={label} selected={tab === k} onPress={() => { setTab(k); setNote(null); setFail(null); }} />)}</ChipRow>}
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {note ? <Text accessibilityRole="alert" style={{ color: colors.ok, fontWeight: '600', marginBottom: 8 }}>✓ {note}</Text> : null}
      {loading && !data ? <Loading /> : null}
      {data && tab === 'rules' ? <Rules settings={data.settings} {...shared} /> : null}
      {data && tab === 'rates' ? <Salaries data={data} {...shared} /> : null}
      {data && (tab === 'money' || tab === 'month') ? (
        <View style={{ marginBottom: 12 }}>
          <Text accessibilityLiveRegion="polite" style={{ color: colors.ink, fontWeight: '700', marginBottom: 8 }}>{payPeriodTitle(data.period.start, data.period.end)}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Button title="Earlier" variant="secondary" icon="chevron-back" disabled={loading} onPress={() => setDate(addDays(data.period.start, -1))} /></View>
            <View style={{ flex: 1 }}><Button title="Later" variant="secondary" icon="chevron-forward" disabled={loading || data.period.end >= istDate()} onPress={() => setDate(addDays(data.period.end, 1))} /></View>
          </View>
        </View>
      ) : null}
      {data && tab === 'money' ? <Money data={data} {...shared} /> : null}
      {data && tab === 'month' ? <Month data={data} {...shared} /> : null}
    </Page>
  );
}

type Shared = { busy: string | null; run: <T>(what: string, fn: () => Promise<T>, ok: string | ((got: T) => string | null)) => Promise<boolean> };
type Data = {
  period: { start: string; end: string };
  /** The period today is in. */
  running: { start: string };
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
  const [from, setFrom] = useState(data.running.start);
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
      {data.adjustments.length === 0 ? <Empty title="Nothing in this pay period" /> : null}
      {data.adjustments.map((a) => (
        <Card key={a.id}>
          <Text style={{ color: colors.ink, fontWeight: '700' }}>{a.employeeName ?? 'Employee'}: {a.kind === 'penalty' ? 'Penalty' : 'Incentive'} {formatRupees(a.amountPaise)}</Text>
          <Text style={{ color: colors.muted }}>{PAY_ADJUSTMENT_STATUS_LABEL[a.status]} · {formatDateShort(a.workDate)} · “{a.reason}”</Text>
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

function Month({ data, busy, run }: Shared & { data: Data }) {
  const router = useRouter();
  const { pay } = useServices();
  const [confirm, setConfirm] = useState(false);
  const [reason, setReason] = useState('');
  const s = data.salary;
  const totals = salaryTotals(s.lines);
  const { start, end } = data.period;
  const over = end < istDate();
  return (
    <>
      <Card>
        <Text style={{ color: colors.muted }}>{s.status === 'final' ? `Finalised by ${s.finalisedByName ?? 'a manager'}` : over ? 'Draft. Check it, then finalise.' : 'Draft, up to today'}</Text>
        <Text style={{ color: colors.ink, fontWeight: '800', fontSize: 26, fontVariant: ['tabular-nums'] }}>{formatRupees(totals.totalPaise)}</Text>
        <Text style={{ color: colors.muted, marginBottom: 8 }}>to pay {s.lines.length} {s.lines.length === 1 ? 'person' : 'people'} for {payPeriodTitle(start, end)}</Text>
        <Button title="Download salary sheet (Excel)" busy={busy === 'excel'} disabled={s.lines.length === 0} onPress={() => void run('excel', async () => {
          const [sheet, attendance] = await Promise.all([pay.salaryMonth(start), pay.monthlyStatement(start)]);
          return saveSalarySheet(sheet, attendance);
        }, (name) => (name ? `Saved in the folder you chose: ${name}` : null))} />
        {s.status === 'draft' && over ? (
          <Button title={confirm ? 'Yes, freeze these numbers' : 'Finalise this pay period…'} variant="secondary" busy={busy === 'fin'} onPress={() => (confirm ? void run('fin', () => pay.finalise(start), 'Pay period finalised').then(() => setConfirm(false)) : setConfirm(true))} />
        ) : null}
        {s.status === 'final' ? (
          <>
            <Field label="Why reopen? (kept in the audit log)" value={reason} onChangeText={setReason} maxLength={500} />
            <Button title="Reopen this pay period" variant="secondary" busy={busy === 'open'} disabled={reason.trim().length < 3} onPress={() => void run('open', () => pay.reopen(start, reason), 'Pay period reopened').then((ok) => ok && setReason(''))} />
          </>
        ) : null}
      </Card>
      {s.lines.length > 0 ? <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 10 }}>Total = salary, less unpaid days, less signed penalties, plus incentives. A missed day takes off one day’s pay (the monthly salary ÷ {s.lines[0]!.dayBasis}). Lines in amber need you. Tap a person for their month.</Text> : null}
      {s.lines.length === 0 ? <Empty title="Nobody to pay in this pay period" /> : null}
      {s.lines.map((l) => (
        <Pressable key={l.employeeId} accessibilityRole="button" accessibilityHint="Opens their month" onPress={() => router.push({ pathname: '/people/summary', params: { id: l.employeeId, month: start.slice(0, 7) } })} style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={{ color: colors.ink, fontWeight: '700', flex: 1 }}>{l.fullName}</Text>
            <Text style={{ color: colors.ink, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{formatRupees(l.totalPaise)}</Text>
          </View>
          <Text style={{ color: colors.muted }}>{l.basis === 'hourly' ? `${formatHours(l.workedMinutes)} on ${l.daysPresent} days` : `Present ${l.daysPresent} · Paid leave ${l.paidLeaveDays} · Unpaid ${l.unpaidDays}`}</Text>
          {l.basis === 'monthly' && l.deductionPaise > 0 ? <Text style={{ color: colors.muted }}>−{formatRupees(l.deductionPaise)} ({unpaidWhy(l)})</Text> : null}
          {l.penaltyPaise > 0 || l.incentivePaise > 0 ? <Text style={{ color: colors.muted }}>{[l.incentivePaise > 0 ? `Incentives +${formatRupees(l.incentivePaise)}` : '', l.penaltyPaise > 0 ? `Penalties −${formatRupees(l.penaltyPaise)}` : ''].filter(Boolean).join(' · ')}</Text> : null}
          {salaryWarnings(l).map((w) => <Text key={w} style={{ color: colors.warn }}>{w}</Text>)}
        </Pressable>
      ))}
    </>
  );
}
