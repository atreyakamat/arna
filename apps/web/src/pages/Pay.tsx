import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatHours, formatRupees, istDate, toCsv } from '@arna/business-logic'
import {
  PAY_ADJUSTMENT_STATUS_LABEL, type PayAdjustment, type PayAdjustmentKind, type PayAdjustmentStatus, type PayRate, type SalaryLine, type SalaryMonth,
} from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader } from '../components/ui'
import { downloadCsv } from '../lib/download'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { useSession } from '../lib/session'

const selectClass = 'mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm'
const longMonth = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const shortDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
const stamp = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const monthTitle = (m: string) => longMonth.format(new Date(`${m.slice(0, 7)}-01T00:00:00Z`))
const dayTitle = (d: string) => shortDay.format(new Date(`${d}T00:00:00Z`))
const rupeesPlain = (paise: number) => (paise / 100).toFixed(2)
const STATUS_TONE: Record<PayAdjustmentStatus, 'slate' | 'green' | 'red' | 'amber' | 'blue'> = {
  pending: 'amber', accepted: 'red', disputed: 'amber', upheld: 'red', given: 'green', cancelled: 'slate',
}

type Tab = 'salary' | 'adjustments' | 'rates' | 'settings'

/** The message of the first error that is set, or null. */
const firstError = (...errors: unknown[]): string | null => {
  const e = errors.find((x) => x !== null && x !== undefined)
  return e === undefined ? null : errorMessage(e)
}

export default function Pay() {
  const [tab, setTab] = useState<Tab>('salary')
  const tabs: [Tab, string][] = [['salary', 'Salary'], ['adjustments', 'Penalties and incentives'], ['rates', 'Hourly rates'], ['settings', 'Amount']]
  return (
    <>
      <PageHeader title="Pay" />
      <p className="mb-4 max-w-3xl text-sm text-slate-600 print:hidden">
        Salary = paid hours × hourly rate + incentives − penalties. Paid hours come from check-in to check-out. Arna prepares the numbers; it does not pay anyone.
      </p>
      <div role="tablist" aria-label="Pay sections" className="mb-4 flex flex-wrap gap-2 print:hidden">
        {tabs.map(([k, label]) => (
          <Button key={k} role="tab" aria-selected={tab === k} variant={tab === k ? 'primary' : 'secondary'} onClick={() => setTab(k)}>{label}</Button>
        ))}
      </div>
      {tab === 'salary' ? <Salary /> : tab === 'adjustments' ? <Adjustments /> : tab === 'rates' ? <Rates /> : <Settings />}
    </>
  )
}

// ---------------- Salary ----------------
function warningsOf(l: SalaryLine): string[] {
  return [
    l.openSessions > 0 ? `${l.openSessions} check-in${l.openSessions === 1 ? '' : 's'} never checked out (counted 0)` : null,
    l.missingRateDays > 0 ? `${l.missingRateDays} day${l.missingRateDays === 1 ? '' : 's'} with no hourly rate (counted 0)` : null,
    l.pendingPenalties > 0 ? `${l.pendingPenalties} penalt${l.pendingPenalties === 1 ? 'y' : 'ies'} still waiting (not counted)` : null,
  ].filter((x): x is string => x !== null)
}
const rateText = (l: SalaryLine) => (l.ratePaise === null ? 'No rate' : `${formatRupees(l.ratePaise)}/h${l.rateChanges > 0 ? ' (changed in month)' : ''}`)

function Salary() {
  const { pay } = useServices()
  const qc = useQueryClient()
  const today = istDate()
  const [month, setMonth] = useState(today.slice(0, 7))
  const [confirming, setConfirming] = useState(false)
  const [reopening, setReopening] = useState(false)
  const [reason, setReason] = useState('')
  const q = useQuery({ queryKey: ['salary', month], queryFn: () => pay.salaryMonth(month) })
  const done = (m: SalaryMonth) => { qc.setQueryData(['salary', month], m); setConfirming(false); setReopening(false); setReason('') }
  const finalise = useMutation({ mutationFn: () => pay.finalise(month), onSuccess: done })
  const reopen = useMutation({ mutationFn: () => pay.reopen(month, reason), onSuccess: done })
  const data = q.data
  const lines = data?.lines ?? []
  const totals = lines.reduce((t, l) => ({
    minutes: t.minutes + l.workedMinutes, base: t.base + l.basePaise, inc: t.inc + l.incentivePaise, pen: t.pen + l.penaltyPaise, total: t.total + l.totalPaise,
  }), { minutes: 0, base: 0, inc: 0, pen: 0, total: 0 })
  const warnings = lines.reduce((n, l) => n + warningsOf(l).length, 0)
  const monthOver = month < today.slice(0, 7)

  const exportCsv = () => {
    const rows = lines.map((l) => [l.employeeCode, l.fullName, l.daysPresent, (l.workedMinutes / 60).toFixed(2), l.openSessions, l.missingRateDays,
      l.ratePaise === null ? null : rupeesPlain(l.ratePaise), rupeesPlain(l.basePaise), rupeesPlain(l.incentivePaise), rupeesPlain(l.penaltyPaise),
      l.pendingPenalties, rupeesPlain(l.totalPaise)])
    downloadCsv(`arna-salary-${month}${data?.status === 'final' ? '' : '-draft'}.csv`, toCsv([
      ['Employee code', 'Name', 'Days present', 'Hours worked', 'Never checked out', 'Days without rate', 'Rate (₹/hour)', 'Base (₹)', 'Incentives (₹)', 'Penalties (₹)', 'Penalties waiting', 'Total (₹)'],
      ...rows,
    ]))
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
        <div className="w-48"><Field label="Month" type="month" max={today.slice(0, 7)} value={month} onChange={(e) => e.target.value && (setMonth(e.target.value), setConfirming(false), setReopening(false))} /></div>
        <Button variant="secondary" disabled={lines.length === 0} onClick={exportCsv}>Download CSV</Button>
        <Button variant="secondary" disabled={lines.length === 0} onClick={() => window.print()}>Statements as PDF</Button>
        {data?.status === 'draft' && monthOver && !confirming && <Button onClick={() => setConfirming(true)}>Finalise {monthTitle(month)}…</Button>}
        {data?.status === 'final' && !reopening && <Button variant="secondary" onClick={() => setReopening(true)}>Reopen…</Button>}
      </div>
      <ErrorBanner message={firstError(q.error, finalise.error, reopen.error)} />
      {confirming && (
        <Card className="mb-4 space-y-2 p-4 print:hidden">
          <p className="text-sm">Finalising freezes {monthTitle(month)}: later changes to rates, attendance or penalties will not change these numbers, and penalties and rates in this month are locked until someone reopens it.</p>
          {warnings > 0 && <p className="text-sm text-amber-700">There {warnings === 1 ? 'is 1 warning' : `are ${warnings} warnings`} below. Anything not fixed is frozen as it is.</p>}
          <div className="flex gap-2">
            <Button disabled={finalise.isPending} onClick={() => finalise.mutate()}>Finalise now</Button>
            <Button variant="secondary" onClick={() => setConfirming(false)}>Back</Button>
          </div>
        </Card>
      )}
      {reopening && (
        <Card className="mb-4 space-y-2 p-4 print:hidden">
          <label htmlFor="reopen-why" className="text-sm font-medium text-slate-700">Why reopen {monthTitle(month)}? (kept in the audit log)</label>
          <textarea id="reopen-why" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
          <div className="flex gap-2">
            <Button disabled={reopen.isPending || reason.trim().length < 3} onClick={() => reopen.mutate()}>Reopen</Button>
            <Button variant="secondary" onClick={() => setReopening(false)}>Back</Button>
          </div>
        </Card>
      )}
      {q.isPending && <Loading />}
      {data && (
        <div className="print:hidden">
          <p className="mb-3 text-sm text-slate-600">
            {data.status === 'final'
              ? <><Badge tone="green">Finalised</Badge> {monthTitle(month)}, on {stamp.format(new Date(data.finalisedAt!))}{data.finalisedByName ? ` by ${data.finalisedByName}` : ''}.</>
              : <><Badge tone="amber">Draft</Badge> {monthTitle(month)}, live numbers{monthOver ? '' : ' up to today'}. {monthOver ? 'Finalise it when the warnings are fixed.' : 'It can be finalised once the month is over.'}</>}
            {data.reopenReason && data.status === 'draft' && <> Reopened {data.reopenedAt ? stamp.format(new Date(data.reopenedAt)) : ''}: “{data.reopenReason}”.</>}
          </p>
          {lines.length === 0 ? <Empty title="Nobody to pay this month" hint="Employees appear here once they are active or have attendance in the month." /> : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>{['Employee', 'Days', 'Hours', 'Rate', 'Base', 'Incentives', 'Penalties', 'Total', 'Check'].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {lines.map((l) => {
                    const w = warningsOf(l)
                    return (
                      <tr key={l.employeeId} className="border-b border-slate-100 align-top last:border-0">
                        <td className="px-3 py-2"><span className="font-medium">{l.fullName}</span>{l.employeeCode && <span className="block text-xs text-slate-500">{l.employeeCode}</span>}</td>
                        <td className="px-3 py-2">{l.daysPresent}</td>
                        <td className="px-3 py-2">{formatHours(l.workedMinutes)}</td>
                        <td className="px-3 py-2">{rateText(l)}</td>
                        <td className="px-3 py-2">{formatRupees(l.basePaise)}</td>
                        <td className="px-3 py-2">{l.incentives > 0 ? `+${formatRupees(l.incentivePaise)} (${l.incentives})` : '–'}</td>
                        <td className="px-3 py-2">{l.penalties > 0 ? `−${formatRupees(l.penaltyPaise)} (${l.penalties})` : '–'}</td>
                        <td className="px-3 py-2 font-semibold">{formatRupees(l.totalPaise)}</td>
                        <td className="px-3 py-2 text-xs">{w.length === 0 ? <span className="text-green-700">OK</span> : w.map((x) => <span key={x} className="block text-amber-700">{x}</span>)}</td>
                      </tr>
                    )
                  })}
                  <tr className="border-t border-slate-300 font-semibold">
                    <td className="px-3 py-2">Total</td><td /><td className="px-3 py-2">{formatHours(totals.minutes)}</td><td />
                    <td className="px-3 py-2">{formatRupees(totals.base)}</td><td className="px-3 py-2">+{formatRupees(totals.inc)}</td>
                    <td className="px-3 py-2">−{formatRupees(totals.pen)}</td><td className="px-3 py-2">{formatRupees(totals.total)}</td><td />
                  </tr>
                </tbody>
              </table>
            </Card>
          )}
          {warnings > 0 && <p className="mt-2 text-xs text-slate-500">Fix a missed check-out with an attendance correction, set missing rates under Hourly rates, and ask people to answer waiting penalties.</p>}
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
          <h2 className="text-lg font-semibold">Salary statement: {monthTitle(data.month)}</h2>
          <p className="mb-3 text-slate-700">{data.status === 'final' ? `Final, ${stamp.format(new Date(data.finalisedAt!))}` : 'Draft, not final'}</p>
          <p className="font-medium">{l.fullName}{l.employeeCode ? ` (${l.employeeCode})` : ''}</p>
          <table className="mt-2 w-full max-w-md">
            <tbody>
              {[
                ['Days present', String(l.daysPresent)],
                ['Hours worked', formatHours(l.workedMinutes)],
                ['Hourly rate', rateText(l)],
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
  const raise = useMutation({
    mutationFn: () => pay.raise({ employeeId, kind, workDate, reason }),
    onSuccess: () => { setReason(''); void qc.invalidateQueries({ queryKey: ['pay-adjustments'] }); void qc.invalidateQueries({ queryKey: ['salary'] }) },
  })
  const amount = settings.data ? formatRupees(settings.data.adjustmentPaise) : '…'
  return (
    <Card className="mb-4 space-y-3 p-4">
      <p className="text-sm font-medium">Raise a penalty or give an incentive ({amount} each)</p>
      <ErrorBanner message={raise.isError ? errorMessage(raise.error) : null} />
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm font-medium text-slate-700"><span className="block">Employee</span>
          <select className={selectClass} value={employeeId} onChange={(e) => { setEmployeeId(e.target.value); raise.reset() }}>
            <option value="">Choose a person</option>
            {staff.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700"><span className="block">Type</span>
          <select className={selectClass} value={kind} onChange={(e) => setKind(e.target.value as PayAdjustmentKind)}>
            <option value="penalty">Penalty (the employee accepts or disputes)</option>
            <option value="incentive">Incentive (counts at once)</option>
          </select>
        </label>
        <Field label="Day it is about" type="date" max={today} value={workDate} onChange={(e) => e.target.value && setWorkDate(e.target.value)} />
      </div>
      <Field label="Reason (the employee sees this)" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!employeeId || reason.trim().length < 3 || raise.isPending} onClick={() => raise.mutate()}>
          {kind === 'penalty' ? `Raise ${amount} penalty` : `Give ${amount} incentive`}
        </Button>
        {raise.isSuccess && <span role="status" className="text-sm text-slate-600">{raise.data.kind === 'penalty' ? 'Penalty sent. It counts once the employee accepts it.' : 'Incentive given.'}</span>}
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
  const decide = useMutation({ mutationFn: (uphold: boolean) => pay.decideDispute({ id: a.id, uphold, note }), onSuccess: after })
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
          {a.disputeReason && <p className="text-sm text-amber-800">Employee disputes: “{a.disputeReason}”</p>}
          {a.decisionNote && <p className="text-xs text-slate-500">{a.decidedByName ?? 'Manager'}: “{a.decisionNote}”</p>}
        </div>
        {mode === 'none' && (
          <div className="flex gap-2">
            {a.status === 'disputed' && (mine
              ? <span className="text-xs text-slate-500">Another manager decides this, because you raised it.</span>
              : <Button onClick={() => setMode('decide')}>Decide…</Button>)}
            {a.status !== 'cancelled' && <Button variant="secondary" onClick={() => setMode('cancel')}>Cancel…</Button>}
          </div>
        )}
      </div>
      {mode !== 'none' && (
        <div className="mt-3 space-y-2">
          <label htmlFor={`note-${a.id}`} className="text-sm font-medium text-slate-700">{mode === 'decide' ? 'Your decision note (the employee sees this)' : 'Why cancel it? (the employee sees this)'}</label>
          <textarea id={`note-${a.id}`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
          <div className="flex flex-wrap gap-2">
            {mode === 'decide' ? (
              <>
                <Button disabled={decide.isPending || note.trim().length < 3} onClick={() => decide.mutate(true)}>Uphold penalty</Button>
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

function Adjustments() {
  const { pay } = useServices()
  const { session } = useSession()
  const today = istDate()
  const [month, setMonth] = useState(today.slice(0, 7))
  const [filter, setFilter] = useState<'all' | 'disputed' | 'pending'>('all')
  const q = useQuery({ queryKey: ['pay-adjustments', month], queryFn: () => pay.listAdjustments({ month }) })
  const rows = (q.data ?? []).filter((a) => filter === 'all' || a.status === filter)
  const disputed = (q.data ?? []).filter((a) => a.status === 'disputed').length
  const disputedLabel = disputed > 0 ? `Disputed (${disputed})` : 'Disputed'
  return (
    <>
      <RaiseForm />
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="w-48"><Field label="Month" type="month" max={today.slice(0, 7)} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
        <div role="tablist" aria-label="Filter" className="flex flex-wrap gap-2">
          {([['all', 'All'], ['disputed', disputedLabel], ['pending', 'Waiting for the employee']] as const).map(([k, label]) => (
            <Button key={k} role="tab" aria-selected={filter === k} variant={filter === k ? 'primary' : 'secondary'} onClick={() => setFilter(k)}>{label}</Button>
          ))}
        </div>
      </div>
      <ErrorBanner message={q.isError ? errorMessage(q.error) : null} />
      {q.isPending && <Loading />}
      {q.isSuccess && rows.length === 0 && <Empty title="Nothing here" hint={`No penalties or incentives for ${monthTitle(month)}${filter === 'all' ? '' : ' with this status'}.`} />}
      <div className="space-y-3">{rows.map((a) => <AdjustmentRow key={a.id} a={a} me={session!.profileId} />)}</div>
    </>
  )
}

// ---------------- Hourly rates ----------------
function Rates() {
  const { pay, employees } = useServices()
  const qc = useQueryClient()
  const today = istDate()
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const rates = useQuery({ queryKey: ['pay-rates'], queryFn: () => pay.listRates() })
  const staff = (people.data ?? []).filter((p) => p.role === 'employee' && p.isActive)
  const [employeeId, setEmployeeId] = useState('')
  const [rupees, setRupees] = useState('')
  const [from, setFrom] = useState(today)
  const [open, setOpen] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => pay.setRate({ employeeId, rupeesPerHour: Number(rupees), effectiveFrom: from }),
    onSuccess: () => { setRupees(''); void qc.invalidateQueries({ queryKey: ['pay-rates'] }); void qc.invalidateQueries({ queryKey: ['salary'] }) },
  })
  const byPerson = (id: string) => (rates.data ?? []).filter((r) => r.employeeId === id)
  const current = (list: PayRate[]) => list.find((r) => r.effectiveFrom <= today) ?? null
  const upcoming = (list: PayRate[]) => [...list].reverse().find((r) => r.effectiveFrom > today) ?? null
  return (
    <>
      <Card className="mb-4 space-y-3 p-4">
        <p className="text-sm font-medium">Set an hourly rate</p>
        <ErrorBanner message={save.isError ? errorMessage(save.error) : null} />
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-medium text-slate-700"><span className="block">Employee</span>
            <select className={selectClass} value={employeeId} onChange={(e) => { setEmployeeId(e.target.value); save.reset() }}>
              <option value="">Choose a person</option>
              {staff.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </select>
          </label>
          <Field label="₹ per hour" type="number" min={1} step="0.01" inputMode="decimal" value={rupees} onChange={(e) => setRupees(e.target.value)} />
          <Field label="From" type="date" value={from} hint="A raise from the 16th pays the new rate from the 16th" onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={!employeeId || Number(rupees) <= 0 || !Number.isFinite(Number(rupees)) || save.isPending} onClick={() => save.mutate()}>Save rate</Button>
          {save.isSuccess && <span role="status" className="text-sm text-slate-600">Saved: {formatRupees(save.data.ratePaise)}/h from {dayTitle(save.data.effectiveFrom)}.</span>}
        </div>
      </Card>
      <ErrorBanner message={rates.isError ? errorMessage(rates.error) : null} />
      {(rates.isPending || people.isPending) && <Loading />}
      {rates.isSuccess && people.isSuccess && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500"><tr><th className="px-4 py-2">Employee</th><th className="px-4 py-2">Rate now</th><th className="px-4 py-2">Coming up</th><th className="px-4 py-2" /></tr></thead>
            <tbody>
              {staff.map((p) => {
                const list = byPerson(p.id)
                const now = current(list)
                const next = upcoming(list)
                return (
                  <tr key={p.id} className="border-b border-slate-100 align-top last:border-0">
                    <td className="px-4 py-2 font-medium">{p.fullName}</td>
                    <td className="px-4 py-2">{now ? `${formatRupees(now.ratePaise)}/h since ${dayTitle(now.effectiveFrom)}` : <span className="text-amber-700">No rate set</span>}</td>
                    <td className="px-4 py-2">{next ? `${formatRupees(next.ratePaise)}/h from ${dayTitle(next.effectiveFrom)}` : '–'}</td>
                    <td className="px-4 py-2">
                      {list.length > 0 && <button type="button" className="text-xs text-brand-ink underline" onClick={() => setOpen(open === p.id ? null : p.id)}>{open === p.id ? 'Hide history' : `History (${list.length})`}</button>}
                      {open === p.id && (
                        <ul className="mt-1 text-xs text-slate-600">
                          {list.map((r) => <li key={r.id}>{formatRupees(r.ratePaise)}/h from {dayTitle(r.effectiveFrom)}{r.setByName ? ` · set by ${r.setByName}` : ''}</li>)}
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

// ---------------- Amount of penalties and incentives ----------------
function Settings() {
  const { pay } = useServices()
  const { session } = useSession()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['pay-settings'], queryFn: () => pay.settings() })
  const [rupees, setRupees] = useState('')
  const save = useMutation({
    mutationFn: () => pay.setAdjustmentAmount(Number(rupees)),
    onSuccess: (s) => { qc.setQueryData(['pay-settings'], s); setRupees('') },
  })
  const isAdmin = session?.role === 'admin'
  return (
    <Card className="max-w-xl space-y-3 p-4">
      <ErrorBanner message={q.isError ? errorMessage(q.error) : save.isError ? errorMessage(save.error) : null} />
      <p className="text-sm">Each penalty and each incentive is <strong>{q.data ? formatRupees(q.data.adjustmentPaise) : '…'}</strong>. A change applies to new ones only.</p>
      {isAdmin ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-40"><Field label="New amount (₹)" type="number" min={1} step="0.01" inputMode="decimal" value={rupees} onChange={(e) => setRupees(e.target.value)} /></div>
          <Button disabled={Number(rupees) <= 0 || !Number.isFinite(Number(rupees)) || save.isPending} onClick={() => save.mutate()}>Save amount</Button>
        </div>
      ) : <p className="text-xs text-slate-500">Only the Admin can change it.</p>}
    </Card>
  )
}
