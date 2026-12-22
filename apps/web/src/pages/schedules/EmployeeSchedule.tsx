import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { WEEKDAY_DISPLAY_ORDER, WEEKDAY_NAMES, addDays, istDate, type ResolvedDay } from '@arna/business-logic'
import { type Shift } from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading } from '../../components/ui'
import { errorMessage } from '../../lib/errors'
import { useServices } from '../../lib/services'

const PREVIEW_DAYS = 14

export default function EmployeeSchedule() {
  const { schedules, employees } = useServices()
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const shifts = useQuery({ queryKey: ['shifts'], queryFn: () => schedules.listShifts() })
  const staff = (people.data ?? []).filter((p) => p.role === 'employee' && p.isActive)
  const [employeeId, setEmployeeId] = useState('')
  const selected = employeeId || staff[0]?.id || ''

  if (people.isPending || shifts.isPending) return <Loading />
  if (staff.length === 0) return <Empty title="No active employees" hint="Add employees first." />
  if ((shifts.data ?? []).length === 0) return <Empty title="Create a shift first" hint="Use the Shifts tab, then come back to assign it." />

  return (
    <div className="space-y-4">
      <label className="block max-w-xs text-sm">
        <span className="font-medium text-slate-700">Employee</span>
        <select value={selected} onChange={(e) => setEmployeeId(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2">
          {staff.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
        </select>
      </label>
      <Weekly key={selected} employeeId={selected} shifts={shifts.data!} />
      <Overrides key={`o-${selected}`} employeeId={selected} shifts={shifts.data!} />
      <Preview employeeId={selected} shifts={shifts.data!} />
    </div>
  )
}

function Weekly({ employeeId, shifts }: { employeeId: string; shifts: Shift[] }) {
  const { schedules } = useServices()
  const qc = useQueryClient()
  const today = istDate()
  const weekly = useQuery({ queryKey: ['weekly', employeeId], queryFn: () => schedules.listWeekly(employeeId) })
  const [grid, setGrid] = useState<Record<number, string>>({})
  const tomorrow = addDays(today, 1)
  const [from, setFrom] = useState(tomorrow)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  // Seed the grid from the pattern in force today (or the latest future one).
  useEffect(() => {
    if (!weekly.data) return
    const inForce = weekly.data.filter((r) => r.validFrom <= today && (r.validTo === null || r.validTo >= today))
    const rows = inForce.length ? inForce : weekly.data.filter((r) => r.validTo === null)
    setGrid(Object.fromEntries(rows.map((r) => [r.weekday, r.shiftId])))
  }, [weekly.data, today])

  const save = useMutation({
    mutationFn: () =>
      schedules.setWeekly(employeeId, Object.entries(grid).filter(([, s]) => s).map(([d, shiftId]) => ({ weekday: Number(d), shiftId })), from),
    onSuccess: () => {
      setSaved(true)
      void qc.invalidateQueries({ queryKey: ['weekly', employeeId] })
      void qc.invalidateQueries({ queryKey: ['preview'] })
    },
    onError: (e) => { setSaved(false); setError(errorMessage(e)) },
  })

  return (
    <Card>
      <h2 className="mb-1 font-medium">Weekly pattern</h2>
      <p className="mb-3 text-xs text-slate-500">Days set to “Off” are weekly offs. A change applies from the chosen date, tomorrow at the earliest. Earlier days keep their old pattern, and every change is logged with who made it.</p>
      <ErrorBanner message={error} />
      <div className="grid gap-2 sm:grid-cols-2">
        {WEEKDAY_DISPLAY_ORDER.map((d) => (
          <label key={d} className="flex items-center justify-between gap-3 text-sm">
            <span className="w-24">{WEEKDAY_NAMES[d]}</span>
            <select aria-label={WEEKDAY_NAMES[d]} value={grid[d] ?? ''} className="w-full rounded-lg border border-slate-300 bg-surface px-2 py-1.5"
              onChange={(e) => { setSaved(false); setGrid((g) => ({ ...g, [d]: e.target.value })) }}>
              <option value="">Off</option>
              {shifts.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.startTime}–{s.endTime})</option>)}
            </select>
          </label>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="w-44"><Field label="Effective from" type="date" min={tomorrow} value={from} onChange={(e) => setFrom(e.target.value)} required /></div>
        <Button disabled={save.isPending || !from} onClick={() => { setError(null); save.mutate() }}>{save.isPending ? 'Saving…' : 'Save pattern'}</Button>
        {saved && <span role="status" className="text-sm text-green-700">Saved</span>}
      </div>
    </Card>
  )
}

function Overrides({ employeeId, shifts }: { employeeId: string; shifts: Shift[] }) {
  const { schedules } = useServices()
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['overrides', employeeId], queryFn: () => schedules.listOverrides(employeeId) })
  const [date, setDate] = useState('')
  const [choice, setChoice] = useState('off')
  const [error, setError] = useState<string | null>(null)
  const changed = () => Promise.all([qc.invalidateQueries({ queryKey: ['overrides', employeeId] }), qc.invalidateQueries({ queryKey: ['preview'] })])

  const add = useMutation({
    mutationFn: () => schedules.setOverride({ employeeId, date, isOff: choice === 'off', shiftId: choice === 'off' ? null : choice }),
    onSuccess: () => { setDate(''); void changed() },
    onError: (e) => setError(errorMessage(e)),
  })
  const remove = useMutation({
    mutationFn: (d: string) => schedules.removeOverride(employeeId, d),
    onSuccess: () => void changed(),
    onError: (e) => setError(errorMessage(e)),
  })
  const shiftName = (id: string | null) => shifts.find((s) => s.id === id)?.name ?? 'Unknown shift'

  return (
    <Card>
      <h2 className="mb-1 font-medium">Date-specific changes</h2>
      <p className="mb-3 text-xs text-slate-500">One-off day off or different shift. These win over holidays and the weekly pattern.</p>
      <ErrorBanner message={error} />
      <form className="grid gap-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); setError(null); add.mutate() }}>
        <Field label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        <label className="block text-sm sm:col-span-2">
          <span className="font-medium text-slate-700">Change</span>
          <select value={choice} onChange={(e) => setChoice(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2">
            <option value="off">Day off</option>
            {shifts.map((s) => <option key={s.id} value={s.id}>Work: {s.name}</option>)}
          </select>
        </label>
        <div className="flex items-end"><Button type="submit" disabled={add.isPending}>Add change</Button></div>
      </form>
      {list.isSuccess && list.data.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-100 text-sm">
          {list.data.map((o) => (
            <li key={o.date} className="flex items-center justify-between py-2">
              <span><span className="font-mono text-xs">{o.date}</span> · {o.isOff ? 'Day off' : `Works ${shiftName(o.shiftId)}`}</span>
              <Button variant="secondary" disabled={remove.isPending} onClick={() => remove.mutate(o.date)}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

const OFF_REASON = { override: 'Day off (change)', holiday: 'Holiday', weekly_off: 'Weekly off' } as const

function Preview({ employeeId, shifts }: { employeeId: string; shifts: Shift[] }) {
  const { schedules } = useServices()
  const start = istDate()
  const preview = useQuery({
    queryKey: ['preview', employeeId, start],
    queryFn: async () => {
      const dates = Array.from({ length: PREVIEW_DAYS }, (_, i) => addDays(start, i))
      const days = await Promise.all(dates.map((d) => schedules.resolve(employeeId, d)))
      return dates.map((date, i) => ({ date, day: days[i] as ResolvedDay }))
    },
  })
  const label = (d: ResolvedDay) => {
    if (d.kind === 'off') return <Badge tone="slate">{OFF_REASON[d.reason]}</Badge>
    const s = shifts.find((x) => x.id === d.shiftId)
    return <Badge tone={d.source === 'override' ? 'amber' : 'green'}>{s ? `${s.name} ${s.startTime}–${s.endTime}` : 'Shift'}{d.source === 'override' ? ' (changed)' : ''}</Badge>
  }

  return (
    <Card>
      <h2 className="mb-3 font-medium">Next {PREVIEW_DAYS} days</h2>
      {preview.isPending && <Loading />}
      {preview.isError && <ErrorBanner message={errorMessage(preview.error)} />}
      <ul className="grid gap-1 text-sm sm:grid-cols-2" aria-label="Schedule preview">
        {preview.data?.map(({ date, day }) => (
          <li key={date} className="flex items-center justify-between rounded border border-slate-100 px-3 py-1.5">
            <span><span className="font-mono text-xs">{date}</span> <span className="text-slate-500">{WEEKDAY_NAMES[new Date(`${date}T00:00:00Z`).getUTCDay()]!.slice(0, 3)}</span></span>
            {label(day)}
          </li>
        ))}
      </ul>
    </Card>
  )
}
