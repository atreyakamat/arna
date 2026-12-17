import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { addDays, formatDuration, formatPercent, istDate, toCsv, type EmployeeStats, type Insights as InsightsData } from '@arna/business-logic'
import { loadInsights } from '@arna/services'
import { Badge, Button, Card, Empty, ErrorBanner, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

type SortKey = 'name' | 'attendance' | 'punctuality' | 'absent' | 'late' | 'avg' | 'hours' | 'exceptions'

const selectClass = 'mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm'

function presets(today: string) {
  return [
    { id: 'today', label: 'Today', from: today, to: today },
    { id: '7', label: 'Last 7 days', from: addDays(today, -6), to: today },
    { id: '30', label: 'Last 30 days', from: addDays(today, -29), to: today },
    { id: 'month', label: 'This month', from: `${today.slice(0, 7)}-01`, to: today },
  ]
}

function Tile({ label, value, sub, tone = 'slate' }: { label: string; value: string; sub?: string; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' }) {
  const cls = { slate: 'bg-white', green: 'bg-green-50 text-green-900', red: 'bg-red-50 text-red-900', amber: 'bg-amber-50 text-amber-900', blue: 'bg-sky-50 text-sky-900' }[tone]
  return (
    <div role="group" aria-label={`${label}: ${value}`} className={`rounded-xl border border-slate-200 p-4 ${cls}`}>
      <div className="text-xs font-medium uppercase tracking-wide opacity-70">{label}</div>
      <div className="mt-1 text-3xl font-extrabold">{value}</div>
      {sub && <div className="mt-1 text-xs opacity-70">{sub}</div>}
    </div>
  )
}

function RateBar({ rate }: { rate: number | null }) {
  const pct = rate === null ? 0 : Math.round(rate * 100)
  const color = rate === null ? 'bg-slate-300' : pct >= 90 ? 'bg-green-500' : pct >= 75 ? 'bg-amber-500' : 'bg-red-500'
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-16 rounded bg-slate-200" aria-hidden><div className={`h-2 rounded ${color}`} style={{ width: `${pct}%` }} /></div>
      <span className="w-10 tabular-nums">{formatPercent(rate)}</span>
    </div>
  )
}

/** Stacked bars: on time, late, absent per day. Every bar has a text equivalent in its title and the summary label. */
function TrendChart({ data }: { data: InsightsData }) {
  const pts = data.series
  const max = Math.max(1, ...pts.map((p) => p.scheduled))
  const W = 720, H = 180, pad = 24
  const bw = pts.length === 0 ? 0 : Math.min(28, (W - pad * 2) / pts.length - 4)
  const step = pts.length === 0 ? 0 : (W - pad * 2) / pts.length
  return (
    <svg viewBox={`0 0 ${W} ${H + 24}`} role="img" className="w-full"
      aria-label={`Daily attendance from ${data.from} to ${data.to}. ${data.totals.presentDays} present, ${data.totals.absentDays} absent, ${data.totals.lateDays} late.`}>
      {pts.map((p, i) => {
        const x = pad + i * step + (step - bw) / 2
        const h = (n: number) => (n / max) * H
        const onTime = Math.max(0, p.present - p.late)
        return (
          <g key={p.date}>
            <title>{`${p.date}: ${p.present} present (${p.late} late), ${p.absent} absent, ${p.scheduled} scheduled`}</title>
            <rect x={x} y={H - h(onTime)} width={bw} height={h(onTime)} className="fill-green-500" />
            <rect x={x} y={H - h(onTime) - h(Math.min(p.late, p.present))} width={bw} height={h(Math.min(p.late, p.present))} className="fill-amber-400" />
            <rect x={x} y={H - h(p.present) - h(p.absent)} width={bw} height={h(p.absent)} className="fill-red-400" />
            {(pts.length <= 14 || i % Math.ceil(pts.length / 10) === 0) && (
              <text x={x + bw / 2} y={H + 16} textAnchor="middle" className="fill-slate-500 text-[10px]">{p.date.slice(8)}</text>
            )}
          </g>
        )
      })}
      <line x1={pad} x2={W - pad} y1={H} y2={H} className="stroke-slate-300" />
    </svg>
  )
}

function attentionLines(rows: EmployeeStats[]): { id: string; text: string }[] {
  return rows
    .filter((r) => r.absentDays > 0 || r.lateDays >= 2 || r.exceptionDays > 0)
    .sort((a, b) => b.absentDays * 3 + b.lateDays + b.exceptionDays - (a.absentDays * 3 + a.lateDays + a.exceptionDays))
    .slice(0, 5)
    .map((r) => ({
      id: r.employeeId,
      text: [
        `${r.name}:`,
        r.absentDays > 0 ? `${r.absentDays} absent` : '',
        r.lateDays > 0 ? `${r.lateDays} late` : '',
        r.exceptionDays > 0 ? `${r.exceptionDays} to review` : '',
      ].filter(Boolean).join(' ').replace(':', ':'),
    }))
}

export default function InsightsPage() {
  const services = useServices()
  const [params, setParams] = useSearchParams()
  const today = istDate()
  const from = params.get('from') ?? addDays(today, -6)
  const to = params.get('to') ?? today
  const employeeId = params.get('employee') ?? ''
  const workplaceId = params.get('workplace') ?? ''
  const problemsOnly = params.get('problems') === '1'
  const sort = (params.get('sort') as SortKey | null) ?? 'attendance'
  const dir = params.get('dir') === 'desc' ? 'desc' : 'asc'
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k))
    setParams(next, { replace: true })
  }

  const people = useQuery({ queryKey: ['employees'], queryFn: () => services.employees.list() })
  const wps = useQuery({ queryKey: ['workplaces'], queryFn: () => services.workplaces.list() })
  const q = useQuery({
    queryKey: ['insights', from, to, employeeId, workplaceId],
    queryFn: () => loadInsights(services, { from, to, employeeId: employeeId || undefined, workplaceId: workplaceId || undefined }),
  })

  const rows = useMemo(() => {
    const all = q.data?.perEmployee ?? []
    const shown = problemsOnly ? all.filter((r) => r.absentDays > 0 || r.lateDays > 0 || r.exceptionDays > 0) : all
    const val = (r: EmployeeStats): number | string => ({
      name: r.name.toLowerCase(), attendance: r.attendanceRate ?? 2, punctuality: r.punctualityRate ?? 2,
      absent: r.absentDays, late: r.lateDays, avg: r.avgMinutesPerPresentDay, hours: r.workedMinutes, exceptions: r.exceptionDays,
    })[sort]
    return [...shown].sort((a, b) => {
      const x = val(a), y = val(b)
      const c = typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number)
      return dir === 'asc' ? c : -c
    })
  }, [q.data, problemsOnly, sort, dir])

  const head = (key: SortKey, label: string) => (
    <th scope="col" aria-sort={sort === key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'} className="px-4 py-2">
      <button className="font-semibold uppercase" onClick={() => set({ sort: key, dir: sort === key && dir === 'asc' ? 'desc' : 'asc' })}>
        {label}{sort === key ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}
      </button>
    </th>
  )

  function exportCsv() {
    const header = ['Employee', 'Scheduled days', 'Present', 'Absent', 'Late', 'Extra days', 'Attendance %', 'On-time %', 'Hours worked', 'Exceptions to review']
    const body = rows.map((r) => [r.name, r.scheduledDays, r.presentDays, r.absentDays, r.lateDays, r.extraDays,
      r.attendanceRate === null ? null : Math.round(r.attendanceRate * 100), r.punctualityRate === null ? null : Math.round(r.punctualityRate * 100),
      Math.round((r.workedMinutes / 60) * 10) / 10, r.exceptionDays])
    const url = URL.createObjectURL(new Blob([toCsv([header, ...body])], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `attendance-${from}-to-${to}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const t = q.data?.totals
  const attention = attentionLines(q.data?.perEmployee ?? [])
  const activePreset = presets(today).find((p) => p.from === from && p.to === to)?.id
  const staff = people.data?.filter((p) => p.role === 'employee') ?? []

  return (
    <>
      <PageHeader title="Dashboard" actions={<Button variant="secondary" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>} />
      <Card className="mb-4 p-4">
        <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Date range">
          {presets(today).map((p) => (
            <Button key={p.id} variant={activePreset === p.id ? 'primary' : 'secondary'} aria-pressed={activePreset === p.id}
              onClick={() => set({ from: p.from, to: p.to })}>{p.label}</Button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm font-medium text-slate-700">From
            <input type="date" className={selectClass} value={from} max={to} onChange={(e) => e.target.value && set({ from: e.target.value })} />
          </label>
          <label className="text-sm font-medium text-slate-700">To
            <input type="date" className={selectClass} value={to} min={from} max={today} onChange={(e) => e.target.value && set({ to: e.target.value })} />
          </label>
          <label className="text-sm font-medium text-slate-700">Employee
            <select className={selectClass} value={employeeId} onChange={(e) => set({ employee: e.target.value || null })}>
              <option value="">Everyone</option>
              {staff.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">Workplace
            <select className={selectClass} value={workplaceId} onChange={(e) => set({ workplace: e.target.value || null })}>
              <option value="">All workplaces</option>
              {wps.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={problemsOnly} onChange={(e) => set({ problems: e.target.checked ? '1' : null })} />
          Only people with absences, late arrivals or exceptions
        </label>
      </Card>

      <ErrorBanner message={q.isError ? errorMessage(q.error) : null} />
      {q.isPending && <Loading />}
      {t && q.data && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-6">
            <Tile label="Attendance" value={formatPercent(t.attendanceRate)} sub={`${t.presentDays} of ${t.scheduledDays} scheduled days`} tone={t.attendanceRate !== null && t.attendanceRate < 0.75 ? 'red' : 'green'} />
            <Tile label="On time" value={formatPercent(t.punctualityRate)} sub="of days present" tone={t.punctualityRate !== null && t.punctualityRate < 0.8 ? 'amber' : 'green'} />
            <Tile label="Absences" value={String(t.absentDays)} tone={t.absentDays > 0 ? 'red' : 'slate'} />
            <Tile label="Late arrivals" value={String(t.lateDays)} tone={t.lateDays > 0 ? 'amber' : 'slate'} />
            <Tile label="Hours worked" value={formatDuration(t.workedMinutes).replace(' min', 'm').replace(' h', 'h')} />
            <Tile label="To review" value={String(t.exceptionDays)} tone={t.exceptionDays > 0 ? 'blue' : 'slate'} sub="exception days" />
          </div>

          <div className="mb-4 grid gap-4 lg:grid-cols-3">
            <Card className="p-4 lg:col-span-2">
              <h2 className="mb-2 text-sm font-semibold">Day by day</h2>
              {q.data.series.length === 0 ? <Empty title="No days in this range yet" hint="Pick dates up to today." /> : <TrendChart data={q.data} />}
              <p className="mt-1 flex gap-4 text-xs text-slate-600">
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-green-500" />On time</span>
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-amber-400" />Late</span>
                <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-red-400" />Absent</span>
              </p>
            </Card>
            <Card className="p-4">
              <h2 className="mb-2 text-sm font-semibold">Needs attention</h2>
              {attention.length === 0 ? <p className="text-sm text-slate-600">Nobody. Everyone scheduled has been on time.</p> : (
                <ul className="space-y-2 text-sm">
                  {attention.map((a) => (
                    <li key={a.id}><Link className="underline" to={`/employees/${a.id}`}>{a.text}</Link></li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {rows.length === 0 ? <Empty title="No one matches these filters" hint="Widen the dates or clear a filter." /> : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Attendance by employee</caption>
                <thead className="border-b border-slate-200 text-xs text-slate-500">
                  <tr>{head('name', 'Employee')}{head('attendance', 'Attendance')}{head('punctuality', 'On time')}{head('absent', 'Absent')}{head('late', 'Late')}{head('avg', 'Avg day')}{head('hours', 'Total')}{head('exceptions', 'Review')}</tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.employeeId} className="border-b border-slate-100 last:border-0">
                      <td className="px-4 py-3 font-medium"><Link className="underline-offset-2 hover:underline" to={`/employees/${r.employeeId}`}>{r.name}</Link></td>
                      <td className="px-4 py-3"><RateBar rate={r.attendanceRate} /></td>
                      <td className="px-4 py-3"><RateBar rate={r.punctualityRate} /></td>
                      <td className="px-4 py-3">{r.absentDays > 0 ? <Badge tone="red">{r.absentDays}</Badge> : '0'}</td>
                      <td className="px-4 py-3">{r.lateDays > 0 ? <Badge tone="amber">{r.lateDays}</Badge> : '0'}</td>
                      <td className="px-4 py-3">{r.presentDays + r.extraDays > 0 ? formatDuration(r.avgMinutesPerPresentDay) : '–'}</td>
                      <td className="px-4 py-3">{formatDuration(r.workedMinutes)}</td>
                      <td className="px-4 py-3">{r.exceptionDays > 0 ? <Badge tone="amber">{r.exceptionDays}</Badge> : '0'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </>
      )}
    </>
  )
}
