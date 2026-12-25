import { WEEKDAY_DISPLAY_ORDER, WEEKDAY_NAMES } from '@arna/business-logic'
import type { DayTimes, WeekDraft } from '@arna/services'
import { useState } from 'react'
import { Field } from './ui'

/** One person's work days and hours. Nothing to name or pick: just days and times. */
export function HoursFields({ value, onChange }: { value: WeekDraft; onChange(v: WeekDraft): void }) {
  const [split, setSplit] = useState(false)
  const showSplit = split || Object.keys(value.own).length > 0
  const set = (patch: Partial<WeekDraft>) => onChange({ ...value, ...patch })
  const toggle = (d: number) => set({ days: value.days.includes(d) ? value.days.filter((x) => x !== d) : [...value.days, d] })
  const times = (d: number): DayTimes => value.own[d] ?? { start: value.start, end: value.end }
  const setDay = (d: number, patch: Partial<DayTimes>) => set({ own: { ...value.own, [d]: { ...times(d), ...patch } } })

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Work days">
        {WEEKDAY_DISPLAY_ORDER.map((d) => (
          <label key={d} className={`cursor-pointer rounded-full border px-3 py-1 text-sm focus-within:outline-2 ${value.days.includes(d) ? 'border-brand bg-brand text-brand-on' : 'border-slate-300'}`}>
            <input type="checkbox" className="sr-only" checked={value.days.includes(d)} onChange={() => toggle(d)} aria-label={WEEKDAY_NAMES[d]} />
            {WEEKDAY_NAMES[d]!.slice(0, 3)}
          </label>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Starts" type="time" value={value.start} onChange={(e) => set({ start: e.target.value })} />
        <Field label="Ends" type="time" value={value.end} onChange={(e) => set({ end: e.target.value })} />
        <Field label="Unpaid break (min)" type="number" min={0} max={240} value={value.breakMinutes} onChange={(e) => set({ breakMinutes: e.target.value })} />
        <Field label="Late after (min)" type="number" min={0} max={60} value={value.graceMinutes} onChange={(e) => set({ graceMinutes: e.target.value })} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={showSplit} onChange={() => { setSplit(!showSplit); if (showSplit) set({ own: {} }) }} />
        Different hours on some days
      </label>
      {showSplit && (
        <div className="space-y-2">
          {WEEKDAY_DISPLAY_ORDER.filter((d) => value.days.includes(d)).map((d) => (
            <div key={d} className="grid max-w-md grid-cols-2 gap-3">
              <Field label={`${WEEKDAY_NAMES[d]} starts`} type="time" value={times(d).start} onChange={(e) => setDay(d, { start: e.target.value })} />
              <Field label={`${WEEKDAY_NAMES[d]} ends`} type="time" value={times(d).end} onChange={(e) => setDay(d, { end: e.target.value })} />
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-slate-500">Days not ticked are weekly offs.</p>
    </div>
  )
}
