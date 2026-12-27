import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { formatDateShort, formatDuration, formatPercent, formatTimeIst, istDate, weekdayLetter, type StatementCode } from '@arna/business-logic'
import { FLAG_LABEL, loadEmployeeSummary, ServiceError } from '@arna/services'
import { Avatar } from '../components/Avatar'
import { Badge, Card, ErrorBanner, Loading, PageHeader, Stat } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const CODE_LABEL: Record<StatementCode, string> = {
  P: 'Present', WO: 'Weekly off', HD: 'Half day', A: 'Absent', CL: 'Casual leave', SL: 'Sick leave', L: 'Leave without pay', H: 'Public holiday', '': 'Not employed, or not yet',
}
const CODE_CLASS: Record<StatementCode, string> = {
  P: 'bg-green-50 text-green-800', WO: 'bg-surface-sunk text-slate-500', HD: 'bg-amber-50 text-amber-800', A: 'bg-red-50 text-red-800 font-semibold',
  CL: 'bg-brand-soft text-brand-ink', SL: 'bg-brand-soft text-brand-ink', L: 'bg-red-50 text-red-800', H: 'bg-surface-sunk text-slate-600', '': 'text-slate-300',
}
const monthName = (m: string) => new Date(`${m.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1))

export default function EmployeeSummary() {
  const { id = '' } = useParams()
  const services = useServices()
  const [day, setDay] = useState('') // '' = the whole month
  const [params, setParams] = useSearchParams()
  const thisMonth = `${istDate().slice(0, 7)}-01`
  const asked = params.get('month')
  const month = asked && /^\d{4}-\d{2}$/.test(asked) ? `${asked}-01` : thisMonth
  const q = useQuery({ queryKey: ['employee-summary', id, month], queryFn: () => loadEmployeeSummary(services, { employeeId: id, month }) })

  const header = (
    <p className="mb-2 text-sm"><Link to="/employees" className="text-slate-600 underline">← Employees</Link></p>
  )
  if (q.isLoading) return <>{header}<Loading /></>
  if (q.isError || !q.data) {
    const missing = q.error instanceof ServiceError && q.error.code === 'NOT_FOUND'
    return <>{header}<ErrorBanner message={missing ? 'This person is not on that month\u2019s statement. They may not be an employee, or the month may be before they joined.' : errorMessage(q.error)} /></>
  }

  const { person, summary: s, strip, trend, leave, flagged, openDays } = q.data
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

      {s.flags.length > 0 && (
        <div role="status" className="mb-4 flex flex-wrap gap-2">
          {s.flags.map((f) => <Badge key={f} tone="amber">{f}</Badge>)}
        </div>
      )}

      {s.flexible ? (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Days worked" value={n(t.presentDays)} note={`of ${t.totalDays} days in the month`} tone="good" />
          <Stat label="Hours worked" value={stats ? formatDuration(stats.workedMinutes) : '–'} />
          <Stat label="Average per day worked" value={stats ? formatDuration(stats.avgMinutesPerPresentDay) : '–'} />
          <Stat label="Leave taken" value={n(t.leavesCL + t.leavesSL + s.unpaidLeaveDays)} />
        </div>
      ) : (
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Present days" value={n(t.presentDays)} note={`of ${s.employedDays} on the books`} tone="good" />
        <Stat label="Absent" value={n(t.absentLeaves)} tone={t.absentLeaves > 0 ? 'bad' : 'plain'} />
        <Stat label="Half days" value={s.halfDays} tone={s.halfDays > 0 ? 'warn' : 'plain'} />
        <Stat label="Working days considered" value={n(t.workingDaysConsidered)} note={`of ${t.totalDays} days`} />
        <Stat label="Attendance rate" value={formatPercent(stats?.attendanceRate ?? null)} note="of scheduled days" />
        <Stat label="On time" value={formatPercent(stats?.punctualityRate ?? null)} note={stats ? `${stats.lateDays} late` : undefined} />
      </div>
      )}

      <Card className="mb-4">
        <h2 className="mb-3 font-medium">Day by day</h2>
        <ol aria-label="Day by day" className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1.5">
          {strip.map((d) => (
            <li key={d.date} title={`${d.date}: ${CODE_LABEL[d.code]}${flagDays.has(d.date) ? ', flagged' : ''}`} className={`rounded-md border px-1 py-1.5 text-center text-xs ${flagDays.has(d.date) ? 'border-amber-500' : 'border-slate-200'} ${CODE_CLASS[d.code]}`}>
              <span className="block text-[10px] text-slate-500">{weekdayLetter(d.date)} {Number(d.date.slice(8))}</span>
              <span className="block font-medium">{d.code || '·'}</span>
              {flagDays.has(d.date) && (
                <button type="button" onClick={() => setDay(d.date)} aria-label={`Show flags for ${formatDateShort(d.date)}`} className="mt-0.5 block w-full text-[10px] font-medium text-amber-800 underline">Flag</button>
              )}
            </li>
          ))}
        </ol>
        <p className="mt-3 text-xs text-slate-500">P present · WO weekly off · HD half day · A absent · CL casual · SL sick · L leave without pay · H holiday · · not employed that day, or the day has not come</p>
        {s.absentDates.length > 0 && <p className="mt-2 text-sm text-red-800">Absent on {s.absentDates.map((d) => Number(d.slice(8))).join(', ')} {monthName(month).split(' ')[0]}</p>}
      </Card>

      <Card className="mb-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Flags</h2>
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
            {shownFlags.map((f) => (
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
      </Card>

      <div className="mb-4 grid gap-4 md:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-medium">Hours and lateness</h2>
          {stats ? (
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-slate-500">Hours worked</dt><dd className="font-medium">{formatDuration(stats.workedMinutes)}</dd></div>
              <div><dt className="text-slate-500">Average per day</dt><dd className="font-medium">{formatDuration(stats.avgMinutesPerPresentDay)}</dd></div>
              {!s.flexible && <div><dt className="text-slate-500">Late arrivals</dt><dd className="font-medium">{stats.lateDays}</dd></div>}
              <div><dt className="text-slate-500">Location exceptions</dt><dd className="font-medium">{stats.exceptionDays}</dd></div>
            </dl>
          ) : <p className="text-sm text-slate-500">Nothing to show for a month that has not started.</p>}
        </Card>
        <Card>
          <h2 className="mb-3 font-medium">Work</h2>
          {rep ? (
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-slate-500">Checklist done</dt><dd className="font-medium">{rep.checklistDue > 0 ? `${rep.checklistDone} of ${rep.checklistDue} (${formatPercent(s.checklistShare)})` : 'Nothing due'}</dd></div>
              <div><dt className="text-slate-500">Checklist missed</dt><dd className="font-medium">{rep.checklistMissed}</dd></div>
              <div><dt className="text-slate-500">Tasks given</dt><dd className="font-medium">{rep.tasksGiven}</dd></div>
              <div><dt className="text-slate-500">Done on time / late</dt><dd className="font-medium">{rep.doneOnTime} / {rep.doneLate}</dd></div>
              <div><dt className="text-slate-500">Still open</dt><dd className="font-medium">{rep.stillOpen}</dd></div>
            </dl>
          ) : <p className="text-sm text-slate-500">No checklist or task figures for this month.</p>}
        </Card>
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
    </>
  )
}
