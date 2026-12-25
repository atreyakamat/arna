import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { WEEKDAY_NAMES, addDays, istDate, type ResolvedDay } from '@arna/business-logic'
import { hoursLabel, newWeek, saveWeek, shiftForHours, weekFromSchedule, weekHours, type WeekDraft } from '@arna/services'
import { type Shift } from '@arna/validation'
import { HoursFields } from '../../components/HoursFields'
import { Badge, Button, Card, ErrorBanner, Field, Loading } from '../../components/ui'
import { errorMessage } from '../../lib/errors'
import { useServices } from '../../lib/services'

const PREVIEW_DAYS = 14

/** One person's work hours, on their own page: the usual week, one-off changes and what is coming up. */
export default function EmployeeSchedule({ employeeId }: { employeeId: string }) {
  const { schedules } = useServices()
  const shifts = useQuery({ queryKey: ['shifts'], queryFn: () => schedules.listShifts() })
  const weekly = useQuery({ queryKey: ['weekly', employeeId], queryFn: () => schedules.listWeekly(employeeId) })

  if (shifts.isError || weekly.isError) return <ErrorBanner message={errorMessage(shifts.error ?? weekly.error)} />
  if (!shifts.data || !weekly.data) return <Loading />
  const current = weekFromSchedule(weekly.data, shifts.data)

  return (
    <div className="space-y-4">
      <Weekly key={employeeId} employeeId={employeeId} current={current} />
      <Overrides key={`o-${employeeId}`} employeeId={employeeId} shifts={shifts.data} current={current} />
      <Preview employeeId={employeeId} shifts={shifts.data} />
    </div>
  )
}

function Weekly({ employeeId, current }: { employeeId: string; current: WeekDraft }) {
  const { schedules } = useServices()
  const qc = useQueryClient()
  const tomorrow = addDays(istDate(), 1)
  const [draft, setDraft] = useState<WeekDraft | null>(null)
  const [from, setFrom] = useState(tomorrow)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const save = useMutation({
    mutationFn: () => saveWeek(schedules, employeeId, weekHours(draft ?? current), from),
    onSuccess: () => {
      setSaved(true)
      for (const key of [['shifts'], ['weekly', employeeId], ['preview']]) void qc.invalidateQueries({ queryKey: key })
    },
    onError: (e) => { setSaved(false); setError(errorMessage(e)) },
  })

  return (
    <Card>
      <h2 className="mb-1 font-medium">Work hours</h2>
      <p className="mb-3 text-xs text-slate-500">Only this person’s. A change applies from the chosen date, tomorrow at the earliest. Earlier days keep their old hours, and every change is logged with who made it.</p>
      <ErrorBanner message={error} />
      <HoursFields value={draft ?? current} onChange={(v) => { setSaved(false); setDraft(v) }} />
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="w-44"><Field label="Effective from" type="date" min={tomorrow} value={from} onChange={(e) => setFrom(e.target.value)} required /></div>
        <Button disabled={save.isPending || !from} onClick={() => { setError(null); save.mutate() }}>{save.isPending ? 'Saving…' : 'Save hours'}</Button>
        {saved && <span role="status" className="text-sm text-green-700">Saved</span>}
      </div>
    </Card>
  )
}

function Overrides({ employeeId, shifts, current }: { employeeId: string; shifts: Shift[]; current: WeekDraft }) {
  const { schedules } = useServices()
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['overrides', employeeId], queryFn: () => schedules.listOverrides(employeeId) })
  const [date, setDate] = useState('')
  const [choice, setChoice] = useState<'off' | 'hours'>('off')
  const [start, setStart] = useState(current.days.length ? current.start : newWeek().start)
  const [end, setEnd] = useState(current.days.length ? current.end : newWeek().end)
  const [error, setError] = useState<string | null>(null)
  const changed = () => Promise.all([qc.invalidateQueries({ queryKey: ['overrides', employeeId] }), qc.invalidateQueries({ queryKey: ['preview'] })])

  const add = useMutation({
    mutationFn: async () => {
      const shiftId = choice === 'off' ? null
        : await shiftForHours(schedules, { startTime: start, endTime: end, breakMinutes: Number(current.breakMinutes), graceMinutes: Number(current.graceMinutes) })
      await schedules.setOverride({ employeeId, date, isOff: choice === 'off', shiftId })
    },
    onSuccess: () => { setDate(''); void qc.invalidateQueries({ queryKey: ['shifts'] }); void changed() },
    onError: (e) => setError(errorMessage(e)),
  })
  const remove = useMutation({
    mutationFn: (d: string) => schedules.removeOverride(employeeId, d),
    onSuccess: () => void changed(),
    onError: (e) => setError(errorMessage(e)),
  })
  const hours = (id: string | null) => { const s = shifts.find((x) => x.id === id); return s ? hoursLabel(s) : 'other hours' }

  return (
    <Card>
      <h2 className="mb-1 font-medium">Date-specific changes</h2>
      <p className="mb-3 text-xs text-slate-500">One-off day off or different hours. These win over holidays and the usual week.</p>
      <ErrorBanner message={error} />
      <form className="grid gap-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); setError(null); add.mutate() }}>
        <Field label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        <label className="block text-sm sm:col-span-2">
          <span className="font-medium text-slate-700">Change</span>
          <select value={choice} onChange={(e) => setChoice(e.target.value as 'off' | 'hours')} className="mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2">
            <option value="off">Day off</option>
            <option value="hours">Different hours</option>
          </select>
        </label>
        {choice === 'hours' && (
          <>
            <Field label="From" type="time" value={start} onChange={(e) => setStart(e.target.value)} required />
            <Field label="To" type="time" value={end} onChange={(e) => setEnd(e.target.value)} required />
          </>
        )}
        <div className="flex items-end"><Button type="submit" disabled={add.isPending}>Add change</Button></div>
      </form>
      {list.isSuccess && list.data.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-100 text-sm">
          {list.data.map((o) => (
            <li key={o.date} className="flex items-center justify-between py-2">
              <span><span className="font-mono text-xs">{o.date}</span> · {o.isOff ? 'Day off' : `Works ${hours(o.shiftId)}`}</span>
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
    return <Badge tone={d.source === 'override' ? 'amber' : 'green'}>{s ? hoursLabel(s) : 'Working'}{d.source === 'override' ? ' (changed)' : ''}</Badge>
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
