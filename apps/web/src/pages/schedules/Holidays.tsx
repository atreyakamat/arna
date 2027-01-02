import { formatDateShort } from '@arna/business-logic'
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ImportHolidays } from '../../components/ImportHolidays'
import { Button, Card, Empty, ErrorBanner, Field, Loading } from '../../components/ui'
import { errorMessage } from '../../lib/errors'
import { useServices } from '../../lib/services'
import { useSession } from '../../lib/session'

export default function Holidays() {
  const { schedules } = useServices()
  const qc = useQueryClient()
  const { session } = useSession()
  const holidays = useQuery({ queryKey: ['holidays'], queryFn: () => schedules.listHolidays() })
  const [date, setDate] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const changed = () => Promise.all([qc.invalidateQueries({ queryKey: ['holidays'] }), qc.invalidateQueries({ queryKey: ['preview'] })])

  const add = useMutation({
    mutationFn: () => schedules.addHoliday({ date, name }),
    onSuccess: () => { setDate(''); setName(''); void changed() },
    onError: (e) => setError(errorMessage(e)),
  })
  const remove = useMutation({
    mutationFn: (d: string) => schedules.removeHoliday(d),
    onSuccess: () => void changed(),
    onError: (e) => setError(errorMessage(e)),
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    add.mutate()
  }

  return (
    <div className="space-y-4">
      <Card>
        <h2 className="mb-3 font-medium">Add holiday</h2>
        <ErrorBanner message={error} />
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-3">
          <Field label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <div className="flex items-end"><Button type="submit" disabled={add.isPending}>Add holiday</Button></div>
        </form>
      </Card>
      {session?.role === 'admin' && <ImportHolidays existingDates={(holidays.data ?? []).map((h) => h.date)} />}
      {holidays.isPending && <Loading />}
      {holidays.isSuccess && holidays.data.length === 0 && <Empty title="No holidays yet" />}
      {holidays.isSuccess && holidays.data.length > 0 && (
        <Card className="p-0">
          <ul className="divide-y divide-slate-100">
            {holidays.data.map((h) => (
              <HolidayRow key={h.date} holiday={h} onRemove={() => remove.mutate(h.date)} removing={remove.isPending} onChanged={changed} />
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}

function HolidayRow({ holiday, onRemove, removing, onChanged }: { holiday: { date: string; name: string }; onRemove: () => void; removing: boolean; onChanged: () => Promise<unknown> }) {
  const { schedules } = useServices()
  const [editing, setEditing] = useState(false)
  const [date, setDate] = useState(holiday.date)
  const [name, setName] = useState(holiday.name)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(null)
    try { await schedules.updateHoliday(holiday.date, { date, name }); await onChanged(); setEditing(false) } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }
  if (editing) {
    return (
      <li className="space-y-2 bg-slate-50 px-4 py-3 text-sm">
        <ErrorBanner message={error} />
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-3">
          <Field label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <div className="flex items-end gap-2">
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save holiday'}</Button>
            <Button type="button" variant="secondary" onClick={() => { setEditing(false); setError(null); setDate(holiday.date); setName(holiday.name) }}>Cancel</Button>
          </div>
        </form>
      </li>
    )
  }
  return (
    <li className="flex items-center justify-between px-4 py-3 text-sm">
      <span><span className="text-slate-600">{formatDateShort(holiday.date)} {holiday.date.slice(0, 4)}</span> · <span className="font-medium">{holiday.name}</span></span>
      <span className="flex gap-2">
        <Button variant="secondary" aria-label={`Edit ${holiday.name}`} onClick={() => setEditing(true)}>Edit</Button>
        <Button variant="secondary" disabled={removing} onClick={onRemove}>Remove</Button>
      </span>
    </li>
  )
}
