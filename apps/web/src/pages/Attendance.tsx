import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { VERIFICATION_LABEL, addDays, formatDuration, formatTimeIst, insightPresets, istDate, toCsv } from '@arna/business-logic'
import { FLAG_LABEL, loadFlagged, loadReviewQueue, loadTeamToday, type FlagKind, type TeamStatus } from '@arna/services'
import { ATTENDANCE_VERIFICATIONS, type AttendanceFilter, type AttendanceVerification } from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { downloadCsv } from '../lib/download'
import { useServices } from '../lib/services'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const LABEL = VERIFICATION_LABEL
const TONE: Record<AttendanceVerification, 'green' | 'red' | 'amber' | 'slate'> = {
  verified: 'green', outside_geofence: 'red', unverified_gps_unavailable: 'amber', permission_denied: 'amber', manual_correction: 'slate', automatic: 'amber',
}
const selectClass = 'mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm'

const STATUS_TEXT: Record<TeamStatus, string> = { working: 'At work', done: 'Left for the day', not_in: 'Not in yet', off: 'Day off', on_leave: 'On leave', flexible: 'Flexible hours' }
const STATUS_TONE: Record<TeamStatus, 'green' | 'red' | 'amber' | 'slate'> = { working: 'green', done: 'slate', not_in: 'amber', off: 'slate', on_leave: 'slate', flexible: 'slate' }

function Tile({ value, label, tone }: { value: number; label: string; tone: 'green' | 'amber' | 'red' | 'blue' | 'slate' }) {
  const cls = { green: 'bg-green-50 text-green-800', amber: 'bg-amber-50 text-amber-800', red: 'bg-red-50 text-red-800', blue: 'bg-brand-soft text-brand-ink', slate: 'bg-slate-100 text-slate-600' }[tone]
  return (
    <div className={`rounded-xl p-4 ${cls}`} role="group" aria-label={`${label}: ${value}`}>
      <div className="text-3xl font-extrabold">{value}</div>
      <div className="text-sm">{label}</div>
    </div>
  )
}

/** The first thing a Super User needs: who is in, who is not, and what needs a decision. Refreshes every minute. */
function TodayOverview({ onOpen }: { onOpen: (tab: Tab) => void }) {
  const services = useServices()
  const q = useQuery({ queryKey: ['team-today'], queryFn: () => loadTeamToday(services), refetchInterval: 60_000 })
  const queue = useQuery({ queryKey: ['review-queue'], queryFn: () => loadReviewQueue(services), refetchInterval: 60_000 })
  const today = istDate()
  const flagged = useQuery({ queryKey: ['flagged', today, today, ''], queryFn: () => loadFlagged(services, { from: today, to: today }), refetchInterval: 60_000 })
  const waiting = queue.data?.total ?? 0
  const flaggedToday = flagged.data?.length ?? 0
  const c = q.data?.counts
  const rows = q.data?.rows ?? []
  return (
    <>
      <ErrorBanner message={q.isError ? errorMessage(q.error) : null} />
      {q.isPending && <Loading />}
      {c && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Tile value={c.working} label="Working now" tone="green" />
            <Tile value={c.notIn} label="Not in yet" tone={c.notIn > 0 ? 'amber' : 'slate'} />
            <Tile value={c.late} label="Late today (after start + grace)" tone={c.late > 0 ? 'red' : 'slate'} />
            <Tile value={flaggedToday} label="Flagged today (still counted)" tone={flaggedToday > 0 ? 'amber' : 'slate'} />
            <Tile value={waiting} label="Requests to decide" tone={waiting > 0 ? 'blue' : 'slate'} />
          </div>
          {(flaggedToday > 0 || waiting > 0) && (
            <div className="mb-4 flex flex-wrap gap-2">
              {flaggedToday > 0 && <Button variant="secondary" onClick={() => onOpen('flagged')}>See flagged ({flaggedToday})</Button>}
              {waiting > 0 && <Button variant="secondary" onClick={() => onOpen('requests')}>Decide requests ({waiting})</Button>}
            </div>
          )}
          {rows.length === 0 ? <Empty title="No employees yet" hint="Add employees first." /> : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Today's attendance</caption>
                <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
                  <tr><th className="px-4 py-2">Employee</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">In</th><th className="px-4 py-2">Out</th><th className="px-4 py-2">Worked</th><th className="px-4 py-2">Flags</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.employee.id} className="border-b border-slate-100 last:border-0">
                      <td className="px-4 py-3 font-medium">{r.employee.fullName}</td>
                      <td className="px-4 py-3"><Badge tone={STATUS_TONE[r.status]}>{STATUS_TEXT[r.status]}</Badge></td>
                      <td className="px-4 py-3">{r.summary.firstIn ? formatTimeIst(r.summary.firstIn) : '—'}</td>
                      <td className="px-4 py-3">{r.summary.lastOut && r.status === 'done' ? formatTimeIst(r.summary.lastOut) : '—'}</td>
                      <td className="px-4 py-3">{r.summary.firstIn ? formatDuration(r.summary.workedMinutes) : '—'}</td>
                      <td className="px-4 py-3 space-x-1">{r.summary.late && <Badge tone="red">Late</Badge>}{r.summary.needsReview && <Badge tone="amber">Flagged</Badge>}</td>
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

function Records() {
  const { attendance, employees, workplaces } = useServices()
  const [filter, setFilter] = useState<AttendanceFilter>({ from: addDays(istDate(), -7), to: istDate() })
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const places = useQuery({ queryKey: ['workplaces'], queryFn: () => workplaces.list() })
  const rows = useQuery({ queryKey: ['attendance', filter], queryFn: () => attendance.list(filter) })
  const nameOf = (id: string) => people.data?.find((p) => p.id === id)?.fullName ?? id
  const placeOf = (id: string | null) => places.data?.find((w) => w.id === id)?.name ?? '—'
  const set = (patch: Partial<AttendanceFilter>) => setFilter((f) => ({ ...f, ...patch }))

  return (
    <>
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm font-medium text-slate-700">Employee
          <select className={selectClass} value={filter.employeeId ?? ''} onChange={(e) => set({ employeeId: e.target.value || undefined })}>
            <option value="">Everyone</option>
            {people.data?.filter((p) => p.role === 'employee').map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">Workplace
          <select className={selectClass} value={filter.workplaceId ?? ''} onChange={(e) => set({ workplaceId: e.target.value || undefined })}>
            <option value="">All</option>
            {places.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        <Field label="From" type="date" value={filter.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} />
        <Field label="To" type="date" value={filter.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
        <label className="text-sm font-medium text-slate-700">Outcome
          <select className={selectClass} value={filter.verification ?? ''} onChange={(e) => set({ verification: (e.target.value || undefined) as AttendanceVerification | undefined })}>
            <option value="">Any</option>
            {ATTENDANCE_VERIFICATIONS.map((v) => <option key={v} value={v}>{LABEL[v]}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={!!filter.lateOnly} onChange={(e) => set({ lateOnly: e.target.checked || undefined })} /> Late only</label>
        <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={!!filter.reviewOnly} onChange={(e) => set({ reviewOnly: e.target.checked || undefined })} /> Outside area / no location</label>
      </Card>
      <ErrorBanner message={rows.isError ? errorMessage(rows.error) : null} />
      {rows.isPending && <Loading />}
      {rows.isSuccess && rows.data.length === 0 && <Empty title="No attendance matches these filters" />}
      {rows.isSuccess && rows.data.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
              <tr><th className="px-4 py-2">When (IST)</th><th className="px-4 py-2">Employee</th><th className="px-4 py-2">Event</th><th className="px-4 py-2">Workplace</th><th className="px-4 py-2">Outcome</th><th className="px-4 py-2">Employee's reason</th></tr>
            </thead>
            <tbody>
              {rows.data.map((e) => (
                <tr key={e.id} className="border-b border-slate-100 align-top last:border-0">
                  <td className="whitespace-nowrap px-4 py-2 text-xs text-slate-600">{fmt.format(new Date(e.occurredAt))}</td>
                  <td className="px-4 py-2">{nameOf(e.employeeId)}</td>
                  <td className="px-4 py-2">
                    {e.eventType === 'check_in' ? 'Check-in' : 'Check-out'} {e.isLate && <Badge tone="red">Late</Badge>}
                    {e.recordedOffline && (
                      <span className="mt-1 block text-xs text-slate-500" title="Saved on the phone without signal. The time is when it was tapped, set by the server clock.">
                        <Badge tone="blue">Sent later</Badge> Arrived {fmt.format(new Date(e.receivedAt))}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2">{placeOf(e.workplaceId)}{e.distanceM !== null && <span className="block text-xs text-slate-500">{Math.round(e.distanceM)} m away</span>}</td>
                  <td className="px-4 py-2"><Badge tone={TONE[e.verification]}>{LABEL[e.verification]}</Badge></td>
                  <td className="px-4 py-2">
                    {e.reason && <span className="block">{e.reason}</span>}
                    {e.note && <span className="mt-1 block rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700"><span className="font-medium">Check-out note: </span>{e.note}</span>}
                    {e.reviewedAt && e.reviewOutcome === 'rejected' && <span className="block text-xs text-slate-500"><Badge tone="slate">Not counted</Badge> {fmt.format(new Date(e.reviewedAt))}{e.reviewNote ? `: ${e.reviewNote}` : ''}</span>}
                    {e.reviewedAt && e.reviewOutcome !== 'rejected' && <span className="block text-xs text-slate-500">Accepted {fmt.format(new Date(e.reviewedAt))}{e.reviewNote ? `: ${e.reviewNote}` : ''}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  )
}

type Tab = 'today' | 'flagged' | 'requests' | 'records'

const FLAG_TONE: Record<FlagKind, 'red' | 'amber'> = { late: 'amber', outside: 'red', no_location: 'amber', left_early: 'red', check: 'red', auto_out: 'amber' }

/**
 * "Don't count" (0045): for a record that should not count, for example a check-in from home sent with the office's
 * position. The record stays on file, but its hours, lateness and pay are left out. The note is required and the
 * employee sees it. Flags still count by default (decision 17 Dec 2026).
 */
function DontCount({ eventId, onDone }: { eventId: string; onDone: () => void }) {
  const services = useServices()
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const reject = useMutation({
    mutationFn: () => services.attendance.reviewEvent(eventId, note.trim(), false),
    onSuccess: () => { setOpen(false); setNote(''); onDone() },
  })
  if (!open) return <Button variant="secondary" onClick={() => setOpen(true)}>Don't count</Button>
  return (
    <div className="min-w-56 space-y-2">
      <Field label="Why it does not count (the employee sees this)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      {reject.isError && <p className="text-xs text-red-700" role="alert">{errorMessage(reject.error)}</p>}
      <div className="flex gap-2">
        <Button variant="danger" disabled={reject.isPending || note.trim().length < 3} onClick={() => reject.mutate()}>Don't count</Button>
        <Button variant="secondary" disabled={reject.isPending} onClick={() => { setOpen(false); setNote('') }}>Cancel</Button>
      </div>
    </div>
  )
}

/**
 * Flagged attendance (decision 17 Dec 2026): late, outside the work area, location not confirmed, or left
 * with required checklist items open. It all counts as attendance; nobody approves it. The employee's own
 * reason is shown so management and the client can see why. Downloadable for the client.
 */
function Flagged() {
  const services = useServices()
  const qc = useQueryClient()
  const refresh = () => { for (const k of ['flagged', 'attendance', 'team-today', 'dashboard']) void qc.invalidateQueries({ queryKey: [k] }) }
  const today = istDate()
  const presets = insightPresets(today)
  const [range, setRange] = useState({ from: addDays(today, -6), to: today })
  const [employeeId, setEmployeeId] = useState('')
  const people = useQuery({ queryKey: ['employees'], queryFn: () => services.employees.list() })
  const q = useQuery({
    queryKey: ['flagged', range.from, range.to, employeeId],
    queryFn: () => loadFlagged(services, { ...range, employeeId: employeeId || undefined }),
  })
  const exportCsv = () => {
    const rows = (q.data ?? []).map((i) => [
      i.event.istDate, formatTimeIst(i.event.occurredAt), i.employeeName, i.event.eventType === 'check_in' ? 'Check-in' : 'Check-out',
      i.workplaceName ?? '', i.flags.map((f) => FLAG_LABEL[f]).join('; '), i.reasons.join(' / '), i.notDone.join('; '),
      i.notCounted ? `Not counted${i.event.reviewNote ? `: ${i.event.reviewNote}` : ''}` : 'Counts',
    ])
    const csv = toCsv([['Date', 'Time (IST)', 'Employee', 'Event', 'Workplace', 'Flags', "Employee's reason", 'Checklist not done', 'Counts'], ...rows])
    downloadCsv(`arna-flagged-${range.from}-to-${range.to}.csv`, csv)
  }
  return (
    <>
      <Card className="mb-4 p-4">
        <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Date range">
          {presets.map((p) => (
            <Button key={p.id} variant={range.from === p.from && range.to === p.to ? 'primary' : 'secondary'} aria-pressed={range.from === p.from && range.to === p.to}
              onClick={() => setRange({ from: p.from, to: p.to })}>{p.label}</Button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="From" type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} />
          <Field label="To" type="date" value={range.to} min={range.from} max={today} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} />
          <label className="text-sm font-medium text-slate-700">Employee
            <select className={selectClass} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">Everyone</option>
              {people.data?.filter((p) => p.role === 'employee').map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </select>
          </label>
          <div className="flex items-end"><Button variant="secondary" onClick={exportCsv} disabled={!q.data?.length}>Download CSV</Button></div>
        </div>
      </Card>
      <p className="mb-3 text-sm text-slate-600">These still count as attendance. Nothing here needs approval. If one should not count (for example a check-in sent from somewhere else), choose Don't count: its hours and pay are left out and the employee sees your note.</p>
      <ErrorBanner message={q.isError ? errorMessage(q.error) : null} />
      {q.isPending && <Loading />}
      {q.isSuccess && q.data.length === 0 && <Empty title="Nothing flagged in this range" hint="Late, outside the work area, no location or tasks not done show up here." />}
      {q.isSuccess && q.data.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Flagged attendance</caption>
            <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
              <tr><th className="px-4 py-2">When (IST)</th><th className="px-4 py-2">Employee</th><th className="px-4 py-2">Event</th><th className="px-4 py-2">Flags</th><th className="px-4 py-2">Employee's reason</th><th className="px-4 py-2">Counts?</th></tr>
            </thead>
            <tbody>
              {q.data.map((i) => (
                <tr key={i.event.id} className="border-b border-slate-100 align-top last:border-0">
                  <td className="whitespace-nowrap px-4 py-2 text-xs text-slate-600">{fmt.format(new Date(i.event.occurredAt))}</td>
                  <td className="px-4 py-2 font-medium">{i.employeeName}</td>
                  <td className="px-4 py-2">{i.event.eventType === 'check_in' ? 'Check-in' : 'Check-out'}{i.workplaceName && <span className="block text-xs text-slate-500">{i.workplaceName}</span>}</td>
                  <td className="space-x-1 space-y-1 px-4 py-2">
                    {i.flags.map((f) => <Badge key={f} tone={FLAG_TONE[f]}>{FLAG_LABEL[f]}{f === 'outside' && i.event.distanceM !== null ? ` · ${Math.round(i.event.distanceM)} m` : ''}</Badge>)}
                  </td>
                  <td className="px-4 py-2">
                    {i.reasons.map((r, k) => <span key={k} className="block">“{r}”</span>)}
                    {i.notDone.length > 0 && <span className="block text-xs text-slate-500">Not done: {i.notDone.join(', ')}</span>}
                  </td>
                  <td className="px-4 py-2">
                    {i.notCounted
                      ? <span><Badge tone="slate">Not counted</Badge>{i.event.reviewNote && <span className="mt-1 block text-xs text-slate-500">{i.event.reviewNote}</span>}</span>
                      : <DontCount eventId={i.event.id} onDone={refresh} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  )
}

/** Correction requests: the one item that needs a decision, because approving adds a corrected time [SOW 3.4]. */
function Requests() {
  const services = useServices()
  const qc = useQueryClient()
  const [notes, setNotes] = useState<Record<string, string>>({})
  const note = (id: string) => (notes[id] ?? '').trim()
  const queue = useQuery({ queryKey: ['review-queue'], queryFn: () => loadReviewQueue(services) })
  const history = useQuery({ queryKey: ['corrections'], queryFn: () => services.attendance.listCorrections() })
  const decide = useMutation({
    mutationFn: (v: { id: string; approve: boolean }) => services.attendance.decideCorrection({ id: v.id, approve: v.approve, note: note(v.id) || null }),
    onSuccess: () => { for (const k of ['review-queue', 'corrections', 'attendance', 'team-today']) void qc.invalidateQueries({ queryKey: [k] }) },
  })
  const decided = (history.data ?? []).filter((c) => c.status !== 'pending').slice(0, 10)
  return (
    <>
      <p className="mb-3 text-sm text-slate-600">Employees who forgot to check in or out, or whose time was wrong. Approving adds the corrected time to their record. Rejecting needs a note.</p>
      <ErrorBanner message={queue.isError ? errorMessage(queue.error) : decide.isError ? errorMessage(decide.error) : null} />
      {queue.isPending && <Loading />}
      {queue.data && queue.data.total === 0 && <Empty title="No requests waiting" />}
      <div className="mb-6 space-y-3">
        {queue.data?.corrections.map((c) => (
          <Card key={c.id} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-medium">{c.employeeName ?? 'Employee'}</span>{' '}
                <span className="text-sm text-slate-600">asks for a {c.requestedEventType === 'check_in' ? 'check-in' : 'check-out'} at {fmt.format(new Date(c.requestedTime))}</span>
              </div>
              <Badge tone="amber">{c.attendanceEventId ? 'Wrong time' : 'Missed punch'}</Badge>
            </div>
            <p className="mt-1 text-sm text-slate-700">“{c.reason}”</p>
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <div className="min-w-56 flex-1">
                <Field label="Note (needed to reject)" value={notes[c.id] ?? ''} maxLength={500} placeholder="The employee sees this note" onChange={(e) => setNotes((n) => ({ ...n, [c.id]: e.target.value }))} />
              </div>
              <Button disabled={decide.isPending} onClick={() => decide.mutate({ id: c.id, approve: true })}>Approve</Button>
              <Button variant="danger" disabled={decide.isPending || !note(c.id)} onClick={() => decide.mutate({ id: c.id, approve: false })}>Reject</Button>
            </div>
          </Card>
        ))}
      </div>
      {decided.length > 0 && (
        <section aria-labelledby="decided-h">
          <h2 id="decided-h" className="mb-2 text-base font-semibold">Recently decided</h2>
          <Card className="divide-y divide-slate-100 p-0">
            {decided.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                <span>{c.employeeName ?? 'Employee'} · {c.requestedEventType === 'check_in' ? 'check-in' : 'check-out'} {fmt.format(new Date(c.requestedTime))}{c.decisionNote ? ` · “${c.decisionNote}”` : ''}</span>
                <Badge tone={c.status === 'approved' ? 'green' : 'red'}>{c.status === 'approved' ? 'Approved' : 'Rejected'}</Badge>
              </div>
            ))}
          </Card>
        </section>
      )}
    </>
  )
}

const TABS: { id: Tab; label: string }[] = [{ id: 'today', label: 'Today' }, { id: 'flagged', label: 'Flagged' }, { id: 'requests', label: 'Requests' }, { id: 'records', label: 'Records' }]

export default function Attendance() {
  const services = useServices()
  const [params, setParams] = useSearchParams()
  const tab: Tab = TABS.some((t) => t.id === params.get('tab')) ? (params.get('tab') as Tab) : 'today'
  const setTab = (t: Tab) => setParams((p) => { const n = new URLSearchParams(p); n.set('tab', t); return n }, { replace: true })
  const queue = useQuery({ queryKey: ['review-queue'], queryFn: () => loadReviewQueue(services) })
  const count = queue.data?.total ?? 0
  return (
    <>
      <PageHeader title="Attendance" />
      <div role="tablist" aria-label="Attendance sections" className="mb-4 flex gap-2">
        {TABS.map((t) => (
          <Button key={t.id} role="tab" aria-selected={tab === t.id} variant={tab === t.id ? 'primary' : 'secondary'} onClick={() => setTab(t.id)}>
            {t.label}{t.id === 'requests' && count > 0 ? ` (${count})` : ''}
          </Button>
        ))}
      </div>
      {tab === 'today' ? <TodayOverview onOpen={setTab} /> : tab === 'flagged' ? <Flagged /> : tab === 'requests' ? <Requests /> : <Records />}
    </>
  )
}
