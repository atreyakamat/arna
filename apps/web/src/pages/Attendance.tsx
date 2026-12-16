import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addDays, istDate } from '@arna/business-logic'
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
  const [tab, setTab] = useState<'records' | 'corrections'>('records')
  const { attendance } = useServices()
  const pending = useQuery({ queryKey: ['corrections'], queryFn: () => attendance.listCorrections() })
  const count = pending.data?.filter((c) => c.status === 'pending').length ?? 0
  return (
    <>
      <PageHeader title="Attendance" />
      <div role="tablist" aria-label="Attendance sections" className="mb-4 flex gap-2">
        <Button role="tab" aria-selected={tab === 'records'} variant={tab === 'records' ? 'primary' : 'secondary'} onClick={() => setTab('records')}>Records</Button>
        <Button role="tab" aria-selected={tab === 'corrections'} variant={tab === 'corrections' ? 'primary' : 'secondary'} onClick={() => setTab('corrections')}>
          Corrections{count > 0 ? ` (${count})` : ''}
        </Button>
      </div>
      {tab === 'records' ? <Records /> : <Corrections />}
    </>
  )
}
