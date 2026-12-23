import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { addDays, istDate } from '@arna/business-logic'
import {
  describeRecurrence, reportFilesDeletionDay, WORK_DAY_STATUS_LABEL, ASSIGNED_ITEM_STATUS_LABEL,
  type DailyReportRow, type MonthlyReportRow, type ChecklistBreakdownRow, type MonthlyTaskRow, type WorkDayStatus,
} from '@arna/validation'
import { loadFlagReport, type FlagPeriod } from '@arna/services'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const time = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })
const longDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const longMonth = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const at = (iso: string | null) => (iso ? time.format(new Date(iso)) : '–')
const dayTitle = (d: string) => longDay.format(new Date(`${d}T00:00:00Z`))
const monthTitle = (m: string) => longMonth.format(new Date(`${m}-01T00:00:00Z`))
const pct = (n: number, d: number) => (d === 0 ? '–' : `${Math.round((n / d) * 100)}%`)

const TONE: Record<WorkDayStatus, 'green' | 'amber' | 'red' | 'slate' | 'blue'> = {
  complete: 'green', partial: 'amber', not_done: 'red', absent: 'red', not_in_yet: 'amber', no_duties: 'slate', off: 'slate', leave: 'blue', holiday: 'blue',
}

export default function Reports() {
  const [view, setView] = useState<'daily' | 'flags' | 'monthly' | 'written'>('daily')
  return (
    <>
      <PageHeader title="Work reports" actions={
        <Button variant="secondary" className="print:hidden" onClick={() => window.print()}>Save as PDF</Button>
      } />
      <div role="tablist" aria-label="Report" className="mb-4 flex gap-1 print:hidden">
        {(['daily', 'flags', 'monthly', 'written'] as const).map((v) => (
          <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}
            className={`rounded-md px-3 py-1.5 text-sm ${view === v ? 'bg-brand-soft font-semibold text-brand-ink' : 'text-slate-600 hover:bg-slate-100'}`}>
            {v === 'daily' ? 'Daily' : v === 'flags' ? 'Flags' : v === 'monthly' ? 'Monthly' : 'Written reports'}
          </button>
        ))}
      </div>
      {view === 'daily' ? <Daily /> : view === 'flags' ? <Flags /> : view === 'monthly' ? <Monthly /> : <Written />}
    </>
  )
}

// ---------------- Written reports from employees (SOW 6.1) ----------------
function Written() {
  const { employeeReports } = useServices()
  const today = istDate()
  const [date, setDate] = useState(today)
  const [error, setError] = useState<string | null>(null)
  const q = useQuery({ queryKey: ['written-reports', date], queryFn: () => employeeReports.listForDate(date) })
  async function open(path: string) {
    setError(null)
    try { window.open(await employeeReports.fileUrl(path), '_blank', 'noopener') } catch (e) { setError(errorMessage(e)) }
  }
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-2 print:hidden">
        <Button variant="secondary" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}>‹</Button>
        <div className="w-44"><Field label="Report day" type="date" max={today} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>
        <Button variant="secondary" aria-label="Next day" disabled={date >= today} onClick={() => setDate(addDays(date, 1))}>›</Button>
      </div>
      <ErrorBanner message={error ?? (q.error ? errorMessage(q.error) : null)} />
      {q.isLoading ? <Loading /> : (q.data ?? []).length === 0 ? (
        <Empty title="No written reports for this day" hint="Employees write their report from the phone app." />
      ) : (
        <ul className="space-y-3">
          {(q.data ?? []).map((r) => (
            <li key={r.id}>
              <Card>
                <h3 className="font-semibold">{r.employeeName ?? 'Employee'}</h3>
                <p className="mt-2 text-xs font-semibold text-slate-500">Work done</p>
                <p className="whitespace-pre-wrap text-sm">{r.workDone}</p>
                {r.issues && (<><p className="mt-2 text-xs font-semibold text-slate-500">Issues</p><p className="whitespace-pre-wrap text-sm">{r.issues}</p></>)}
                {r.remarks && (<><p className="mt-2 text-xs font-semibold text-slate-500">Remarks</p><p className="whitespace-pre-wrap text-sm">{r.remarks}</p></>)}
                {r.attachments.length > 0 && (
                  <ul className="mt-3 flex flex-wrap gap-2">
                    {r.attachments.map((f) => (
                      <li key={f.id}><Button variant="secondary" onClick={() => open(f.path)}>{f.name}</Button></li>
                    ))}
                  </ul>
                )}
                {r.attachments.length > 0 && (
                  <p className="mt-2 text-xs text-slate-500">Pictures are deleted on {reportFilesDeletionDay(r.attachments)}. Open and save the ones you need to keep.</p>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

// ---------------- Flags: inside, outside, no location; a day, a week or a month ----------------
const shortDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' })
const days = (list: string[]) => list.map((d) => shortDay.format(new Date(`${d}T00:00:00Z`))).join(', ')

function Flags() {
  const services = useServices()
  const today = istDate()
  const [period, setPeriod] = useState<FlagPeriod>('day')
  const [date, setDate] = useState(today)
  const q = useQuery({ queryKey: ['report-flags', period, date], queryFn: () => loadFlagReport(services, period, date) })
  const rows = q.data?.rows ?? []
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-2 print:hidden">
        {(['day', 'week', 'month'] as const).map((p) => (
          <Button key={p} variant={period === p ? 'primary' : 'secondary'} aria-pressed={period === p} onClick={() => setPeriod(p)}>
            {p === 'day' ? 'Day' : p === 'week' ? 'Week' : 'Month'}
          </Button>
        ))}
        <div className="w-44"><Field label="Date" type="date" max={today} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>
      </div>
      {q.data && <h2 className="mb-3 text-lg font-semibold text-slate-900">{q.data.from === q.data.to ? dayTitle(q.data.from) : `${days([q.data.from])} to ${days([q.data.to])}`}</h2>}
      {q.isPending && <Loading />}
      {q.isError && <ErrorBanner message={errorMessage(q.error)} />}
      {q.isSuccess && rows.length === 0 && <Empty title="Nobody checked in" />}
      {rows.length > 0 && (
        <Card className="overflow-x-auto p-0 print:border-0 print:shadow-none">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
              <tr>{['Person', 'Days in', 'Inside', 'Outside', 'No location', 'Late', 'No check-out', 'Tasks not done'].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.employeeId} className="break-inside-avoid border-b border-slate-100 align-top last:border-0">
                  <td className="px-3 py-2 font-medium text-slate-900">{r.name}</td>
                  <td className="px-3 py-2">{r.daysIn}</td>
                  <td className="px-3 py-2">{r.inside}</td>
                  <td className="px-3 py-2">{r.outside > 0 ? <><Badge tone="red">{r.outside}</Badge><div className="text-xs text-slate-500">{days(r.outsideDates)}</div></> : '0'}</td>
                  <td className="px-3 py-2">{r.noLocation > 0 ? <><Badge tone="amber">{r.noLocation}</Badge><div className="text-xs text-slate-500">{days(r.noLocationDates)}</div></> : '0'}</td>
                  <td className="px-3 py-2">{r.late}</td>
                  <td className="px-3 py-2">{r.autoOut}</td>
                  <td className="px-3 py-2 text-xs">{r.tasksNotDone.length === 0 ? '0' : r.tasksNotDone.map((t) => <div key={t.date}>{days([t.date])}: {t.titles.join(', ')}</div>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  )
}

// ---------------- Daily ----------------
function Daily() {
  const { reports } = useServices()
  const today = istDate()
  const [date, setDate] = useState(today)
  const q = useQuery({ queryKey: ['report-daily', date], queryFn: () => reports.daily(date) })
  const counts = useMemo(() => {
    const c = new Map<WorkDayStatus, number>()
    for (const r of q.data ?? []) c.set(r.status, (c.get(r.status) ?? 0) + 1)
    return c
  }, [q.data])
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-2 print:hidden">
        <Button variant="secondary" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}>‹</Button>
        <div className="w-44"><Field label="Day" type="date" max={today} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>
        <Button variant="secondary" aria-label="Next day" disabled={date >= today} onClick={() => setDate(addDays(date, 1))}>›</Button>
        {date !== today && <Button variant="secondary" onClick={() => setDate(today)}>Today</Button>}
      </div>
      <h2 className="mb-1 text-lg font-semibold text-slate-900">Daily work report: {dayTitle(date)}</h2>
      <p className="mb-3 text-sm text-slate-500">
        {date === today ? 'Today so far. ' : ''}Each person's check-in, their duty list and the tasks due that day. Times are Asia/Kolkata.
      </p>
      {q.isPending && <Loading />}
      {q.isError && <ErrorBanner message={errorMessage(q.error)} />}
      {q.isSuccess && q.data.length === 0 && <Empty title="No employees yet" />}
      {q.isSuccess && q.data.length > 0 && (
        <>
          <div className="mb-3 flex flex-wrap gap-2" aria-label="Summary">
            {[...counts.entries()].map(([s, n]) => <Badge key={s} tone={TONE[s]}>{WORK_DAY_STATUS_LABEL[s]}: {n}</Badge>)}
          </div>
          <Card className="overflow-x-auto p-0 print:border-0 print:shadow-none">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-3 py-2">Person</th><th className="px-3 py-2">Shift</th><th className="px-3 py-2">In / out</th>
                  <th className="px-3 py-2">Duties</th><th className="px-3 py-2">Tasks</th><th className="px-3 py-2">Not done</th>
                  <th className="px-3 py-2">Result</th>
                </tr>
              </thead>
              <tbody>{q.data.map((r) => <DailyRow key={r.employeeId} r={r} />)}</tbody>
            </table>
          </Card>
        </>
      )}
    </>
  )
}

function DailyRow({ r }: Readonly<{ r: DailyReportRow }>) {
  return (
    <tr className="break-inside-avoid border-b border-slate-100 align-top last:border-0">
      <td className="px-3 py-2">
        <div className="font-medium text-slate-900">{r.fullName}</div>
        <div className="text-xs text-slate-500">{[r.employeeCode, r.department].filter(Boolean).join(' · ')}</div>
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-600">{r.shiftName ? `${r.shiftName} ${r.shiftStart}–${r.shiftEnd}` : '–'}</td>
      <td className="whitespace-nowrap px-3 py-2 text-xs">
        {at(r.firstIn)} / {at(r.lastOut)} {r.isLate && <Badge tone="amber">Late</Badge>}
        {r.sentLater && (
          <span className="ml-1" title="Saved on the phone without signal and sent when it was back online. The time is when it was tapped.">
            <Badge tone="blue">Sent later</Badge>
          </span>
        )}
      </td>
      <td className="whitespace-nowrap px-3 py-2">
        {r.checklistDue === 0 ? '–' : `${r.checklistDone} of ${r.checklistDue}`}
        {r.checklistDoneLate > 0 && <div className="text-xs text-amber-700">{r.checklistDoneLate} ticked later</div>}
      </td>
      <td className="whitespace-nowrap px-3 py-2">{r.tasksDue === 0 ? '–' : `${r.tasksDone} of ${r.tasksDue}`}</td>
      <td className="px-3 py-2 text-xs text-slate-700">
        {r.missed.length === 0 ? '–' : r.missed.join(', ')}
        {r.checkoutNote && <div className="mt-1 italic text-slate-500">“{r.checkoutNote}”</div>}
      </td>
      <td className="px-3 py-2"><Badge tone={TONE[r.status]}>{WORK_DAY_STATUS_LABEL[r.status]}</Badge></td>
    </tr>
  )
}

// ---------------- Monthly ----------------
function Monthly() {
  const { reports } = useServices()
  const thisMonth = istDate().slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const summary = useQuery({ queryKey: ['report-monthly', month], queryFn: () => reports.monthly(month) })
  const duties = useQuery({ queryKey: ['report-duties', month], queryFn: () => reports.checklistBreakdown(month) })
  const tasks = useQuery({ queryKey: ['report-tasks', month], queryFn: () => reports.tasks(month) })
  const error = summary.error ?? duties.error ?? tasks.error
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-2 print:hidden">
        <div className="w-44"><Field label="Month" type="month" max={thisMonth} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
        {month !== thisMonth && <Button variant="secondary" onClick={() => setMonth(thisMonth)}>This month</Button>}
      </div>
      <h2 className="mb-1 text-lg font-semibold text-slate-900">Monthly work report: {monthTitle(month)}</h2>
      <p className="mb-4 text-sm text-slate-500">{month === thisMonth ? 'This month up to today. ' : ''}Duties are the daily checklist (recurring); tasks and follow-ups are one-time.</p>
      {error && <ErrorBanner message={errorMessage(error)} />}
      {(summary.isPending || duties.isPending || tasks.isPending) && !error && <Loading />}
      {summary.isSuccess && duties.isSuccess && tasks.isSuccess && (
        <>
          <Totals rows={summary.data} tasks={tasks.data} />
          <PeopleTable rows={summary.data} />
          <ShortFall duties={duties.data} tasks={tasks.data} />
        </>
      )}
    </>
  )
}

function Totals({ rows, tasks }: Readonly<{ rows: MonthlyReportRow[]; tasks: MonthlyTaskRow[] }>) {
  const sum = (k: keyof MonthlyReportRow) => rows.reduce((n, r) => n + (r[k] as number), 0)
  const due = sum('checklistDue')
  const tiles = [
    { label: 'Duties done on the day', value: pct(sum('checklistDone'), due), note: `${sum('checklistDone')} of ${due}` },
    { label: 'Duties missed', value: String(sum('checklistMissed')), note: `${sum('checklistDoneLate')} more ticked late` },
    { label: 'One-time tasks', value: String(sum('tasksGiven')), note: `${sum('followUpsGiven')} follow-ups` },
    { label: 'Tasks done', value: String(tasks.filter((t) => t.status === 'done').length), note: `${sum('doneLate')} late, ${sum('stillOpen')} still open` },
  ]
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
      {tiles.map((t) => (
        <Card key={t.label} className="p-4 print:shadow-none">
          <div className="text-xs font-medium text-slate-500">{t.label}</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900">{t.value}</div>
          <div className="text-xs text-slate-500">{t.note}</div>
        </Card>
      ))}
    </div>
  )
}

function PeopleTable({ rows }: Readonly<{ rows: MonthlyReportRow[] }>) {
  if (rows.length === 0) return <Empty title="No employees in this month" />
  return (
    <Card className="mb-6 overflow-x-auto p-0 print:border-0 print:shadow-none">
      <table className="w-full text-left text-sm">
        <caption className="px-3 pt-3 text-left font-semibold text-slate-900">Per person</caption>
        <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
          <tr>
            <th className="px-3 py-2">Person</th><th className="px-3 py-2">Present</th><th className="px-3 py-2">Late</th>
            <th className="px-3 py-2">Days all done</th><th className="px-3 py-2">Duties done</th><th className="px-3 py-2">Missed</th>
            <th className="px-3 py-2">Tasks / follow-ups</th><th className="px-3 py-2">Done on time</th><th className="px-3 py-2">Open</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.employeeId} className="break-inside-avoid border-b border-slate-100 last:border-0">
              <td className="px-3 py-2"><div className="font-medium">{r.fullName}</div><div className="text-xs text-slate-500">{[r.employeeCode, r.department].filter(Boolean).join(' · ')}</div></td>
              <td className="px-3 py-2">{r.presentDays} of {r.workingDays}</td>
              <td className="px-3 py-2">{r.lateDays}</td>
              <td className="px-3 py-2">{r.completeDays}{r.partialDays + r.notDoneDays > 0 && <span className="text-xs text-slate-500"> ({r.partialDays} partly)</span>}</td>
              <td className="px-3 py-2">{pct(r.checklistDone, r.checklistDue)} <span className="text-xs text-slate-500">({r.checklistDone}/{r.checklistDue})</span></td>
              <td className="px-3 py-2">{r.checklistMissed > 0 ? <Badge tone="red">{r.checklistMissed}</Badge> : '0'}</td>
              <td className="px-3 py-2">{r.tasksGiven} / {r.followUpsGiven}</td>
              <td className="px-3 py-2">{r.doneOnTime}{r.doneLate > 0 && <span className="text-xs text-amber-700"> (+{r.doneLate} late)</span>}</td>
              <td className="px-3 py-2">{r.stillOpen}{r.awaitingApproval > 0 && <span className="text-xs text-brand-ink"> ({r.awaitingApproval} to approve)</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

/** Who fell short on which duty and which task. */
function ShortFall({ duties, tasks }: Readonly<{ duties: ChecklistBreakdownRow[]; tasks: MonthlyTaskRow[] }>) {
  const shortDuties = duties.filter((d) => d.missed > 0 || d.doneLate > 0)
  const shortTasks = tasks.filter((t) => t.onTime === false || (t.status !== 'done' && t.status !== 'cancelled' && t.dueDate !== null && t.dueDate < istDate()))
  const people = [...new Set([...shortDuties.map((d) => d.fullName), ...shortTasks.map((t) => t.fullName)])].sort((a, b) => a.localeCompare(b))
  return (
    <section aria-label="Who fell short" className="break-before-page">
      <h3 className="mb-2 text-base font-semibold text-slate-900">Who fell short</h3>
      {people.length === 0 && <Empty title="Nobody fell short this month" hint="Every duty and task was done on time." />}
      <div className="grid gap-3 md:grid-cols-2">
        {people.map((name) => (
          <Card key={name} className="break-inside-avoid p-4 print:shadow-none">
            <div className="mb-2 font-medium text-slate-900">{name}</div>
            <ul className="space-y-1 text-sm">
              {shortDuties.filter((d) => d.fullName === name).map((d) => (
                <li key={d.itemId} className="flex justify-between gap-2">
                  <span>{d.title} <span className="text-xs text-slate-500">({describeRecurrence(d.recurrence)}{d.isRequired ? ', required' : ''})</span></span>
                  <span className="whitespace-nowrap text-xs text-red-700">missed {d.missed} of {d.due}{d.doneLate > 0 ? `, ${d.doneLate} late` : ''}</span>
                </li>
              ))}
              {shortTasks.filter((t) => t.fullName === name).map((t) => (
                <li key={t.id} className="flex justify-between gap-2">
                  <span>{t.title} <span className="text-xs text-slate-500">({t.kind === 'follow_up' ? 'follow-up' : 'one-time'}, due {t.dueDate})</span></span>
                  <span className="whitespace-nowrap text-xs text-red-700">{t.onTime === false ? 'done late' : ASSIGNED_ITEM_STATUS_LABEL[t.status]}</span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </section>
  )
}
