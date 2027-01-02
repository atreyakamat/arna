import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { formatDateLong, formatDuration, formatTimeIst, istDate } from '@arna/business-logic'
import { FLAG_LABEL, loadDashboard, type FlagKind, type TeamStatus } from '@arna/services'
import { GettingStarted } from '../components/GettingStarted'
import { Badge, Card, Empty, ErrorBanner, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const STATUS_TEXT: Record<TeamStatus, string> = { working: 'At work', done: 'Left for the day', not_in: 'Not in yet', off: 'Day off', on_leave: 'On leave', flexible: 'Flexible hours' }
const STATUS_TONE = { working: 'green', done: 'green', not_in: 'amber', off: 'slate', on_leave: 'slate', flexible: 'blue' } as const

const pct = (r: number | null) => (r === null ? '—' : `${Math.round(r * 100)}%`)

/* One figure on the board. Every tile is the same height whatever its wording, and the number is the thing
   the eye lands on: the label above it stays quiet, the explanation sits at the bottom. */
function Tile({ label, value, sub, tone = 'slate', to }: { label: string; value: string | number; sub?: string; tone?: 'slate' | 'green' | 'red' | 'amber'; to?: string }) {
  const cls = {
    slate: 'border-slate-200 bg-surface',
    green: 'border-green-300/60 bg-green-50 text-green-900',
    red: 'border-red-300/60 bg-red-50 text-red-900',
    amber: 'border-amber-300/60 bg-amber-50 text-amber-900',
  }[tone]
  const body = (
    <div role="group" aria-label={`${label}: ${value}`}
      className={`flex h-full flex-col rounded-xl border p-4 ${cls} ${to ? 'hover:border-slate-300' : ''}`}>
      <div className="text-xs font-medium">{label}</div>
      <div className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
      {sub && <div className="mt-auto pt-1.5 text-xs opacity-65">{sub}</div>}
    </div>
  )
  return to ? <Link to={to} className="block h-full">{body}</Link> : body
}

/** The live board for management: who is in, who is late, what needs a decision. Updates by itself. */
export default function Today() {
  const services = useServices()
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => loadDashboard(services), placeholderData: (prev) => prev })
  const [dept, setDept] = useState<string | null>(null)

  const d = q.data
  const rows = useMemo(() => (d ? d.groups.filter((g) => dept === null || g.department === dept).flatMap((g) => g.rows) : []), [d, dept])
  const flagCounts = useMemo(() => {
    const m = new Map<FlagKind, number>()
    for (const i of d?.flagged ?? []) for (const f of i.flags) m.set(f, (m.get(f) ?? 0) + 1)
    return m
  }, [d])

  if (q.isPending) return <Loading />
  if (q.isError && !d) return <ErrorBanner message={errorMessage(q.error)} />
  if (!d) return null
  const c = d.team.counts
  const scheduled = d.team.rows.length - c.off - c.onLeave
  const deptLabel = (s: string) => s || 'No department'

  return (
    <>
      <PageHeader title={`Today · ${formatDateLong(istDate())}`} />
      <GettingStarted />
      <ErrorBanner message={q.isError ? errorMessage(q.error) : null} />

      <Card className="mb-5 p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
          <h2 className="font-medium">Needs your attention</h2>
          <Link to="/tasks" className="rounded-md bg-brand px-3 py-1.5 text-sm font-semibold text-brand-on hover:opacity-90">Give a task</Link>
        </div>
        {d.attention.length === 0 ? (
          <p className="px-4 py-3 text-sm text-slate-600">All clear: nothing is waiting for you right now.</p>
        ) : (
          <ul aria-label="Needs your attention" className="divide-y divide-slate-100">
            {d.attention.map((a) => (
              <li key={a.key}>
                <Link to={a.web} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${a.tone === 'bad' ? 'bg-red-500' : 'bg-amber-500'}`} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{a.title}</span>
                    <span className="block text-xs text-slate-500">{a.detail}</span>
                  </span>
                  <span className="text-sm text-slate-500" aria-hidden>Open</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-7">
        <Tile label="Checked in" value={`${c.working + c.done} / ${scheduled}`} sub={`${c.working} at work now`} tone="green" />
        <Tile label="Late" value={c.late} sub="After their start time and the minutes allowed" tone={c.late ? 'amber' : 'slate'} />
        <Tile label="Not in yet" value={c.notIn} sub="Scheduled, no check-in" tone={c.notIn ? 'red' : 'slate'} />
        <Tile label="On leave" value={c.onLeave} sub="Approved leave" />
        <Tile label="Day off" value={c.off} sub="Weekly day off" />
        <Tile label="Flagged today" value={d.flagged.length} sub={[...flagCounts].map(([f, n]) => `${n} ${FLAG_LABEL[f].toLowerCase()}`).join(' · ') || 'Nothing flagged'} tone={d.flagged.length ? 'amber' : 'slate'} to="/attendance" />
        <Tile label="To decide" value={d.queue.total} sub="Correction requests" tone={d.queue.total ? 'red' : 'slate'} to="/attendance" />
      </div>

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Tile label="Average time worked, last 7 days" value={d.week.presentDays ? formatDuration(d.week.avgMinutesPerPresentDay) : '—'} sub="Per person, on days they were in" />
        <Tile label="On time, last 7 days" value={pct(d.week.punctualityRate)} sub={`${d.week.lateDays} late ${d.week.lateDays === 1 ? 'day' : 'days'}`} tone={d.week.lateDays ? 'amber' : 'slate'} />
        <Tile label="Attendance, last 7 days" value={pct(d.week.attendanceRate)} sub={`${d.week.absentDays} missed ${d.week.absentDays === 1 ? 'day' : 'days'}`} tone={d.week.absentDays ? 'red' : 'slate'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card className="p-0">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
              <h2 className="mr-2 text-sm font-semibold">Who is in</h2>
              <button type="button" onClick={() => setDept(null)} aria-pressed={dept === null}
                className={`rounded-full px-3 py-1 text-xs ${dept === null ? 'bg-brand text-brand-on' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>All</button>
              {d.groups.map((g) => (
                <button key={g.department} type="button" onClick={() => setDept(g.department)} aria-pressed={dept === g.department}
                  className={`rounded-full px-3 py-1 text-xs ${dept === g.department ? 'bg-brand text-brand-on' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
                  {deptLabel(g.department)} <span className="opacity-70">{g.counts.in}/{g.counts.total}</span>
                </button>
              ))}
            </div>
            {rows.length === 0 ? <div className="p-4"><Empty title="No employees yet" hint="Add people from Employees." /></div> : (
              <ul className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <li key={r.employee.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0">
                      <Link to={`/employees/${r.employee.id}/summary`} className="font-medium hover:underline">{r.employee.fullName}</Link>
                      <div className="text-xs text-slate-500">
                        {r.summary.firstIn
                          ? `In ${formatTimeIst(r.summary.firstIn)}${r.summary.lastOut && r.status === 'done' ? ` · Out ${formatTimeIst(r.summary.lastOut)}` : ''} · ${formatDuration(r.summary.workedMinutes)}`
                          : r.status === 'on_leave' ? 'On approved leave' : r.status === 'off' ? 'Not scheduled today' : 'No check-in yet'}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      {r.summary.late && <Badge tone="amber">Late</Badge>}
                      <Badge tone={STATUS_TONE[r.status]}>{STATUS_TEXT[r.status]}</Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card>
          <h2 className="mb-3 font-medium">Live activity</h2>
          {d.feed.length === 0 ? <p className="text-sm text-slate-500">No check-ins yet today. They will appear here the moment they happen.</p> : (
            <ol className="space-y-3">
              {d.feed.map(({ event, name, department }) => (
                <li key={event.id} className="flex gap-3 text-sm">
                  <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${event.eventType === 'check_in' ? 'bg-green-500' : 'bg-brand'}`} aria-hidden />
                  <div>
                    <div><b>{name}</b> {event.eventType === 'check_in' ? 'checked in' : 'checked out'}</div>
                    <div className="text-xs text-slate-500">
                      {formatTimeIst(event.occurredAt)}{department ? ` · ${department}` : ''}{event.verification !== 'verified' ? ' · flagged' : ''}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>

      <Card className="mt-4 overflow-x-auto p-0">
        <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-semibold">Last 7 days by person</h2>
        <table aria-label="Last 7 days by person" className="w-full min-w-[32rem] text-sm">
          <thead className="border-b border-slate-200 bg-surface-sunk text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2">Name</th><th className="px-4 py-2">Days in</th><th className="px-4 py-2">Late</th><th className="px-4 py-2">Missed</th><th className="px-4 py-2">Average per day</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {d.week.people.map((p) => (
              <tr key={p.employeeId}>
                <td className="px-4 py-2"><Link to={`/employees/${p.employeeId}/summary`} className="font-medium hover:underline">{p.name}</Link></td>
                <td className="px-4 py-2 tabular-nums">{p.presentDays}</td>
                <td className="px-4 py-2 tabular-nums">{p.lateDays}</td>
                <td className="px-4 py-2 tabular-nums">{p.absentDays}</td>
                <td className="px-4 py-2 tabular-nums">{p.presentDays ? formatDuration(p.avgMinutesPerPresentDay) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  )
}
