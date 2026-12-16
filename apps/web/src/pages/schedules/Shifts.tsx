import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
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
  const [grace, setGrace] = useState('10')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await schedules.createShift({ name, startTime: start, endTime: end, graceMinutes: Number(grace) })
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
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-4">
          <Field label="Shift name" value={name} onChange={(e) => setName(e.target.value)} required />
          <Field label="Starts" type="time" value={start} onChange={(e) => setStart(e.target.value)} required />
          <Field label="Ends" type="time" hint="Same day; overnight shifts are not supported." value={end} onChange={(e) => setEnd(e.target.value)} required />
          <Field label="Grace (minutes)" type="number" min={0} max={60} value={grace} onChange={(e) => setGrace(e.target.value)} required />
          <div className="sm:col-span-4"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Add shift'}</Button></div>
        </form>
      </Card>
      {shifts.isPending && <Loading />}
      {shifts.isError && <ErrorBanner message={errorMessage(shifts.error)} />}
      {shifts.isSuccess && shifts.data.length === 0 && <Empty title="No shifts yet" hint="Create a shift, then assign it to employees on the Employee schedules tab." />}
      {shifts.isSuccess && shifts.data.length > 0 && (
        <Card className="p-0">
          <ul className="divide-y divide-slate-100">
            {shifts.data.map((s) => (
              <li key={s.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <span className="font-medium">{s.name}</span>
                <span className="text-slate-600">{s.startTime}–{s.endTime} · on time until {s.graceMinutes} min after start</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
