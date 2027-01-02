import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatHours, formatRupees, istDate, payPeriodTitle, toCsv } from '@arna/business-logic'
import {
  INCENTIVE_QUICK_RUPEES, PAY_ADJUSTMENT_STATUS_LABEL, SALARY_DAY_BASES, SALARY_DAY_BASIS_LABEL,
  type PayAdjustment, type PayAdjustmentKind, type PayAdjustmentStatus, type PayBasis, type PayRate, type SalaryDayBasis, type SalaryLine, type SalaryMonth,
} from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading } from '../../components/ui'
import { downloadBytes, downloadCsv } from '../../lib/download'
import { errorMessage } from '../../lib/errors'
import { useServices } from '../../lib/services'
import { useSession } from '../../lib/session'
import { PeriodPicker, usePayPeriod } from './PayDates'
import { SalaryDays } from './SalaryDays'

const selectClass = 'mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm'
const shortDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
const stamp = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const dayTitle = (d: string) => shortDay.format(new Date(`${d}T00:00:00Z`))
const rupeesPlain = (paise: number) => (paise / 100).toFixed(2)
const STATUS_TONE: Record<PayAdjustmentStatus, 'slate' | 'green' | 'red' | 'amber' | 'blue'> = {
  pending: 'amber', accepted: 'red', disputed: 'amber', upheld: 'red', given: 'green', cancelled: 'slate',
}

/** The message of the first error that is set, or null. */
const firstError = (...errors: unknown[]): string | null => {
  const e = errors.find((x) => x !== null && x !== undefined)
  return e === undefined ? null : errorMessage(e)
}

// ---------------- Salary ----------------
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
function warningsOf(l: SalaryLine): string[] {
  return [
    l.basis === null ? 'No pay set (nothing to pay)' : null,
    l.openSessions > 0 ? `${plural(l.openSessions, 'check-in')} never checked out (counted 0)` : null,
    l.missingRateDays > 0 && l.basis !== null ? `${plural(l.missingRateDays, 'day')} not covered by this pay (no rate, or a different pay type in this period; counted 0)` : null,
    l.pendingPenalties > 0 ? `${l.pendingPenalties} penalt${l.pendingPenalties === 1 ? 'y' : 'ies'} not signed (not counted)` : null,
  ].filter((x): x is string => x !== null)
}
const payText = (basis: PayBasis | null, amount: number | null) =>
  basis === null || amount === null ? 'No pay set' : basis === 'monthly' ? `${formatRupees(amount)} a month` : `${formatRupees(amount)} an hour`
const lineDays = (l: SalaryLine) => l.basis === 'monthly'
  ? `${l.unpaidDays} unpaid (${[l.absentDays > 0 ? `${l.absentDays} absent` : '', l.unpaidLeaveDays > 0 ? `${l.unpaidLeaveDays} unpaid leave` : '',
    l.unpaidDays - l.absentDays - l.unpaidLeaveDays > 0 ? `${l.unpaidDays - l.absentDays - l.unpaidLeaveDays} before starting` : ''].filter(Boolean).join(', ') || 'none'})${l.halfDays > 0 ? `, ${plural(l.halfDays, 'half day')}` : ''}`
  : formatHours(l.workedMinutes)

export function Salary() {
  const { pay } = useServices()
  const qc = useQueryClient()
  const today = istDate()
  // any day of the pay period on screen; the server says where it begins and ends
  const [date, setDate] = useState<string | undefined>()
  const period = usePayPeriod(date)
  const month = period.data?.start
  const [confirming, setConfirming] = useState(false)
  const [reopening, setReopening] = useState(false)
  const [reason, setReason] = useState('')
  const [person, setPerson] = useState<string | null>(null)
  const q = useQuery({ queryKey: ['salary', month], queryFn: () => pay.salaryMonth(month!), enabled: month !== undefined })
  const done = (m: SalaryMonth) => { qc.setQueryData(['salary', month], m); setConfirming(false); setReopening(false); setReason('') }
  const finalise = useMutation({ mutationFn: () => pay.finalise(month!), onSuccess: done })
  const reopen = useMutation({ mutationFn: () => pay.reopen(month!, reason), onSuccess: done })
  const statement = useMutation({
    mutationFn: async () => {
      const st = await pay.monthlyStatement(month!)
      // loaded only when asked for, so the Excel writer is not in the page's first download
      const { buildStatementXlsx, statementFileName, XLSX_MIME } = await import('../../lib/statementXlsx')
      downloadBytes(statementFileName(st.month, st.end), buildStatementXlsx(st, payPeriodTitle(st.month, st.end)), XLSX_MIME)
    },
  })
  const data = q.data
  const lines = data?.lines ?? []
  const totals = lines.reduce((t, l) => ({
    ded: t.ded + l.deductionPaise, base: t.base + l.basePaise, inc: t.inc + l.incentivePaise, pen: t.pen + l.penaltyPaise, total: t.total + l.totalPaise,
  }), { ded: 0, base: 0, inc: 0, pen: 0, total: 0 })
  const warnings = lines.reduce((n, l) => n + warningsOf(l).length, 0)
  const monthOver = data !== undefined && data.end < today
  const title = data ? payPeriodTitle(data.month, data.end) : ''

  const exportCsv = () => {
    const rows = lines.map((l) => [l.employeeCode, l.fullName, l.basis === null ? 'none' : l.basis, l.amountPaise === null ? null : rupeesPlain(l.amountPaise),
      l.daysPresent, l.absentDays, l.paidLeaveDays, l.unpaidLeaveDays, l.unpaidDays, l.halfDays, l.lateDays, (l.workedMinutes / 60).toFixed(2), (l.overtimeMinutes / 60).toFixed(2),
      l.openSessions, rupeesPlain(l.deductionPaise), rupeesPlain(l.basePaise), rupeesPlain(l.incentivePaise), rupeesPlain(l.penaltyPaise),
      l.pendingPenalties, rupeesPlain(l.totalPaise)])
    downloadCsv(`arna-salary-${month}${data?.status === 'final' ? '' : '-draft'}.csv`, toCsv([
      ['Employee code', 'Name', 'Pay basis', 'Monthly salary or hourly rate (₹)', 'Days present', 'Absent days', 'Paid leave days', 'Unpaid leave days', 'Unpaid days', 'Half days',
        'Late days', 'Hours worked', 'Overtime hours', 'Never checked out', 'Deduction (₹)', 'Base (₹)', 'Incentives (₹)', 'Penalties (₹)', 'Penalties waiting', 'Total (₹)'],
      ...rows,
    ]))
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
        <PeriodPicker date={date} onChange={(d) => { setDate(d); setConfirming(false); setReopening(false) }} />
        <Button variant="secondary" disabled={lines.length === 0} onClick={exportCsv}>Download CSV</Button>
        <Button variant="secondary" disabled={statement.isPending || month === undefined} onClick={() => statement.mutate()}>
          {statement.isPending ? 'Preparing…' : 'Download salary statement'}
        </Button>
        <Button variant="secondary" disabled={lines.length === 0} onClick={() => window.print()}>Statements as PDF</Button>
        {data?.status === 'draft' && monthOver && !confirming && <Button onClick={() => setConfirming(true)}>Finalise {title}…</Button>}
        {data?.status === 'final' && !reopening && <Button variant="secondary" onClick={() => setReopening(true)}>Reopen…</Button>}
      </div>
      <ErrorBanner message={firstError(period.error, q.error, finalise.error, reopen.error, statement.error)} />
      {confirming && (
        <Card className="mb-4 space-y-2 p-4 print:hidden">
          <p className="text-sm">Finalising freezes {title}: later changes to pay, attendance or penalties will not change these numbers, and penalties and pay in this period are locked until someone reopens it.</p>
          {warnings > 0 && <p className="text-sm text-amber-700">There {warnings === 1 ? 'is 1 warning' : `are ${warnings} warnings`} below. Anything not fixed is frozen as it is.</p>}
          <div className="flex gap-2">
            <Button disabled={finalise.isPending} onClick={() => finalise.mutate()}>Finalise now</Button>
            <Button variant="secondary" onClick={() => setConfirming(false)}>Back</Button>
          </div>
        </Card>
      )}
      {reopening && (
        <Card className="mb-4 space-y-2 p-4 print:hidden">
          <label htmlFor="reopen-why" className="text-sm font-medium text-slate-700">Why reopen {title}? (kept in the audit log)</label>
          <textarea id="reopen-why" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm" />
          <div className="flex gap-2">
            <Button disabled={reopen.isPending || reason.trim().length < 3} onClick={() => reopen.mutate()}>Reopen</Button>
            <Button variant="secondary" onClick={() => setReopening(false)}>Back</Button>
          </div>
        </Card>
      )}
      {q.isPending && !period.isError && <Loading />}
      {data && (
        <div className="print:hidden">
          <p className="mb-3 text-sm text-slate-600">
            {data.status === 'final'
              ? <><Badge tone="green">Finalised</Badge> {title}, on {stamp.format(new Date(data.finalisedAt!))}{data.finalisedByName ? ` by ${data.finalisedByName}` : ''}.</>
              : <><Badge tone="amber">Draft</Badge> {title}, live numbers{monthOver ? '' : ' up to today'}. {monthOver ? 'Finalise it when the warnings are fixed.' : `It can be finalised once ${dayTitle(data.end)} is over.`}</>}
            {data.reopenReason && data.status === 'draft' && <> Reopened {data.reopenedAt ? stamp.format(new Date(data.reopenedAt)) : ''}: “{data.reopenReason}”.</>}
          </p>
          {lines.length === 0 ? <Empty title="Nobody to pay in this period" hint="Employees appear here once they are active or have attendance in it." /> : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
                  <tr>{['Employee', 'Pay', 'Present', 'Unpaid days or hours', 'Deduction', 'Base', 'Incentives', 'Penalties', 'Total', 'Check'].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {lines.map((l) => {
                    const w = warningsOf(l)
                    return (
                      <tr key={l.employeeId} className="border-b border-slate-100 align-top last:border-0">
                        <td className="px-3 py-2"><button type="button" className="text-left font-medium text-brand-ink underline-offset-2 hover:underline" aria-expanded={person === l.employeeId} onClick={() => setPerson(person === l.employeeId ? null : l.employeeId)}>{l.fullName}</button>{l.employeeCode && <span className="block text-xs text-slate-500">{l.employeeCode}</span>}</td>
                        <td className="px-3 py-2">{payText(l.basis, l.amountPaise)}{l.rateChanges > 0 && <span className="block text-xs text-slate-500">changed in the period</span>}</td>
                        <td className="px-3 py-2">{l.daysPresent}{l.paidLeaveDays > 0 && <span className="block text-xs text-slate-500">+{plural(l.paidLeaveDays, 'paid leave day')}</span>}</td>
                        <td className="px-3 py-2">{lineDays(l)}</td>
                        <td className="px-3 py-2">{l.deductionPaise > 0 ? `−${formatRupees(l.deductionPaise)}` : '–'}</td>
                        <td className="px-3 py-2">{formatRupees(l.basePaise)}</td>
                        <td className="px-3 py-2">{l.incentives > 0 ? `+${formatRupees(l.incentivePaise)} (${l.incentives})` : '–'}</td>
                        <td className="px-3 py-2">{l.penalties > 0 ? `−${formatRupees(l.penaltyPaise)} (${l.penalties})` : '–'}</td>
                        <td className="px-3 py-2 font-semibold">{formatRupees(l.totalPaise)}</td>
                        <td className="px-3 py-2 text-xs">{w.length === 0 ? <span className="text-green-700">OK</span> : w.map((x) => <span key={x} className="block text-amber-700">{x}</span>)}</td>
                      </tr>
                    )
                  })}
                  <tr className="border-t border-slate-300 font-semibold">
                    <td className="px-3 py-2">Total</td><td /><td /><td />
                    <td className="px-3 py-2">{totals.ded > 0 ? `−${formatRupees(totals.ded)}` : '–'}</td>
                    <td className="px-3 py-2">{formatRupees(totals.base)}</td><td className="px-3 py-2">+{formatRupees(totals.inc)}</td>
                    <td className="px-3 py-2">−{formatRupees(totals.pen)}</td><td className="px-3 py-2">{formatRupees(totals.total)}</td><td />
                  </tr>
                </tbody>
              </table>
            </Card>
          )}
          {person && lines.some((l) => l.employeeId === person) && <SalaryDays line={lines.find((l) => l.employeeId === person)!} start={data.month} end={data.end} onClose={() => setPerson(null)} />}
          <p className="mt-2 text-xs text-slate-500">
            Choose a name to follow the salary day by day. Monthly salary: a day&apos;s pay (salary ÷ {lines[0]?.dayBasis ?? 30}) comes off for each absent working day, unpaid leave day and day before the person started, and half of it for a half day (half the shift or less).
            Paid leave, weekly offs and holidays are paid. Late days are only flagged. Hourly pay: hours worked × the rate. A penalty comes off only after the employee signs for it.
            {warnings > 0 && ' Fix a missed check-out with an attendance correction, set pay under Pay per person, and ask people to sign waiting penalties, or cancel them.'}
          </p>
        </div>
      )}
      {data && <Statements data={data} />}
    </>
  )
}

/** One statement per person, only when printing (Save as PDF). */
function Statements({ data }: Readonly<{ data: SalaryMonth }>) {
  return (
    <div className="hidden print:block">
      {data.lines.map((l) => (
        <section key={l.employeeId} className="mb-8 break-after-page text-sm">
          <h2 className="text-lg font-semibold">Salary statement: {payPeriodTitle(data.month, data.end)}</h2>
          <p className="mb-3 text-slate-700">{data.status === 'final' ? `Final, ${stamp.format(new Date(data.finalisedAt!))}` : 'Draft, not final'}</p>
          <p className="font-medium">{l.fullName}{l.employeeCode ? ` (${l.employeeCode})` : ''}</p>
          <table className="mt-2 w-full max-w-md">
            <tbody>
              {[
                ['Pay', payText(l.basis, l.amountPaise)],
                ['Days present', String(l.daysPresent)],
                ['Paid leave days', String(l.paidLeaveDays)],
                ['Unpaid days', String(l.unpaidDays)],
                ['Half days (half paid)', String(l.halfDays)],
                ['Late days (not deducted)', String(l.lateDays)],
                ['Hours worked', formatHours(l.workedMinutes)],
                ['Overtime', formatHours(l.overtimeMinutes)],
                ['Deduction', l.deductionPaise > 0 ? `−${formatRupees(l.deductionPaise)}` : '–'],
                ['Base pay', formatRupees(l.basePaise)],
                [`Incentives (${l.incentives})`, `+${formatRupees(l.incentivePaise)}`],
                [`Penalties (${l.penalties})`, `−${formatRupees(l.penaltyPaise)}`],
                ['Total', formatRupees(l.totalPaise)],
              ].map(([k, v]) => <tr key={k} className="border-b border-slate-200"><td className="py-1 pr-4">{k}</td><td className="py-1 text-right font-medium">{v}</td></tr>)}
            </tbody>
          </table>
          {warningsOf(l).length > 0 && <p className="mt-2 text-xs">Note: {warningsOf(l).join('; ')}.</p>}
        </section>
      ))}
    </div>
  )
}

// ---------------- Penalties and incentives ----------------
/** Quick amounts or a typed one. Shared by the raise form and the reward buttons on the Performance overview. */
export function AmountPicker({ value, onChange, idPrefix }: Readonly<{ value: string; onChange: (v: string) => void; idPrefix: string }>) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      {INCENTIVE_QUICK_RUPEES.map((r) => (
        <Button key={r} type="button" variant={value === String(r) ? 'primary' : 'secondary'} aria-pressed={value === String(r)} onClick={() => onChange(String(r))}>
          {formatRupees(r * 100)}
        </Button>
      ))}
      <div className="w-36"><Field id={`${idPrefix}-amount`} label="Or type ₹" type="number" min={1} step="1" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} /></div>
    </div>
  )
}

function RaiseForm() {
  const { pay, employees } = useServices()
  const qc = useQueryClient()
  const today = istDate()
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const settings = useQuery({ queryKey: ['pay-settings'], queryFn: () => pay.settings() })
  const staff = people.data?.filter((p) => p.role === 'employee' && p.isActive) ?? []
  const [employeeId, setEmployeeId] = useState('')
  const [kind, setKind] = useState<PayAdjustmentKind>('penalty')
  const [workDate, setWorkDate] = useState(today)
  const [reason, setReason] = useState('')
  const [amount, setAmount] = useState('')
  const raise = useMutation({
    mutationFn: () => pay.raise({ employeeId, kind, workDate, reason, rupees: amount.trim() === '' ? null : Number(amount) }),
    onSuccess: () => { setReason(''); setAmount(''); void qc.invalidateQueries({ queryKey: ['pay-adjustments'] }); void qc.invalidateQueries({ queryKey: ['salary'] }); void qc.invalidateQueries({ queryKey: ['performance'] }) },
  })
  const penalty = settings.data ? formatRupees(settings.data.adjustmentPaise) : '…'
  const shown = amount.trim() !== '' && Number(amount) > 0 ? formatRupees(Math.round(Number(amount) * 100)) : kind === 'penalty' ? penalty : null
  return (
    <Card className="mb-4 space-y-3 p-4">
      <p className="text-sm font-medium">Raise a penalty or give an incentive</p>
      <ErrorBanner message={raise.isError ? errorMessage(raise.error) : null} />
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm font-medium text-slate-700"><span className="block">Employee</span>
          <select className={selectClass} value={employeeId} onChange={(e) => { setEmployeeId(e.target.value); raise.reset() }}>
            <option value="">Choose a person</option>
            {staff.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700"><span className="block">Type</span>
          <select className={selectClass} value={kind} onChange={(e) => { setKind(e.target.value as PayAdjustmentKind); setAmount('') }}>
            <option value="penalty">Penalty (counts only when the employee signs)</option>
            <option value="incentive">Incentive (counts at once)</option>
          </select>
        </label>
        <Field label="Day it is about" type="date" max={today} value={workDate} onChange={(e) => e.target.value && setWorkDate(e.target.value)} />
      </div>
      {kind === 'incentive'
        ? <div className="text-sm"><span className="mb-1 block font-medium text-slate-700">Amount</span><AmountPicker idPrefix="raise" value={amount} onChange={setAmount} /></div>
        : <div className="w-56"><Field label="Amount (₹)" type="number" min={1} step="1" inputMode="decimal" placeholder={penalty.replace('₹', '')} hint={`Leave empty for the usual ${penalty}`} value={amount} onChange={(e) => setAmount(e.target.value)} /></div>}
      <Field label="Reason (the employee sees this)" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!employeeId || reason.trim().length < 3 || shown === null || raise.isPending} onClick={() => raise.mutate()}>
          {kind === 'penalty' ? `Raise ${shown ?? ''} penalty` : `Give ${shown ?? 'an'} incentive`}
        </Button>
        {raise.isSuccess && <span role="status" className="text-sm text-slate-600">{raise.data.kind === 'penalty' ? 'Penalty sent. It counts only once the employee signs for it.' : 'Incentive given.'}</span>}
      </div>
    </Card>
  )
}

function AdjustmentRow({ a, me }: Readonly<{ a: PayAdjustment; me: string }>) {
  const { pay } = useServices()
  const qc = useQueryClient()
  const [mode, setMode] = useState<'none' | 'decide' | 'cancel'>('none')
  const [note, setNote] = useState('')
  const after = () => { setMode('none'); setNote(''); void qc.invalidateQueries({ queryKey: ['pay-adjustments'] }); void qc.invalidateQueries({ queryKey: ['salary'] }) }
  const decide = useMutation({ mutationFn: (askAgain: boolean) => pay.decideDispute({ id: a.id, askAgain, note }), onSuccess: after })
  const cancel = useMutation({ mutationFn: () => pay.cancel({ id: a.id, note }), onSuccess: after })
  const mine = a.raisedById === me
  const failure = firstError(decide.error, cancel.error)
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">
            {a.employeeName ?? 'Employee'}: {a.kind === 'penalty' ? 'Penalty' : 'Incentive'} {formatRupees(a.amountPaise)}{' '}
            <Badge tone={STATUS_TONE[a.status]}>{PAY_ADJUSTMENT_STATUS_LABEL[a.status]}</Badge>
          </p>
          <p className="text-sm text-slate-700">{dayTitle(a.workDate)} · “{a.reason}”</p>
          <p className="text-xs text-slate-500">Raised by {a.raisedByName ?? 'a manager'}, {stamp.format(new Date(a.createdAt))}</p>
          {a.disputeReason && <p className="text-sm text-amber-800">Employee does not agree: “{a.disputeReason}”</p>}
          {a.signature && <p className="text-xs text-slate-600">Signed by {a.signature.signedName}, {stamp.format(new Date(a.signature.signedAt))}: “{a.signature.statement}”</p>}
          {a.decisionNote && <p className="text-xs text-slate-500">{a.decidedByName ?? 'Manager'}: “{a.decisionNote}”</p>}
        </div>
        {mode === 'none' && (
          <div className="flex gap-2">
            {a.status === 'disputed' && (mine
              ? <span className="text-xs text-slate-500">Another manager answers this, because you raised it.</span>
              : <Button onClick={() => setMode('decide')}>Answer…</Button>)}
            {a.status !== 'cancelled' && <Button variant="secondary" onClick={() => setMode('cancel')}>Cancel…</Button>}
          </div>
        )}
      </div>
      {mode !== 'none' && (
        <div className="mt-3 space-y-2">
          <label htmlFor={`note-${a.id}`} className="text-sm font-medium text-slate-700">{mode === 'decide' ? 'Your answer (the employee sees this). Asking again does not make it count: only their signature does.' : 'Why cancel it? (the employee sees this)'}</label>
          <textarea id={`note-${a.id}`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm" />
          <div className="flex flex-wrap gap-2">
            {mode === 'decide' ? (
              <>
                <Button disabled={decide.isPending || note.trim().length < 3} onClick={() => decide.mutate(true)}>Ask them again</Button>
                <Button variant="secondary" disabled={decide.isPending || note.trim().length < 3} onClick={() => decide.mutate(false)}>Cancel penalty</Button>
              </>
            ) : <Button variant="danger" disabled={cancel.isPending || note.trim().length < 3} onClick={() => cancel.mutate()}>Cancel this {a.kind}</Button>}
            <Button variant="secondary" onClick={() => setMode('none')}>Back</Button>
          </div>
        </div>
      )}
      <ErrorBanner message={failure} />
    </Card>
  )
}

export function Adjustments() {
  const { pay } = useServices()
  const { session } = useSession()
  const [date, setDate] = useState<string | undefined>()
  const period = usePayPeriod(date)
  const [filter, setFilter] = useState<'all' | 'disputed' | 'pending'>('all')
  const q = useQuery({ queryKey: ['pay-adjustments', period.data?.start, period.data?.end], queryFn: () => pay.listAdjustments({ from: period.data!.start, to: period.data!.end }), enabled: period.data !== undefined })
  const rows = (q.data ?? []).filter((a) => filter === 'all' || a.status === filter)
  const disputed = (q.data ?? []).filter((a) => a.status === 'disputed').length
  const disputedLabel = disputed > 0 ? `Refused (${disputed})` : 'Refused'
  return (
    <>
      <RaiseForm />
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <PeriodPicker date={date} onChange={setDate} />
        <div role="tablist" aria-label="Filter" className="flex flex-wrap gap-2">
          {([['all', 'All'], ['disputed', disputedLabel], ['pending', 'Waiting for a signature']] as const).map(([k, label]) => (
            <Button key={k} role="tab" aria-selected={filter === k} variant={filter === k ? 'primary' : 'secondary'} onClick={() => setFilter(k)}>{label}</Button>
          ))}
        </div>
      </div>
      <ErrorBanner message={firstError(period.error, q.error)} />
      {q.isPending && !period.isError && <Loading />}
      {q.isSuccess && rows.length === 0 && <Empty title="Nothing here" hint={`No penalties or incentives for ${period.data ? payPeriodTitle(period.data.start, period.data.end) : 'this period'}${filter === 'all' ? '' : ' with this status'}.`} />}
      <div className="space-y-3">{rows.map((a) => <AdjustmentRow key={a.id} a={a} me={session!.profileId} />)}</div>
    </>
  )
}

// ---------------- Pay per person ----------------
export function Rates() {
  const { pay, employees } = useServices()
  const qc = useQueryClient()
  const today = istDate()
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const rates = useQuery({ queryKey: ['pay-rates'], queryFn: () => pay.listRates() })
  const staff = (people.data ?? []).filter((p) => p.role === 'employee' && p.isActive)
  const [employeeId, setEmployeeId] = useState('')
  const [basis, setBasis] = useState<PayBasis>('monthly')
  const [rupees, setRupees] = useState('')
  const period = usePayPeriod()
  // from the start of the running pay period, unless another day is chosen
  const [fromDay, setFrom] = useState('')
  const from = fromDay || (period.data?.start ?? today)
  const [open, setOpen] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => pay.setRate({ employeeId, basis, rupees: Number(rupees), effectiveFrom: from }),
    onSuccess: () => { setRupees(''); void qc.invalidateQueries({ queryKey: ['pay-rates'] }); void qc.invalidateQueries({ queryKey: ['salary'] }) },
  })
  const byPerson = (id: string) => (rates.data ?? []).filter((r) => r.employeeId === id)
  const current = (list: PayRate[]) => list.find((r) => r.effectiveFrom <= today) ?? null
  const upcoming = (list: PayRate[]) => [...list].reverse().find((r) => r.effectiveFrom > today) ?? null
  return (
    <>
      <Card className="mb-4 space-y-3 p-4">
        <p className="text-sm font-medium">Set someone&apos;s pay</p>
        <ErrorBanner message={save.isError ? errorMessage(save.error) : null} />
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="text-sm font-medium text-slate-700"><span className="block">Employee</span>
            <select className={selectClass} value={employeeId} onChange={(e) => { setEmployeeId(e.target.value); save.reset() }}>
              <option value="">Choose a person</option>
              {staff.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700"><span className="block">Paid</span>
            <select className={selectClass} value={basis} onChange={(e) => setBasis(e.target.value as PayBasis)}>
              <option value="monthly">Monthly salary</option>
              <option value="hourly">By the hour</option>
            </select>
          </label>
          <Field label={basis === 'monthly' ? '₹ a month' : '₹ an hour'} type="number" min={1} step="0.01" inputMode="decimal" value={rupees} onChange={(e) => setRupees(e.target.value)} />
          <Field label="From" type="date" value={from} hint="A raise from the 16th pays the new amount from the 16th" onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={!employeeId || Number(rupees) <= 0 || !Number.isFinite(Number(rupees)) || save.isPending} onClick={() => save.mutate()}>Save pay</Button>
          {save.isSuccess && <span role="status" className="text-sm text-slate-600">Saved: {payText(save.data.basis, save.data.amountPaise)} from {dayTitle(save.data.effectiveFrom)}.</span>}
        </div>
      </Card>
      <ErrorBanner message={rates.isError ? errorMessage(rates.error) : null} />
      {(rates.isPending || people.isPending) && <Loading />}
      {rates.isSuccess && people.isSuccess && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500"><tr><th className="px-4 py-2">Employee</th><th className="px-4 py-2">Pay now</th><th className="px-4 py-2">Coming up</th><th className="px-4 py-2" /></tr></thead>
            <tbody>
              {staff.map((p) => {
                const list = byPerson(p.id)
                const now = current(list)
                const next = upcoming(list)
                return (
                  <tr key={p.id} className="border-b border-slate-100 align-top last:border-0">
                    <td className="px-4 py-2 font-medium">{p.fullName}</td>
                    <td className="px-4 py-2">{now ? `${payText(now.basis, now.amountPaise)} since ${dayTitle(now.effectiveFrom)}` : <span className="text-amber-700">No pay set</span>}</td>
                    <td className="px-4 py-2">{next ? `${payText(next.basis, next.amountPaise)} from ${dayTitle(next.effectiveFrom)}` : '–'}</td>
                    <td className="px-4 py-2">
                      {list.length > 0 && <button type="button" className="text-xs text-brand-ink underline" onClick={() => setOpen(open === p.id ? null : p.id)}>{open === p.id ? 'Hide history' : `History (${list.length})`}</button>}
                      {open === p.id && (
                        <ul className="mt-1 text-xs text-slate-600">
                          {list.map((r) => <li key={r.id}>{payText(r.basis, r.amountPaise)} from {dayTitle(r.effectiveFrom)}{r.setByName ? ` · set by ${r.setByName}` : ''}</li>)}
                        </ul>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </Card>
      )}
    </>
  )
}

// ---------------- Settings ----------------
export function Settings() {
  const { pay } = useServices()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['pay-settings'], queryFn: () => pay.settings() })
  const [penalty, setPenalty] = useState('')
  const [dayBasis, setDayBasis] = useState<SalaryDayBasis | ''>('')
  const [annual, setAnnual] = useState('')
  const [split, setSplit] = useState<boolean | null>(null)
  const [casual, setCasual] = useState('')
  const [sick, setSick] = useState('')
  const s = q.data
  const isSplit = split ?? (s ? s.casualLeaveDays !== null && s.sickLeaveDays !== null : false)
  const num = (v: string) => (v.trim() === '' ? undefined : Number(v))
  const save = useMutation({
    mutationFn: () => pay.setSettings({
      penaltyRupees: num(penalty), dayBasis: dayBasis === '' ? undefined : dayBasis,
      ...(isSplit
        ? { splitLeave: true, casualLeaveDays: num(casual) ?? s?.casualLeaveDays ?? undefined, sickLeaveDays: num(sick) ?? s?.sickLeaveDays ?? undefined }
        : { splitLeave: split === false ? false : undefined, annualLeaveDays: num(annual) }),
    }),
    onSuccess: (x) => { qc.setQueryData(['pay-settings'], x); setPenalty(''); setDayBasis(''); setAnnual(''); setSplit(null); setCasual(''); setSick(''); void qc.invalidateQueries({ queryKey: ['salary'] }) },
  })
  return (
    <Card className="max-w-2xl space-y-4 p-4">
      <ErrorBanner message={firstError(q.error, save.error)} />
      {q.isPending && <Loading />}
      {s && (
        <>
          <p className="text-sm">
            A penalty is <strong>{formatRupees(s.adjustmentPaise)}</strong> unless you type another amount. A day&apos;s pay is the monthly salary ÷ <strong>{SALARY_DAY_BASIS_LABEL[s.dayBasis].toLowerCase()}</strong>.
            Paid leave: <strong>{s.casualLeaveDays !== null && s.sickLeaveDays !== null ? `${s.casualLeaveDays} casual + ${s.sickLeaveDays} sick days` : `${s.annualLeaveDays} days (casual or sick)`}</strong> a year.
            Changes apply from now on, and to pay periods not yet finalised.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Penalty amount (₹)" type="number" min={1} step="1" inputMode="decimal" placeholder={String(s.adjustmentPaise / 100)} value={penalty} onChange={(e) => setPenalty(e.target.value)} />
            <label className="text-sm font-medium text-slate-700"><span className="block">A day&apos;s pay is the monthly salary divided by</span>
              <select className={selectClass} value={dayBasis === '' ? s.dayBasis : dayBasis} onChange={(e) => setDayBasis(Number(e.target.value) as SalaryDayBasis)}>
                {SALARY_DAY_BASES.map((b) => <option key={b} value={b}>{SALARY_DAY_BASIS_LABEL[b]}</option>)}
              </select>
            </label>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-slate-700">Paid leave a year</legend>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={isSplit} onChange={(e) => setSplit(e.target.checked)} /> Separate casual and sick days</label>
            {isSplit ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Casual days" type="number" min={0} max={60} placeholder={String(s.casualLeaveDays ?? '')} value={casual} onChange={(e) => setCasual(e.target.value)} />
                <Field label="Sick days" type="number" min={0} max={60} placeholder={String(s.sickLeaveDays ?? '')} value={sick} onChange={(e) => setSick(e.target.value)} />
              </div>
            ) : (
              <div className="w-48"><Field label="Days (casual or sick)" type="number" min={0} max={60} placeholder={String(s.annualLeaveDays)} value={annual} onChange={(e) => setAnnual(e.target.value)} /></div>
            )}
          </fieldset>
          <div className="flex items-center gap-3">
            <Button disabled={save.isPending} onClick={() => save.mutate()}>Save settings</Button>
            {save.isSuccess && <span role="status" className="text-sm text-slate-600">Saved.</span>}
          </div>
        </>
      )}
    </Card>
  )
}
