import { useState } from 'react'
import { istDate } from '@arna/business-logic'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LEAVE_TYPE_LABEL, type LeaveBalance, type LeaveRequest, type LeaveStatus } from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const day = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
const pretty = (d: string) => day.format(new Date(`${d}T00:00:00Z`))
const TONE = { pending: 'amber', approved: 'green', rejected: 'red', cancelled: 'slate' } as const
const LABEL: Record<LeaveStatus, string> = { pending: 'Waiting', approved: 'Approved', rejected: 'Not approved', cancelled: 'Withdrawn' }
const FILTERS: { value: LeaveStatus | 'all'; label: string }[] = [
  { value: 'pending', label: 'Waiting' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Not approved' }, { value: 'all', label: 'All' },
]

const balanceText = (list: LeaveBalance[]) => list.map((b) => `${b.remaining} of ${b.allowance}${b.leaveType === 'any' ? '' : ` ${b.leaveType}`}`).join(', ')

function Row({ l, left }: { l: LeaveRequest; left: string | null }) {
  const { leave } = useServices()
  const qc = useQueryClient()
  const [saying, setSaying] = useState(false)
  const [note, setNote] = useState('')
  const done = () => { setSaying(false); setNote(''); void qc.invalidateQueries({ queryKey: ['leave'] }) }
  const decide = useMutation({ mutationFn: (approve: boolean) => leave.decide({ id: l.id, approve, note: approve ? null : note }), onSuccess: done })
  const takeBack = useMutation({ mutationFn: () => leave.cancel(l.id), onSuccess: done })
  const failure = decide.isError ? errorMessage(decide.error) : takeBack.isError ? errorMessage(takeBack.error) : null
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">{l.employeeName ?? 'Employee'}: {LEAVE_TYPE_LABEL[l.leaveType]} <Badge tone={TONE[l.status]}>{LABEL[l.status]}</Badge></p>
          <p className="text-sm text-slate-700">{pretty(l.startDate)}{l.endDate !== l.startDate ? ` to ${pretty(l.endDate)}` : ''}</p>
          <p className="text-sm text-slate-600">“{l.reason}”</p>
          <p className="text-xs text-slate-500">Asked {fmt.format(new Date(l.createdAt))}</p>
          {l.decisionNote && <p className="text-xs text-slate-500">{l.decidedByName ?? 'Manager'}: “{l.decisionNote}”</p>}
          {l.status === 'approved' && l.unpaidDays > 0 && <p className="text-xs text-amber-700">{l.unpaidDays} day{l.unpaidDays === 1 ? '' : 's'} unpaid (no leave left), {l.paidDays} paid</p>}
          {left && l.status === 'pending' && <p className="text-xs text-slate-500">Leave left this year: {left}</p>}
        </div>
        {l.status === 'pending' && !saying && (
          <div className="flex gap-2">
            <Button disabled={decide.isPending} onClick={() => decide.mutate(true)}>Approve</Button>
            <Button variant="secondary" onClick={() => setSaying(true)}>Say no…</Button>
          </div>
        )}
        {l.status === 'approved' && <Button variant="secondary" disabled={takeBack.isPending} onClick={() => takeBack.mutate()}>Take back</Button>}
      </div>
      {saying && (
        <div className="mt-3 space-y-2">
          <label htmlFor={`why-${l.id}`} className="text-sm font-medium text-slate-700">Why not? (the person sees this)</label>
          <textarea id={`why-${l.id}`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
            className="block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm" />
          <div className="flex gap-2">
            <Button variant="danger" disabled={decide.isPending || note.trim().length < 3} onClick={() => decide.mutate(false)}>Say no</Button>
            <Button variant="secondary" onClick={() => setSaying(false)}>Back</Button>
          </div>
        </div>
      )}
      <ErrorBanner message={failure} />
    </Card>
  )
}

export default function Leave() {
  const { leave } = useServices()
  const [filter, setFilter] = useState<LeaveStatus | 'all'>('pending')
  const list = useQuery({ queryKey: ['leave'], queryFn: () => leave.list() })
  const balances = useQuery({ queryKey: ['leave', 'balances'], queryFn: () => leave.balances(Number(istDate().slice(0, 4))) })
  const leftFor = (id: string) => { const b = (balances.data ?? []).filter((x) => x.employeeId === id); return b.length === 0 ? null : balanceText(b) }
  const rows = (list.data ?? []).filter((l) => filter === 'all' || l.status === filter)
  const waiting = (list.data ?? []).filter((l) => l.status === 'pending').length
  return (
    <>
      <PageHeader title="Leave requests" />
      <p className="mb-4 max-w-2xl text-sm text-slate-600">
        People choose casual or sick leave. Casual leave is asked at least 3 days ahead; sick leave can start the same day. Any Admin or Super User can approve or say no.
        Approved days become days off in the schedule, and are paid while the person has leave left this year (set under Performance, Settings).
      </p>
      <div role="tablist" aria-label="Filter" className="mb-3 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Button key={f.value} role="tab" aria-selected={filter === f.value} variant={filter === f.value ? 'primary' : 'secondary'} onClick={() => setFilter(f.value)}>
            {f.label}{f.value === 'pending' && waiting > 0 ? ` (${waiting})` : ''}
          </Button>
        ))}
      </div>
      <ErrorBanner message={list.isError ? errorMessage(list.error) : null} />
      {list.isPending && <Loading />}
      {list.isSuccess && rows.length === 0 && <Empty title="Nothing here" hint={filter === 'pending' ? 'No leave requests are waiting.' : undefined} />}
      <div className="space-y-3">{rows.map((l) => <Row key={l.id} l={l} left={leftFor(l.employeeId)} />)}</div>
    </>
  )
}
