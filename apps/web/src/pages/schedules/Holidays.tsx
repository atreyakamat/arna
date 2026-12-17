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
              <li key={h.date} className="flex items-center justify-between px-4 py-3 text-sm">
                <span><span className="font-mono text-xs">{h.date}</span> · <span className="font-medium">{h.name}</span></span>
                <Button variant="secondary" disabled={remove.isPending} onClick={() => remove.mutate(h.date)}>Remove</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
