import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addDays, formatDuration, istDate } from '@arna/business-logic'
import { loadTeamToday, type TeamStatus } from '@arna/services'
import { ATTENDANCE_VERIFICATIONS, type AttendanceEvent, type AttendanceFilter, type AttendanceVerification } from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const LABEL: Record<AttendanceVerification, string> = {
  verified: 'Verified',
  outside_geofence: 'Exception: outside area',
  unverified_gps_unavailable: 'Unverified: GPS unavailable',
  permission_denied: 'Unverified: permission refused',
  manual_correction: 'Manual correction',
}
const TONE: Record<AttendanceVerification, 'green' | 'red' | 'amber' | 'slate'> = {
  verified: 'green', outside_geofence: 'red', unverified_gps_unavailable: 'amber', permission_denied: 'amber', manual_correction: 'slate',
}
const selectClass = 'mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm'

const STATUS_TEXT: Record<TeamStatus, string> = { working: 'Working', done: 'Finished', not_in: 'Not in yet', off: 'Day off' }
const STATUS_TONE: Record<TeamStatus, 'green' | 'red' | 'amber' | 'slate'> = { working: 'green', done: 'slate', not_in: 'amber', off: 'slate' }
const timeOnly = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })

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
function TodayOverview({ onOpen }: { onOpen: (tab: 'records' | 'corrections') => void }) {
  const services = useServices()
  const q = useQuery({ queryKey: ['team-today'], queryFn: () => loadTeamToday(services), refetchInterval: 60_000 })
  const pending = useQuery({ queryKey: ['corrections'], queryFn: () => services.attendance.listCorrections({ status: 'pending' }) })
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
            <Tile value={c.late} label="Late today" tone={c.late > 0 ? 'red' : 'slate'} />
            <Tile value={c.review} label="Exceptions to review" tone={c.review > 0 ? 'blue' : 'slate'} />
            <Tile value={pending.data?.length ?? 0} label="Correction requests" tone={(pending.data?.length ?? 0) > 0 ? 'blue' : 'slate'} />
          </div>
          <div className="mb-4 flex flex-wrap gap-2">
            {c.review > 0 && <Button variant="secondary" onClick={() => onOpen('records')}>Review exceptions</Button>}
            {(pending.data?.length ?? 0) > 0 && <Button variant="secondary" onClick={() => onOpen('corrections')}>Decide corrections</Button>}
          </div>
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
                      <td className="px-4 py-3">{r.summary.firstIn ? timeOnly.format(new Date(r.summary.firstIn)) : '—'}</td>
                      <td className="px-4 py-3">{r.summary.lastOut && r.status === 'done' ? timeOnly.format(new Date(r.summary.lastOut)) : '—'}</td>
                      <td className="px-4 py-3">{r.summary.firstIn ? formatDuration(r.summary.workedMinutes) : '—'}</td>
                      <td className="px-4 py-3 space-x-1">{r.summary.late && <Badge tone="red">Late</Badge>}{r.summary.needsReview && <Badge tone="amber">Review</Badge>}</td>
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
    onSuccess: () => qc.invalidateQueries({ queryKey: ['attendance'] }),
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
        <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={!!filter.reviewOnly} onChange={(e) => set({ reviewOnly: e.target.checked || undefined })} /> Needs review</label>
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
                    {e.reviewRequired && !e.reviewedAt && <Button variant="secondary" className="mt-1" disabled={review.isPending} onClick={() => review.mutate(e)}>Mark reviewed</Button>}
                    {e.reviewedAt && <span className="block text-xs text-slate-500">Reviewed {fmt.format(new Date(e.reviewedAt))}{e.reviewNote ? `: ${e.reviewNote}` : ''}</span>}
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

function Corrections() {
  const { attendance } = useServices()
  const qc = useQueryClient()
  const [notes, setNotes] = useState<Record<string, string>>({})
  const list = useQuery({ queryKey: ['corrections'], queryFn: () => attendance.listCorrections() })
  const decide = useMutation({
    mutationFn: (v: { id: string; approve: boolean }) => attendance.decideCorrection({ id: v.id, approve: v.approve, note: notes[v.id] ?? null }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['corrections'] }); void qc.invalidateQueries({ queryKey: ['attendance'] }) },
  })
  return (
    <>
      <ErrorBanner message={list.isError ? errorMessage(list.error) : decide.isError ? errorMessage(decide.error) : null} />
      {list.isPending && <Loading />}
      {list.isSuccess && list.data.length === 0 && <Empty title="No correction requests" />}
      <div className="space-y-3">
        {list.data?.map((c) => (
          <Card key={c.id} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-medium">{c.employeeName ?? 'Employee'}</span>{' '}
                <span className="text-sm text-slate-600">wants {c.requestedEventType === 'check_in' ? 'a check-in' : 'a check-out'} at {fmt.format(new Date(c.requestedTime))}</span>
                {c.attendanceEventId === null && <span className="ml-2 text-xs text-slate-500">(missed punch)</span>}
              </div>
              <Badge tone={c.status === 'approved' ? 'green' : c.status === 'rejected' ? 'red' : 'amber'}>{c.status}</Badge>
            </div>
            <p className="mt-1 text-sm text-slate-700">“{c.reason}”</p>
            {c.status === 'pending' ? (
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <div className="min-w-56 flex-1">
                  <Field label="Note (required to reject)" value={notes[c.id] ?? ''} maxLength={500} onChange={(e) => setNotes((n) => ({ ...n, [c.id]: e.target.value }))} />
                </div>
                <Button disabled={decide.isPending} onClick={() => decide.mutate({ id: c.id, approve: true })}>Approve</Button>
                <Button variant="danger" disabled={decide.isPending || !(notes[c.id] ?? '').trim()} onClick={() => decide.mutate({ id: c.id, approve: false })}>Reject</Button>
              </div>
            ) : (
              c.decisionNote && <p className="mt-1 text-xs text-slate-500">Note: {c.decisionNote}</p>
            )}
          </Card>
        ))}
      </div>
    </>
  )
}

export default function Attendance() {
  const [tab, setTab] = useState<'today' | 'records' | 'corrections'>('today')
  const { attendance } = useServices()
  const pending = useQuery({ queryKey: ['corrections'], queryFn: () => attendance.listCorrections() })
  const count = pending.data?.filter((c) => c.status === 'pending').length ?? 0
  return (
    <>
      <PageHeader title="Attendance" />
      <div role="tablist" aria-label="Attendance sections" className="mb-4 flex gap-2">
        <Button role="tab" aria-selected={tab === 'today'} variant={tab === 'today' ? 'primary' : 'secondary'} onClick={() => setTab('today')}>Today</Button>
        <Button role="tab" aria-selected={tab === 'records'} variant={tab === 'records' ? 'primary' : 'secondary'} onClick={() => setTab('records')}>Records</Button>
        <Button role="tab" aria-selected={tab === 'corrections'} variant={tab === 'corrections' ? 'primary' : 'secondary'} onClick={() => setTab('corrections')}>
          Corrections{count > 0 ? ` (${count})` : ''}
        </Button>
      </div>
      {tab === 'today' ? <TodayOverview onOpen={setTab} /> : tab === 'records' ? <Records /> : <Corrections />}
    </>
  )
}
