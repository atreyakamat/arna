import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { VERIFICATION_LABEL, addDays, formatDuration, formatTimeIst, istDate } from '@arna/business-logic'
import { loadReviewQueue, loadTeamToday, type TeamStatus } from '@arna/services'
import { ATTENDANCE_VERIFICATIONS, type AttendanceEvent, type AttendanceFilter, type AttendanceVerification } from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const LABEL = VERIFICATION_LABEL
const TONE: Record<AttendanceVerification, 'green' | 'red' | 'amber' | 'slate'> = {
  verified: 'green', outside_geofence: 'red', unverified_gps_unavailable: 'amber', permission_denied: 'amber', manual_correction: 'slate',
}
const selectClass = 'mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm'

const STATUS_TEXT: Record<TeamStatus, string> = { working: 'At work', done: 'Left for the day', not_in: 'Not in yet', off: 'Day off' }
const STATUS_TONE: Record<TeamStatus, 'green' | 'red' | 'amber' | 'slate'> = { working: 'green', done: 'slate', not_in: 'amber', off: 'slate' }

function Tile({ value, label, tone }: { value: number; label: string; tone: 'green' | 'amber' | 'red' | 'blue' | 'slate' }) {
  const cls = { green: 'bg-green-50 text-green-800', amber: 'bg-amber-50 text-amber-800', red: 'bg-red-50 text-red-800', blue: 'bg-sky-50 text-sky-800', slate: 'bg-slate-100 text-slate-600' }[tone]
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
  const waiting = queue.data?.total ?? 0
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
            <Tile value={c.off} label="Day off" tone="slate" />
            <Tile value={waiting} label="Waiting for your decision" tone={waiting > 0 ? 'blue' : 'slate'} />
          </div>
          {waiting > 0 && (
            <div className="mb-4"><Button variant="secondary" onClick={() => onOpen('approvals')}>Open approvals ({waiting})</Button></div>
          )}
          {rows.length === 0 ? <Empty title="No employees yet" hint="Add employees first." /> : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Today's attendance</caption>
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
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
                      <td className="px-4 py-3 space-x-1">{r.summary.late && <Badge tone="red">Late</Badge>}{r.summary.needsReview && <Badge tone="amber">Location not confirmed</Badge>}</td>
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
  const qc = useQueryClient()
  const [filter, setFilter] = useState<AttendanceFilter>({ from: addDays(istDate(), -7), to: istDate() })
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const places = useQuery({ queryKey: ['workplaces'], queryFn: () => workplaces.list() })
  const rows = useQuery({ queryKey: ['attendance', filter], queryFn: () => attendance.list(filter) })
  const nameOf = (id: string) => people.data?.find((p) => p.id === id)?.fullName ?? id
  const placeOf = (id: string | null) => places.data?.find((w) => w.id === id)?.name ?? '—'
  const review = useMutation({
    mutationFn: (e: AttendanceEvent) => attendance.reviewEvent(e.id, null),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['attendance'] }); void qc.invalidateQueries({ queryKey: ['review-queue'] }) },
  })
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
        <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={!!filter.reviewOnly} onChange={(e) => set({ reviewOnly: e.target.checked || undefined })} /> Location not confirmed</label>
      </Card>
      <ErrorBanner message={rows.isError ? errorMessage(rows.error) : review.isError ? errorMessage(review.error) : null} />
      {rows.isPending && <Loading />}
      {rows.isSuccess && rows.data.length === 0 && <Empty title="No attendance matches these filters" />}
      {rows.isSuccess && rows.data.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr><th className="px-4 py-2">When (IST)</th><th className="px-4 py-2">Employee</th><th className="px-4 py-2">Event</th><th className="px-4 py-2">Workplace</th><th className="px-4 py-2">Outcome</th><th className="px-4 py-2">Reason / review</th></tr>
            </thead>
            <tbody>
              {rows.data.map((e) => (
                <tr key={e.id} className="border-b border-slate-100 align-top last:border-0">
                  <td className="whitespace-nowrap px-4 py-2 text-xs text-slate-600">{fmt.format(new Date(e.occurredAt))}</td>
                  <td className="px-4 py-2">{nameOf(e.employeeId)}</td>
                  <td className="px-4 py-2">{e.eventType === 'check_in' ? 'Check-in' : 'Check-out'} {e.isLate && <Badge tone="red">Late</Badge>}</td>
                  <td className="px-4 py-2">{placeOf(e.workplaceId)}{e.distanceM !== null && <span className="block text-xs text-slate-500">{Math.round(e.distanceM)} m away</span>}</td>
                  <td className="px-4 py-2"><Badge tone={TONE[e.verification]}>{LABEL[e.verification]}</Badge></td>
                  <td className="px-4 py-2">
                    {e.reason && <span className="block">{e.reason}</span>}
                    {e.reviewRequired && !e.reviewedAt && <Button variant="secondary" className="mt-1" disabled={review.isPending} onClick={() => review.mutate(e)}>Accept reason</Button>}
                    {e.reviewedAt && <span className="block text-xs text-slate-500">Accepted {fmt.format(new Date(e.reviewedAt))}{e.reviewNote ? `: ${e.reviewNote}` : ''}</span>}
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

type Tab = 'today' | 'approvals' | 'records'

/**
 * Everything waiting for a manager, oldest first [SOW 3.4, 3.5, 4.2]:
 * location exceptions (accept the reason), correction requests (approve adds a corrected record) and
 * early check-outs (left with required checklist items open). Rejecting always needs a note the employee sees.
 */
function Approvals() {
  const services = useServices()
  const qc = useQueryClient()
  const [notes, setNotes] = useState<Record<string, string>>({})
  const note = (id: string) => (notes[id] ?? '').trim()
  const queue = useQuery({ queryKey: ['review-queue'], queryFn: () => loadReviewQueue(services) })
  const places = useQuery({ queryKey: ['workplaces'], queryFn: () => services.workplaces.list() })
  const history = useQuery({ queryKey: ['corrections'], queryFn: () => services.attendance.listCorrections() })
  const placeOf = (id: string | null) => places.data?.find((w) => w.id === id)?.name ?? 'workplace'
  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => { for (const k of ['review-queue', 'corrections', 'attendance', 'team-today']) void qc.invalidateQueries({ queryKey: [k] }) },
  })
  const noteField = (id: string, label: string) => (
    <div className="min-w-56 flex-1">
      <Field label={label} value={notes[id] ?? ''} maxLength={500} placeholder="The employee sees this note" onChange={(e) => setNotes((n) => ({ ...n, [id]: e.target.value }))} />
    </div>
  )
  const q = queue.data
  const decided = (history.data ?? []).filter((c) => c.status !== 'pending').slice(0, 10)

  return (
    <>
      <ErrorBanner message={queue.isError ? errorMessage(queue.error) : act.isError ? errorMessage(act.error) : null} />
      {queue.isPending && <Loading />}
      {q && q.total === 0 && <Empty title="All caught up" hint="Nothing is waiting for your decision." />}

      {q && q.gps.length > 0 && (
        <section className="mb-6" aria-labelledby="gps-h">
          <h2 id="gps-h" className="mb-1 text-base font-semibold">Location exceptions ({q.gps.length})</h2>
          <p className="mb-3 text-sm text-slate-600">Check-ins and check-outs that could not be confirmed at the workplace. The record stays as it is; accepting saves that the reason is fine.</p>
          <div className="space-y-3">
            {q.gps.map(({ event: e, employeeName }) => (
              <Card key={e.id} className="border-red-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-medium">{employeeName}</span>{' '}
                    <span className="text-sm text-slate-600">{e.eventType === 'check_in' ? 'checked in' : 'checked out'} {fmt.format(new Date(e.occurredAt))} at {placeOf(e.workplaceId)}</span>
                    {e.distanceM !== null && <span className="ml-2 font-mono text-xs text-red-700">{Math.round(e.distanceM)} m away</span>}
                  </div>
                  <Badge tone={TONE[e.verification]}>{LABEL[e.verification]}</Badge>
                </div>
                <p className="mt-1 text-sm text-slate-700">{e.reason ? `“${e.reason}”` : 'No reason given.'}</p>
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  {noteField(e.id, 'Note (optional)')}
                  <Button disabled={act.isPending} onClick={() => act.mutate(() => services.attendance.reviewEvent(e.id, note(e.id) || null))}>Accept reason</Button>
                </div>
              </Card>
            ))}
          </div>
        </section>
      )}

      {q && q.corrections.length > 0 && (
        <section className="mb-6" aria-labelledby="corr-h">
          <h2 id="corr-h" className="mb-1 text-base font-semibold">Correction requests ({q.corrections.length})</h2>
          <p className="mb-3 text-sm text-slate-600">Employees who forgot to check in or out, or whose time was wrong. Approving adds the corrected time to their record.</p>
          <div className="space-y-3">
            {q.corrections.map((c) => (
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
                  {noteField(c.id, 'Note (needed to reject)')}
                  <Button disabled={act.isPending} onClick={() => act.mutate(() => services.attendance.decideCorrection({ id: c.id, approve: true, note: note(c.id) || null }))}>Approve</Button>
                  <Button variant="danger" disabled={act.isPending || !note(c.id)} onClick={() => act.mutate(() => services.attendance.decideCorrection({ id: c.id, approve: false, note: note(c.id) }))}>Reject</Button>
                </div>
              </Card>
            ))}
          </div>
        </section>
      )}

      {q && q.earlyCheckouts.length > 0 && (
        <section className="mb-6" aria-labelledby="early-h">
          <h2 id="early-h" className="mb-1 text-base font-semibold">Early check-outs ({q.earlyCheckouts.length})</h2>
          <p className="mb-3 text-sm text-slate-600">Employees who checked out before finishing required checklist items.</p>
          <div className="space-y-3">
            {q.earlyCheckouts.map((x) => (
              <Card key={x.id} className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-medium">{x.employeeName ?? 'Employee'}</span>{' '}
                    <span className="text-sm text-slate-600">left at {fmt.format(new Date(x.createdAt))}</span>
                  </div>
                  <Badge tone="amber">Not done: {x.blockedItems.length}</Badge>
                </div>
                <p className="mt-1 text-sm text-slate-700">“{x.reason}”</p>
                <ul className="mt-1 list-disc pl-5 text-sm text-slate-600">{x.blockedItems.map((b) => <li key={b.id}>{b.title}</li>)}</ul>
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  {noteField(x.id, 'Note (needed to reject)')}
                  <Button disabled={act.isPending} onClick={() => act.mutate(() => services.checklists.decideException({ id: x.id, approve: true, note: note(x.id) || null }))}>Accept</Button>
                  <Button variant="danger" disabled={act.isPending || !note(x.id)} onClick={() => act.mutate(() => services.checklists.decideException({ id: x.id, approve: false, note: note(x.id) }))}>Reject</Button>
                </div>
              </Card>
            ))}
          </div>
        </section>
      )}

      {decided.length > 0 && (
        <section aria-labelledby="decided-h">
          <h2 id="decided-h" className="mb-2 text-base font-semibold">Recently decided corrections</h2>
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

const TABS: { id: Tab; label: string }[] = [{ id: 'today', label: 'Today' }, { id: 'approvals', label: 'Approvals' }, { id: 'records', label: 'Records' }]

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
            {t.label}{t.id === 'approvals' && count > 0 ? ` (${count})` : ''}
          </Button>
        ))}
      </div>
      {tab === 'today' ? <TodayOverview onOpen={setTab} /> : tab === 'approvals' ? <Approvals /> : <Records />}
    </>
  )
}
