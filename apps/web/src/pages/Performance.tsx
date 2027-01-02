import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatHours, formatRupees, istDate, toCsv, type DayHours } from '@arna/business-logic'
import { LEAVE_TYPE_LABEL } from '@arna/validation'
import { summarise, type PersonSummary } from './performance/summary'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader } from '../components/ui'
import { downloadCsv } from '../lib/download'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { ScorecardLevelsForm } from '../components/ScorecardLevelsForm'
import { Hours } from './performance/Hours'
import { Adjustments, AmountPicker, Rates, Salary, Settings } from './performance/Money'

const selectClass = 'mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm'
const longMonth = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const weekday = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
const clock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })
const monthTitle = (m: string) => longMonth.format(new Date(`${m.slice(0, 7)}-01T00:00:00Z`))
const monthEnd = (m: string) => { const d = new Date(`${m.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10) }

type Tab = 'overview' | 'hours' | 'adjustments' | 'salary' | 'rates' | 'settings'
const TABS: [Tab, string][] = [
  ['overview', 'Overview'], ['hours', 'Hours by day'], ['adjustments', 'Penalties and incentives'], ['salary', 'Salary'], ['rates', 'Pay per person'], ['settings', 'Settings'],
]

export default function Performance() {
  const [params, setParams] = useSearchParams()
  const tab = (TABS.find(([k]) => k === params.get('tab'))?.[0] ?? 'overview')
  const setTab = (t: Tab) => { const next = new URLSearchParams(params); if (t === 'overview') next.delete('tab'); else next.set('tab', t); setParams(next, { replace: true }) }
  return (
    <>
      <PageHeader title="Performance" />
      <p className="mb-4 max-w-3xl text-sm text-slate-600 print:hidden">
        How each person is doing: attendance against their own shift, overtime, duties and tasks, incentives and penalties. Salary is one part of it.
        Arna prepares the numbers; it does not pay anyone.
      </p>
      <div role="tablist" aria-label="Performance sections" className="mb-4 flex flex-wrap gap-2 print:hidden">
        {TABS.map(([k, label]) => (
          <Button key={k} role="tab" aria-selected={tab === k} variant={tab === k ? 'primary' : 'secondary'} onClick={() => setTab(k)}>{label}</Button>
        ))}
      </div>
      {tab === 'overview' && <Overview />}
      {tab === 'hours' && <Hours />}
      {tab === 'adjustments' && <Adjustments />}
      {tab === 'salary' && <Salary />}
      {tab === 'rates' && <Rates />}
      {tab === 'settings' && <><Settings /><ScorecardLevelsForm /></>}
    </>
  )
}

// ---------------- the overview ----------------
function Tile({ label, value, sub }: Readonly<{ label: string; value: string; sub?: string }>) {
  return (
    <div role="group" aria-label={`${label}: ${value}`} className="rounded-xl border border-slate-200 bg-surface p-4">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-extrabold">{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  )
}

function Overview() {
  const services = useServices()
  const [params, setParams] = useSearchParams()
  const today = istDate()
  const month = params.get('month') ?? today.slice(0, 7)
  const employeeId = params.get('employee') ?? ''
  const workplaceId = params.get('workplace') ?? ''
  const selected = params.get('person')
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }
  const m0 = `${month}-01`
  const upto = monthEnd(month) < today ? monthEnd(month) : today
  const people = useQuery({ queryKey: ['employees'], queryFn: () => services.employees.list() })
  const wps = useQuery({ queryKey: ['workplaces'], queryFn: () => services.workplaces.list() })
  const links = useQuery({ queryKey: ['workplace-assignments'], queryFn: () => services.workplaces.listAssignments() })
  const allStaff = (people.data ?? []).filter((p) => p.role === 'employee' && p.isActive)
  const here = workplaceId ? new Set((links.data ?? []).filter((a) => a.workplaceId === workplaceId).map((a) => a.employeeId)) : null
  const staff = allStaff.filter((p) => (!employeeId || p.id === employeeId) && (!here || here.has(p.id)))
  const q = useQuery({
    queryKey: ['performance', month, staff.map((p) => p.id).join(',')],
    enabled: people.isSuccess && (!workplaceId || links.isSuccess) && m0 <= today,
    queryFn: async () => {
      const [report, adjustments, ...days] = await Promise.all([
        services.reports.monthly(month),
        services.pay.listAdjustments({ month }),
        ...staff.map((p) => services.reports.employeeDays(p.id, m0, upto)),
      ])
      return staff.map((p, i) => summarise(p, days[i] as DayHours[], today, report.find((r) => r.employeeId === p.id) ?? null, adjustments))
    },
  })
  const rows = q.data ?? []
  const sum = (f: (r: PersonSummary) => number) => rows.reduce((t, r) => t + f(r), 0)
  const dutiesDue = sum((r) => r.report?.checklistDue ?? 0)
  const dutiesDone = sum((r) => r.report?.checklistDone ?? 0)
  const person = rows.find((r) => r.employeeId === selected) ?? null

  const exportCsv = () => downloadCsv(`arna-performance-${month}.csv`, toCsv([
    ['Name', 'Days present', 'Absent', 'Leave', 'Late in', 'Late out', 'Short days', 'Hours worked', 'Overtime hours', 'Never checked out',
      'Duties due', 'Duties done', 'Duties done late', 'Duties missed', 'Tasks done on time', 'Tasks done late', 'Tasks still open',
      'Incentives (₹)', 'Penalties (₹)'],
    ...rows.map((r) => [r.name, r.present, r.absent, r.leave, r.lateIn, r.lateOut, r.shortDays, (r.workedMinutes / 60).toFixed(2), (r.overtimeMinutes / 60).toFixed(2),
      r.openDays, r.report?.checklistDue ?? 0, r.report?.checklistDone ?? 0, r.report?.checklistDoneLate ?? 0, r.report?.checklistMissed ?? 0,
      r.report?.doneOnTime ?? 0, r.report?.doneLate ?? 0, r.report?.stillOpen ?? 0, (r.incentivePaise / 100).toFixed(2), (r.penaltyPaise / 100).toFixed(2)]),
  ]))

  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-4 print:hidden">
        <Field label="Month" type="month" max={today.slice(0, 7)} value={month} onChange={(e) => e.target.value && set({ month: e.target.value, person: null })} />
        <label className="text-sm font-medium text-slate-700"><span className="block">Person</span>
          <select className={selectClass} value={employeeId} onChange={(e) => set({ employee: e.target.value || null, person: e.target.value || null })}>
            <option value="">Everyone</option>
            {allStaff.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700"><span className="block">Workplace</span>
          <select className={selectClass} value={workplaceId} onChange={(e) => set({ workplace: e.target.value || null })}>
            <option value="">All workplaces</option>
            {(wps.data ?? []).filter((w) => w.isActive).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        <div className="flex items-end"><Button variant="secondary" disabled={rows.length === 0} onClick={exportCsv}>Download CSV</Button></div>
      </div>
      <ErrorBanner message={q.isError ? errorMessage(q.error) : people.isError ? errorMessage(people.error) : null} />
      {(q.isPending && q.fetchStatus !== 'idle') || people.isPending ? <Loading /> : null}
      {q.isSuccess && rows.length === 0 && <Empty title="Nobody here" hint="Active employees appear here. Check the person and workplace filters." />}
      {rows.length > 0 && (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-4">
            <Tile label="Late arrivals" value={String(sum((r) => r.lateIn))} sub={`${sum((r) => r.lateOut)} late leavings (not overtime)`} />
            <Tile label="Overtime" value={formatHours(sum((r) => r.overtimeMinutes))} sub="beyond each person's own shift" />
            <Tile label="Absent days" value={String(sum((r) => r.absent))} sub={`${sum((r) => r.leave)} leave days`} />
            <Tile label="Duties done" value={dutiesDue === 0 ? '–' : `${Math.round((dutiesDone / dutiesDue) * 100)}%`} sub={`${dutiesDone} of ${dutiesDue} due`} />
          </div>
          <p className="mb-2 text-sm text-slate-600">
            {monthTitle(month)}{upto < monthEnd(month) ? ', up to today' : ''}. Coming in late and staying late to make up the hours is flagged, not counted as overtime.
            Choose a name for the day-by-day view.
          </p>
          <Card className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
                <tr>{['Employee', 'Present', 'Absent', 'Leave', 'Late in', 'Late out', 'Hours', 'Overtime', 'Duties done', 'Tasks on time', 'Incentives', 'Penalties', ''].map((h) => <th key={h} scope="col" className="px-3 py-2">{h}</th>)}</tr>
              </thead>
              <tbody>
                {rows.map((r) => <OverviewRow key={r.employeeId} r={r} month={month} upto={upto} open={selected === r.employeeId} onOpen={() => set({ person: selected === r.employeeId ? null : r.employeeId })} />)}
              </tbody>
            </table>
          </Card>
          {person && <PersonDetail r={person} month={month} />}
        </>
      )}
    </>
  )
}

function OverviewRow({ r, month, upto, open, onOpen }: Readonly<{ r: PersonSummary; month: string; upto: string; open: boolean; onOpen: () => void }>) {
  const [rewarding, setRewarding] = useState(false)
  const rep = r.report
  return (
    <>
      <tr className="border-b border-slate-100 align-top last:border-0">
        <td className="px-3 py-2">
          <button type="button" className="text-left font-medium text-brand-ink underline-offset-2 hover:underline" aria-expanded={open} onClick={onOpen}>{r.name}</button>
          {r.openDays > 0 && <span className="block text-xs text-amber-700">{r.openDays} day{r.openDays === 1 ? '' : 's'} never checked out</span>}
        </td>
        <td className="px-3 py-2">{r.present}</td>
        <td className="px-3 py-2">{r.absent > 0 ? <span className="text-red-700">{r.absent}</span> : 0}</td>
        <td className="px-3 py-2">{r.leave}</td>
        <td className="px-3 py-2">{r.lateIn > 0 ? <span className="text-amber-700">{r.lateIn}</span> : 0}</td>
        <td className="px-3 py-2">{r.lateOut}</td>
        <td className="px-3 py-2">{formatHours(r.workedMinutes)}{r.shortDays > 0 && <span className="block text-xs text-slate-500">{r.shortDays} short day{r.shortDays === 1 ? '' : 's'}</span>}</td>
        <td className="px-3 py-2">{r.overtimeMinutes > 0 ? <strong>{formatHours(r.overtimeMinutes)}</strong> : '–'}</td>
        <td className="px-3 py-2">{rep && rep.checklistDue > 0 ? `${rep.checklistDone} of ${rep.checklistDue}` : '–'}{rep && rep.checklistMissed > 0 && <span className="block text-xs text-red-700">{rep.checklistMissed} missed</span>}</td>
        <td className="px-3 py-2">{rep && rep.doneOnTime + rep.doneLate + rep.stillOpen > 0 ? `${rep.doneOnTime} of ${rep.doneOnTime + rep.doneLate + rep.stillOpen}` : '–'}</td>
        <td className="px-3 py-2">{r.incentives > 0 ? `+${formatRupees(r.incentivePaise)}` : '–'}</td>
        <td className="px-3 py-2">{r.penalties > 0 ? `−${formatRupees(r.penaltyPaise)}` : '–'}</td>
        <td className="px-3 py-2"><Button variant="secondary" aria-expanded={rewarding} onClick={() => setRewarding(!rewarding)}>Reward…</Button></td>
      </tr>
      {rewarding && (
        <tr className="border-b border-slate-100">
          <td colSpan={13} className="px-3 py-3"><RewardForm r={r} month={month} workDate={upto} onDone={() => setRewarding(false)} /></td>
        </tr>
      )}
    </>
  )
}

/** Give an incentive from the overview: a quick amount or a typed one. */
function RewardForm({ r, month, workDate, onDone }: Readonly<{ r: PersonSummary; month: string; workDate: string; onDone: () => void }>) {
  const { pay } = useServices()
  const qc = useQueryClient()
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState(r.overtimeMinutes > 0 ? `Overtime in ${monthTitle(month)}: ${formatHours(r.overtimeMinutes)}` : '')
  const give = useMutation({
    mutationFn: () => pay.raise({ employeeId: r.employeeId, kind: 'incentive', workDate, reason, rupees: Number(amount) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['performance'] }); void qc.invalidateQueries({ queryKey: ['pay-adjustments'] }); void qc.invalidateQueries({ queryKey: ['salary'] }) },
  })
  const valid = Number(amount) > 0 && Number.isFinite(Number(amount)) && reason.trim().length >= 3
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Incentive for {r.name} (counts at once and shows on their phone)</p>
      <ErrorBanner message={give.isError ? errorMessage(give.error) : null} />
      <AmountPicker idPrefix={`reward-${r.employeeId}`} value={amount} onChange={(v) => { setAmount(v); give.reset() }} />
      <Field label="Reason (they see this)" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={!valid || give.isPending || give.isSuccess} onClick={() => give.mutate()}>
          {Number(amount) > 0 ? `Give ${formatRupees(Math.round(Number(amount) * 100))}` : 'Give incentive'}
        </Button>
        <Button variant="secondary" onClick={onDone}>{give.isSuccess ? 'Close' : 'Back'}</Button>
        {give.isSuccess && <span role="status" className="text-sm text-slate-600">Incentive given.</span>}
      </div>
    </div>
  )
}

// ---------------- one person ----------------
/** A pie of parts with labels; each slice has its words in the legend, so the chart is not the only way to read it. */
function Pie({ title, parts }: Readonly<{ title: string; parts: { label: string; value: number; className: string }[] }>) {
  const total = parts.reduce((t, p) => t + p.value, 0)
  const R = 48
  const shown = parts.filter((p) => p.value > 0)
  const starts = shown.map((_, i) => -Math.PI / 2 + (shown.slice(0, i).reduce((t, p) => t + p.value, 0) / total) * Math.PI * 2)
  const arcs = shown.map((p, i) => {
    const a = (p.value / total) * Math.PI * 2
    const x1 = 50 + R * Math.cos(starts[i]!), y1 = 50 + R * Math.sin(starts[i]!)
    const x2 = 50 + R * Math.cos(starts[i]! + a), y2 = 50 + R * Math.sin(starts[i]! + a)
    const d = a >= Math.PI * 2 - 1e-6
      ? `M 50 ${50 - R} A ${R} ${R} 0 1 1 49.99 ${50 - R} Z`
      : `M 50 50 L ${x1} ${y1} A ${R} ${R} 0 ${a > Math.PI ? 1 : 0} 1 ${x2} ${y2} Z`
    return { d, ...p }
  })
  const summary = parts.map((p) => `${p.value} ${p.label.toLowerCase()}`).join(', ')
  return (
    <figure className="flex items-center gap-4">
      {total === 0
        ? <div className="flex h-24 w-24 items-center justify-center rounded-full border border-dashed border-slate-300 text-xs text-slate-500">None</div>
        : <svg viewBox="0 0 100 100" className="h-24 w-24" role="img" aria-label={`${title}: ${summary}`}>{arcs.map((a) => <path key={a.label} d={a.d} className={a.className} />)}</svg>}
      <figcaption className="text-sm">
        <span className="block font-medium">{title}</span>
        {parts.map((p) => (
          <span key={p.label} className="flex items-center gap-2 text-slate-600">
            <span aria-hidden className={`inline-block h-2.5 w-2.5 rounded-sm ${p.className.replace('fill-', 'bg-')}`} />{p.label}: {p.value}
          </span>
        ))}
      </figcaption>
    </figure>
  )
}

const KIND_TEXT: Record<DayHours['kind'], string> = { working: '', off: 'Day off', holiday: 'Holiday', leave: 'Leave' }

function dayFlags(d: DayHours, today: string): { text: string; tone: 'slate' | 'green' | 'red' | 'amber' | 'blue' }[] {
  const out: { text: string; tone: 'slate' | 'green' | 'red' | 'amber' | 'blue' }[] = []
  if (d.kind === 'leave') out.push({ text: `${LEAVE_TYPE_LABEL[d.leaveType ?? 'casual']}${d.leavePaid === false ? ' (unpaid)' : ''}`, tone: 'blue' })
  else if (d.kind !== 'working') out.push({ text: KIND_TEXT[d.kind], tone: 'slate' })
  if (d.kind === 'working' && d.firstIn === null) out.push(d.date < today ? { text: 'Absent', tone: 'red' } : { text: 'Not in yet', tone: 'slate' })
  if (d.lateIn) out.push({ text: 'Late in', tone: 'amber' })
  if (d.lateOut) out.push({ text: 'Late out', tone: 'slate' })
  if (d.shortMinutes > 0) out.push({ text: `Short ${formatHours(d.shortMinutes)}`, tone: 'amber' })
  if (d.overtimeMinutes > 0) out.push({ text: `Overtime ${formatHours(d.overtimeMinutes)}`, tone: 'green' })
  if (d.openSession && d.date < today) out.push({ text: 'Never checked out', tone: 'red' })
  if (d.autoOut) out.push({ text: 'Checked out automatically', tone: 'amber' })
  return out
}

function PersonDetail({ r, month }: Readonly<{ r: PersonSummary; month: string }>) {
  const today = istDate()
  const rep = r.report
  const shown = [...r.days].reverse()
  return (
    <Card className="mt-4 space-y-4 p-4">
      <h2 className="text-lg font-semibold">{r.name}: {monthTitle(month)}</h2>
      <div className="flex flex-wrap gap-8">
        <Pie title="Days" parts={[
          { label: 'On time', value: r.present - r.lateIn, className: 'fill-green-500' },
          { label: 'Late in', value: r.lateIn, className: 'fill-amber-400' },
          { label: 'Absent', value: r.absent, className: 'fill-red-400' },
          { label: 'Leave', value: r.leave, className: 'fill-sky-400' },
        ]} />
        <Pie title="Duties" parts={[
          { label: 'Done on time', value: rep ? rep.checklistOnTime : 0, className: 'fill-green-500' },
          { label: 'Done late', value: rep ? rep.checklistDoneLate : 0, className: 'fill-amber-400' },
          { label: 'Missed', value: rep ? rep.checklistMissed : 0, className: 'fill-red-400' },
        ]} />
        <Pie title="Tasks" parts={[
          { label: 'Done on time', value: rep ? rep.doneOnTime : 0, className: 'fill-green-500' },
          { label: 'Done late', value: rep ? rep.doneLate : 0, className: 'fill-amber-400' },
          { label: 'Still open', value: rep ? rep.stillOpen : 0, className: 'fill-slate-400' },
        ]} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
            <tr>{['Day', 'In', 'Out', 'Worked', 'Shift hours', ''].map((h) => <th key={h} scope="col" className="px-3 py-2">{h}</th>)}</tr>
          </thead>
          <tbody>
            {shown.map((d) => (
              <tr key={d.date} className="border-b border-slate-100 last:border-0">
                <td className="px-3 py-1.5">{weekday.format(new Date(`${d.date}T00:00:00Z`))}</td>
                <td className="px-3 py-1.5">{d.firstIn ? clock.format(new Date(d.firstIn)) : '–'}</td>
                <td className="px-3 py-1.5">{d.lastOut ? clock.format(new Date(d.lastOut)) : '–'}</td>
                <td className="px-3 py-1.5">{d.workedMinutes > 0 ? formatHours(d.workedMinutes) : '–'}</td>
                <td className="px-3 py-1.5">{d.paidMinutes > 0 ? formatHours(d.paidMinutes) : '–'}</td>
                <td className="px-3 py-1.5"><span className="flex flex-wrap gap-1">{dayFlags(d, today).map((f) => <Badge key={f.text} tone={f.tone}>{f.text}</Badge>)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">
        Worked = check-in to check-out.
        Shift hours are the paid hours of that day&apos;s shift.
      </p>
    </Card>
  )
}
