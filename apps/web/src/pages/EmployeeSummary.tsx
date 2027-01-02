import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { formatDateShort, formatDuration, formatPercent, formatRupees, formatTimeIst, istDate, SCORECARD_COLOUR_LABEL, SCORECARD_LABEL, SCORECARD_MEASURES, scorecardMeaning, type ScorecardColour, type ScorecardVerdict } from '@arna/business-logic'
import { FLAG_LABEL, loadPersonMonth, payText, salaryWarnings, ServiceError, unpaidWhy, type PersonDayTone } from '@arna/services'
import { Avatar } from '../components/Avatar'
import { Badge, Button, Card, ErrorBanner, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const DAY_CLASS: Record<PersonDayTone, string> = {
  good: 'bg-green-50 text-green-800', plain: 'bg-surface-sunk text-slate-500', warn: 'bg-amber-50 text-amber-800', bad: 'bg-red-50 text-red-800',
  leave: 'bg-brand-soft text-brand-ink', empty: 'text-slate-300',
}
const COLOUR_TONE: Record<ScorecardColour, 'green' | 'amber' | 'red' | 'slate'> = { green: 'green', amber: 'amber', red: 'red', none: 'slate' }
const VERDICT_CLASS: Record<ScorecardVerdict, string> = { good: 'text-green-800', between: 'text-amber-800', watch: 'text-red-700' }
const TASK_TONE = { good: 'green', bad: 'red', plain: 'slate' } as const
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const monthName = (m: string) => new Date(`${m.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
/** Flags shown before "Show all". */
const FEW = 6
const plural = (v: number, one: string) => `${v} ${one}${v === 1 ? '' : 's'}`
const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1))

function PayLine({ label, value, total = false }: Readonly<{ label: string; value: string; total?: boolean }>) {
  return (
    <div className={`flex justify-between gap-3 ${total ? 'border-t border-slate-200 pt-1.5 font-semibold' : ''}`}>
      <dt className={total ? '' : 'text-slate-600'}>{label}</dt><dd className="tabular-nums">{value}</dd>
    </div>
  )
}

export default function EmployeeSummary() {
  const { id = '' } = useParams()
  const services = useServices()
  const [day, setDay] = useState('') // '' = the whole month
  const [allFlags, setAllFlags] = useState(false)
  const [params, setParams] = useSearchParams()
  const thisMonth = `${istDate().slice(0, 7)}-01`
  const asked = params.get('month')
  const month = asked && /^\d{4}-\d{2}$/.test(asked) ? `${asked}-01` : thisMonth
  const q = useQuery({ queryKey: ['employee-summary', id, month], queryFn: () => loadPersonMonth(services, { employeeId: id, month }) })

  const header = (
    <p className="mb-2 text-sm"><Link to="/people" className="text-slate-600 underline">← People</Link></p>
  )
  if (q.isLoading) return <>{header}<Loading /></>
  if (q.isError || !q.data) {
    const missing = q.error instanceof ServiceError && q.error.code === 'NOT_FOUND'
    return <>{header}<ErrorBanner message={missing ? 'This person is not on that month\u2019s statement. They may not be an employee, or the month may be before they joined.' : errorMessage(q.error)} /></>
  }

  const { person, summary: s, trend, leave, flagged, openDays, card, levels, days, tasks, adjustments, salary, salaryFinal, payPeriod, payPeriodOver } = q.data
  const t = s.totals
  const stats = s.stats
  const rep = s.report
  const worst = Math.max(...trend.map((x) => x.workingDaysConsidered), 1)
  const flagDays = new Set([...flagged.map((f) => f.event.istDate), ...openDays])
  const picked = day.startsWith(month.slice(0, 7)) && flagDays.has(day) ? day : ''
  const shownFlags = flagged.filter((f) => !picked || f.event.istDate === picked)
  const shownOpen = openDays.filter((d) => !picked || d === picked)

  return (
    <>
      {header}
      <div className="mb-2 flex items-center gap-4">
        <Avatar name={person.fullName} seed={person.employeeId} size={56} />
        <div className="min-w-0 flex-1">
          <PageHeader
            title={person.fullName}
            actions={<Link to={`/employees/${person.employeeId}`} className="text-sm underline">Edit details</Link>}
          />
          <p className="text-sm text-slate-500">
            {[person.jobTitle, person.workplaceName, person.employeeCode].filter(Boolean).join(' · ') || 'No job title yet'}
            {s.flexible && <span className="ml-2"><Badge tone="blue">Flexible hours</Badge></span>}
            {person.employmentStatus !== 'working' && <span className="ml-2"><Badge tone="amber">{person.employmentStatus === 'left' ? 'Left' : 'On leave'}</Badge></span>}
          </p>
        </div>
      </div>

      <div className="mb-4">
        <label className="text-sm text-slate-600">
          <span className="mr-2">Month</span>
          <input
            type="month" aria-label="Month" value={month.slice(0, 7)} max={thisMonth.slice(0, 7)}
            onChange={(e) => { const next = new URLSearchParams(params); if (e.target.value) next.set('month', e.target.value); else next.delete('month'); setParams(next, { replace: true }) }}
            className="rounded-lg border border-slate-300 bg-surface px-3 py-1.5 text-sm"
          />
        </label>
        <span className="ml-3 text-sm text-slate-500">{monthName(month)}</span>
      </div>

      {card && levels && (
        <Card className="mb-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="font-medium">How they are doing</h2>
            <Badge tone={COLOUR_TONE[card.colour]}>{SCORECARD_COLOUR_LABEL[card.colour]}</Badge>
          </div>
          {card.reasons.length > 0 && <p className="mb-3 text-sm text-slate-600">{card.reasons.join('. ')}.</p>}
          <dl aria-label="Scorecard" className="grid gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-5">
            {SCORECARD_MEASURES.map((m) => {
              const x = card.numbers[m]
              return (
                <div key={m}>
                  <dt className="text-sm text-slate-500">{SCORECARD_LABEL[m]}</dt>
                  <dd className={`text-2xl font-semibold tabular-nums ${x.verdict ? VERDICT_CLASS[x.verdict] : 'text-slate-500'}`}>{x.percent === null ? '–' : `${x.percent}%`}</dd>
                  <dd className="mt-0.5 text-xs text-slate-500">{scorecardMeaning(m, x, levels, card.flexible)}</dd>
                </div>
              )
            })}
          </dl>
        </Card>
      )}

      <Card className="mb-4">
        <h2 className="mb-1 font-medium">Every day</h2>
        <p className="mb-3 text-sm text-slate-600">
          {stats ? `${formatDuration(stats.workedMinutes)} worked${month === thisMonth ? ', today included' : ''}, ${formatDuration(stats.avgMinutesPerPresentDay)} on a usual day.` : 'This month has not started.'} Each box shows the hours worked that day.
        </p>
        <ol aria-label="Day by day" className="grid grid-cols-7 gap-1 sm:gap-1.5">
          {WEEKDAYS.map((w) => <li key={w} aria-hidden className="text-center text-xs text-slate-500">{w}</li>)}
          {days.map((d, i) => (
            <li key={d.date} style={i === 0 ? { gridColumnStart: ((new Date(`${d.date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1 } : undefined}
              className={`min-h-14 rounded-md border px-0.5 py-1 text-center text-xs ${flagDays.has(d.date) ? 'border-amber-500' : 'border-transparent'} ${DAY_CLASS[d.tone]}`}>
              <span className="block text-[11px] text-slate-500">{Number(d.date.slice(8))}</span>
              {d.hours && <span className="block text-sm font-semibold tabular-nums">{d.hours}</span>}
              {(d.hours === null || d.code !== 'P' || d.tone === 'warn') && <span className="block leading-tight">{d.word}</span>}
              {flagDays.has(d.date) && (
                <button type="button" onClick={() => setDay(d.date)} aria-label={`Show flags for ${formatDateShort(d.date)}`} className="mt-0.5 block w-full text-[10px] font-medium text-amber-800 underline">Flag</button>
              )}
            </li>
          ))}
        </ol>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><dt className="text-slate-500">{s.flexible ? 'Days worked' : 'Present days'}</dt><dd className="font-medium">{n(t.presentDays)} <span className="font-normal text-slate-500">of {s.employedDays} days</span></dd></div>
          {!s.flexible && <div><dt className="text-slate-500">Absent</dt><dd className="font-medium">{s.absentDates.length}{s.absentDates.length > 0 && <span className="font-normal text-slate-500"> on {s.absentDates.map((d) => Number(d.slice(8))).join(', ')} {monthName(month).split(' ')[0]}</span>}</dd></div>}
          {!s.flexible && <div><dt className="text-slate-500">Half days</dt><dd className="font-medium">{s.halfDays}{s.halfDays > 0 && <span className="font-normal text-slate-500"> counted half</span>}</dd></div>}
          {!s.flexible && <div><dt className="text-slate-500">Late arrivals</dt><dd className="font-medium">{stats?.lateDays ?? '–'}</dd></div>}
          <div><dt className="text-slate-500">Leave taken</dt><dd className="font-medium">{n(t.leavesCL + t.leavesSL + s.unpaidLeaveDays)}</dd></div>
          <div><dt className="text-slate-500">Days flagged for a look</dt><dd className="font-medium">{stats ? plural(stats.exceptionDays, 'day') : '–'}</dd></div>
          {!s.flexible && <div><dt className="text-slate-500">Days counted for pay</dt><dd className="font-medium">{n(t.workingDaysConsidered)} <span className="font-normal text-slate-500">of {t.totalDays}</span></dd></div>}
        </dl>
      </Card>

      <div className="mb-4 grid items-start gap-4 md:grid-cols-2">
        <Card>
          <h2 className="mb-1 font-medium">Tasks and checklist</h2>
          <p className="mb-3 text-sm text-slate-600">
            {rep ? `${rep.tasksGiven === 0 ? 'No one-time tasks given' : `${plural(rep.tasksGiven, 'one-time task')} given`}. ${rep.checklistDue > 0 ? `Checklist: ${rep.checklistDone} of ${rep.checklistDue} done (${formatPercent(s.checklistShare)}), ${rep.checklistMissed} missed.` : 'No checklist due.'}` : 'No checklist or task figures for this month.'}
          </p>
          {tasks.length > 0 && (
            <ul aria-label="Tasks" className="divide-y divide-slate-100 text-sm">
              {tasks.map((x, i) => (
                <li key={`${x.title}-${i}`} className="flex items-start justify-between gap-3 py-2">
                  <span>{x.title}{x.dueDate && <span className="block text-xs text-slate-500">Due {formatDateShort(x.dueDate)}</span>}</span>
                  <Badge tone={TASK_TONE[x.tone]}>{x.word}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="space-y-4">
          <Card>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-medium">Pay, {payPeriod.name}</h2>
              <Link to="/pay" className="text-sm text-slate-600 underline">Salary sheet</Link>
            </div>
            {salary === null ? <p className="text-sm text-slate-500">Not on this month&apos;s salary sheet.</p> : (
              <>
                <dl aria-label="Pay" className="space-y-1 text-sm">
                  <PayLine label={payText(salary.basis, salary.amountPaise)} value={salary.basis === 'monthly' ? formatRupees(salary.basePaise + salary.deductionPaise) : formatRupees(salary.basePaise)} />
                  {salary.deductionPaise > 0 && <PayLine label={`Unpaid: ${unpaidWhy(salary)}`} value={`−${formatRupees(salary.deductionPaise)}`} />}
                  {salary.incentivePaise > 0 && <PayLine label="Incentives" value={`+${formatRupees(salary.incentivePaise)}`} />}
                  {salary.penaltyPaise > 0 && <PayLine label="Penalties they signed for" value={`−${formatRupees(salary.penaltyPaise)}`} />}
                  <PayLine total label={salaryFinal ? 'Final pay' : 'Pay so far'} value={formatRupees(salary.totalPaise)} />
                </dl>
                {!salaryFinal && salary.basis === 'monthly' && !payPeriodOver && <p className="mt-2 text-xs text-slate-500">A full month&apos;s salary, less the days missed until today.</p>}
                {salaryWarnings(salary).map((w) => <p key={w} className="mt-1 text-xs text-amber-700">{w}</p>)}
              </>
            )}
          </Card>
          <Card>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-medium">Penalties and incentives</h2>
              <Link to="/pay?tab=adjustments" className="text-sm text-slate-600 underline">Give one</Link>
            </div>
            {adjustments.length === 0 ? <p className="text-sm text-slate-500">None this month.</p> : (
              <ul aria-label="Penalties and incentives" className="divide-y divide-slate-100 text-sm">
                {adjustments.map((a) => (
                  <li key={a.id} className="flex items-start justify-between gap-3 py-2">
                    <span>{a.kind === 'penalty' ? 'Penalty' : 'Incentive'}: {a.reason}<span className="block text-xs text-slate-500">{formatDateShort(a.workDate)} · {a.word}{a.counts ? '' : ', not counted in pay'}</span></span>
                    <span className={`whitespace-nowrap font-medium tabular-nums ${a.counts ? '' : 'text-slate-400 line-through'}`}>{a.kind === 'penalty' ? '−' : '+'}{formatRupees(a.amountPaise)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <div className="mb-4 grid gap-4 md:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-medium">Leave</h2>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-slate-500">Unpaid leave this month</dt><dd className="font-medium">{s.unpaidLeaveDays}</dd></div>
            <div><dt className="text-slate-500">Casual / sick this month</dt><dd className="font-medium">{t.leavesCL} / {t.leavesSL}</dd></div>
            {leave.map((b) => (
              <div key={b.leaveType}><dt className="text-slate-500">{b.leaveType === 'any' ? 'Left this year' : `${b.leaveType === 'casual' ? 'Casual' : 'Sick'} left this year`}</dt><dd className="font-medium">{n(b.remaining)} of {n(b.allowance)}</dd></div>
            ))}
          </dl>
        </Card>
        <Card>
          <h2 className="mb-3 font-medium">Last months</h2>
          {trend.length === 0 ? <p className="text-sm text-slate-500">No earlier months yet.</p> : (
            <ul className="space-y-2 text-sm">
              {trend.map((x) => (
                <li key={x.month} className="flex items-center gap-3">
                  <span className="w-24 shrink-0 text-slate-600">{monthName(x.month)}</span>
                  <span aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-surface-sunk"><span className="block h-2 rounded-full bg-brand" style={{ width: `${Math.round((x.workingDaysConsidered / worst) * 100)}%` }} /></span>
                  <span className="w-28 shrink-0 text-right tabular-nums">{n(x.presentDays)} present{x.absentDays > 0 ? `, ${n(x.absentDays)} absent` : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div><h2 className="font-medium">Flags</h2><p className="text-sm text-slate-600">Check-ins worth a look. They still count, unless a manager chose not to count one.</p></div>
          <select aria-label="Flag day" value={picked} onChange={(e) => setDay(e.target.value)} className="rounded-lg border border-slate-300 bg-surface px-3 py-1.5 text-sm">
            <option value="">All of {monthName(month)}</option>
            {[...flagDays].sort((a, b) => b.localeCompare(a)).map((d) => <option key={d} value={d}>{formatDateShort(d)}</option>)}
          </select>
        </div>
        {flagDays.size === 0 ? <p className="text-sm text-slate-500">Nothing flagged this month.</p> : (
          <ul aria-label="Flags" className="divide-y divide-slate-100 text-sm">
            {shownOpen.map((d) => (
              <li key={`open-${d}`} className="flex flex-wrap items-center gap-2 py-2">
                <span className="w-28 shrink-0 text-slate-600">{formatDateShort(d)}</span>
                <Badge tone="red">Never checked out</Badge>
              </li>
            ))}
            {(picked || allFlags ? shownFlags : shownFlags.slice(0, FEW)).map((f) => (
              <li key={f.event.id} className="py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-28 shrink-0 text-slate-600">{formatDateShort(f.event.istDate)}</span>
                  <span className="w-36 shrink-0 tabular-nums">{f.event.eventType === 'check_in' ? 'In' : 'Out'} {formatTimeIst(f.event.occurredAt)}</span>
                  {f.flags.map((k) => <Badge key={k} tone="amber">{FLAG_LABEL[k]}</Badge>)}
                  {f.notCounted && <Badge tone="red">Not counted</Badge>}
                </div>
                {f.notDone.length > 0 && <p className="mt-1 text-slate-600">Not done: {f.notDone.join(', ')}</p>}
              </li>
            ))}
          </ul>
        )}
        {!picked && !allFlags && shownFlags.length > FEW && <Button variant="secondary" onClick={() => setAllFlags(true)}>Show all {shownFlags.length}</Button>}
      </Card>
    </>
  )
}
