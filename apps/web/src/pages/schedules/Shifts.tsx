import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { DEFAULT_BREAK_MINUTES, type Shift } from '@arna/validation'
import { formatDuration, shiftPaidMinutes } from '@arna/business-logic'
import { Button, Card, Empty, ErrorBanner, Field, Loading } from '../../components/ui'
import { errorMessage } from '../../lib/errors'
import { useServices } from '../../lib/services'

export default function Shifts() {
  const { schedules } = useServices()
  const qc = useQueryClient()
  const shifts = useQuery({ queryKey: ['shifts'], queryFn: () => schedules.listShifts() })
  const [name, setName] = useState('')
  const [start, setStart] = useState('09:00')
  const [end, setEnd] = useState('18:00')
  const [grace, setGrace] = useState('15')
  const [brk, setBrk] = useState(String(DEFAULT_BREAK_MINUTES))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await schedules.createShift({ name, startTime: start, endTime: end, graceMinutes: Number(grace), breakMinutes: Number(brk) })
      setName('')
      await qc.invalidateQueries({ queryKey: ['shifts'] })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <h2 className="mb-3 font-medium">New shift</h2>
        <ErrorBanner message={error} />
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-5">
          <Field label="Shift name" value={name} onChange={(e) => setName(e.target.value)} required />
          <Field label="Starts" type="time" value={start} onChange={(e) => setStart(e.target.value)} required />
          <Field label="Ends" type="time" hint="Same day; overnight shifts are not supported." value={end} onChange={(e) => setEnd(e.target.value)} required />
          <Field label="Grace (minutes)" type="number" min={0} max={60} hint="Used where the workplace has no grace of its own" value={grace} onChange={(e) => setGrace(e.target.value)} required />
          <Field label="Unpaid break (minutes)" type="number" min={0} max={240} hint="None on a shift of 5 hours or less" value={brk} onChange={(e) => setBrk(e.target.value)} required />
          <div className="sm:col-span-5"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Add shift'}</Button></div>
        </form>
      </Card>
      {shifts.isPending && <Loading />}
      {shifts.isError && <ErrorBanner message={errorMessage(shifts.error)} />}
      {shifts.isSuccess && shifts.data.length === 0 && <Empty title="No shifts yet" hint="Create a shift, then assign it to employees on the Employee schedules tab." />}
      {shifts.isSuccess && shifts.data.length > 0 && (
        <Card className="p-0">
          <ul className="divide-y divide-slate-100">
            {shifts.data.map((s) => (
              <ShiftRow key={s.id} shift={s} onChanged={() => Promise.all([qc.invalidateQueries({ queryKey: ['shifts'] }), qc.invalidateQueries({ queryKey: ['preview'] })])} />
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}

function ShiftRow({ shift, onChanged }: { shift: Shift; onChanged: () => Promise<unknown> }) {
  const { schedules } = useServices()
  const [mode, setMode] = useState<'view' | 'edit' | 'confirm'>('view')
  const [f, setF] = useState({ name: shift.name, start: shift.startTime, end: shift.endTime, grace: String(shift.graceMinutes), brk: String(shift.breakMinutes) })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function act(fn: () => Promise<unknown>) {
    setBusy(true); setError(null)
    try { await fn(); await onChanged(); setMode('view') } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  if (mode === 'edit') {
    return (
      <li className="space-y-2 bg-slate-50 px-4 py-3 text-sm">
        <ErrorBanner message={error} />
        <form className="grid gap-3 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); void act(() => schedules.updateShift(shift.id, { name: f.name, startTime: f.start, endTime: f.end, graceMinutes: Number(f.grace), breakMinutes: Number(f.brk) })) }}>
          <Field label="Shift name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
          <Field label="Starts" type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} required />
          <Field label="Ends" type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} required />
          <Field label="Grace (minutes)" type="number" min={0} max={60} value={f.grace} onChange={(e) => setF({ ...f, grace: e.target.value })} required />
          <Field label="Unpaid break (minutes)" type="number" min={0} max={240} value={f.brk} onChange={(e) => setF({ ...f, brk: e.target.value })} required />
          <div className="flex gap-2 sm:col-span-5">
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save shift'}</Button>
            <Button type="button" variant="secondary" onClick={() => { setMode('view'); setError(null) }}>Cancel</Button>
          </div>
        </form>
        <p className="text-xs text-slate-500">New times apply from the next check-in. Past attendance keeps the times it was recorded with.</p>
      </li>
    )
  }
  return (
    <li className="px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{shift.name}</span>
        <span className="text-slate-600">{shift.startTime}–{shift.endTime} · {shift.breakMinutes > 0 ? `${shift.breakMinutes} min unpaid break, ` : ''}{formatDuration(shiftPaidMinutes(shift))} paid · on time until {shift.graceMinutes} min after start</span>
        <span className="flex items-center gap-2">
          {mode === 'confirm' ? (
            <>
              <span className="text-xs text-slate-600">Remove this shift?</span>
              <Button variant="danger" disabled={busy} onClick={() => void act(() => schedules.removeShift(shift.id))}>Yes, remove</Button>
              <Button variant="secondary" onClick={() => { setMode('view'); setError(null) }}>No</Button>
            </>
          ) : (
            <>
              <Button variant="secondary" aria-label={`Edit ${shift.name}`} onClick={() => setMode('edit')}>Edit</Button>
              <Button variant="secondary" aria-label={`Remove ${shift.name}`} onClick={() => setMode('confirm')}>Remove</Button>
            </>
          )}
        </span>
      </div>
      {error && <div className="mt-2"><ErrorBanner message={error} /></div>}
    </li>
  )
}
