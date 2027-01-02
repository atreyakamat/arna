import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addDays, istDate, payCycleText, payPeriodFromNow, payPeriodsAfterChange, payPeriodTitle } from '@arna/business-logic'
import type { PayPeriod, PaySettings } from '@arna/validation'
import { Button, Card, ErrorBanner, Field, Loading } from '../../components/ui'
import { errorMessage } from '../../lib/errors'
import { useServices } from '../../lib/services'
import { useSession } from '../../lib/session'

const selectClass = 'mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm'
const dayTitle = (d: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${d}T00:00:00Z`))

/** The pay period a day is in; the running one while no day is chosen. */
export function usePayPeriod(date?: string) {
  const { pay } = useServices()
  return useQuery({ queryKey: ['pay-period', date ?? 'now'], queryFn: () => pay.period(date) })
}

/** Steps through pay periods, whatever their dates are. `date` is any day of the one shown; none means the running one. */
export function PeriodPicker({ date, onChange }: Readonly<{ date: string | undefined; onChange: (d: string) => void }>) {
  const today = istDate()
  const p = usePayPeriod(date).data
  return (
    <div>
      <span id="pay-period-label" className="block text-sm font-medium text-slate-700">Pay period</span>
      <div role="group" aria-labelledby="pay-period-label" className="mt-1 flex items-center gap-2">
        <Button variant="secondary" aria-label="Earlier pay period" disabled={!p} onClick={() => onChange(addDays(p!.start, -1))}>‹</Button>
        <span className="min-w-56 text-center text-sm font-medium" aria-live="polite">{p ? payPeriodTitle(p.start, p.end) : '…'}</span>
        <Button variant="secondary" aria-label="Later pay period" disabled={!p || p.end >= today} onClick={() => onChange(addDays(p!.end, 1))}>›</Button>
      </div>
    </div>
  )
}

/** Settings: the day pay periods start on, and who is told about a change (0085). Only the Admin changes them; a Super User sees them. */
export function PayDates() {
  const { pay, employees } = useServices()
  const { session } = useSession()
  const isAdmin = session?.role === 'admin'
  const q = usePayPeriod()
  const settings = useQuery({ queryKey: ['pay-settings'], queryFn: () => pay.settings() })
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list(), enabled: isAdmin })
  const p = q.data
  const failed = q.error ?? settings.error
  return (
    <Card className="mt-4 max-w-2xl space-y-4 p-4">
      <h2 className="text-base font-semibold">Pay dates</h2>
      <ErrorBanner message={failed ? errorMessage(failed) : null} />
      {q.isPending && <Loading />}
      {p && (
        <p className="text-sm">Pay runs from the <strong>{payCycleText(p.startDay)}</strong>. The running pay period is <strong>{payPeriodTitle(p.start, p.end)}</strong>.
          {p.next && <> From {dayTitle(p.next.from)}, pay runs from the <strong>{payCycleText(p.next.startDay)}</strong>.</>}</p>
      )}
      {!isAdmin && <p className="text-sm text-slate-600">Only the Admin can change the pay dates.</p>}
      {isAdmin && p && settings.data && <ChangeDates period={p} settings={settings.data} staff={(people.data ?? []).filter((x) => x.role === 'employee' && x.isActive)} />}
    </Card>
  )
}

function ChangeDates({ period: p, settings: s, staff }: Readonly<{ period: PayPeriod; settings: PaySettings; staff: readonly { id: string; fullName: string }[] }>) {
  const { pay } = useServices()
  const qc = useQueryClient()
  const [typed, setTyped] = useState('')
  const [when, setWhen] = useState<'now' | 'next'>('now')
  const day = /^\d{1,2}$/.test(typed.trim()) ? Number(typed) : 0
  const valid = day >= 1 && day <= 31
  const same = when === 'now' ? day === p.startDay : day === (p.next?.startDay ?? p.startDay)
  const now = valid ? payPeriodFromNow(day, istDate()) : null
  const [next, after] = valid ? payPeriodsAfterChange(day, p.end) : []
  const save = useMutation({
    mutationFn: () => pay.setCycle({ startDay: day, from: when === 'now' ? now!.start : addDays(p.end, 1) }),
    onSuccess: () => { setTyped(''); void qc.invalidateQueries({ queryKey: ['pay-period'] }); void qc.invalidateQueries({ queryKey: ['salary'] }) },
  })
  const notice = useMutation({
    mutationFn: (v: { everyone: boolean; testPersonId: string | null }) => pay.setNotice(v),
    onSuccess: (x) => qc.setQueryData(['pay-settings'], x),
  })
  const failed = save.error ?? notice.error
  const testName = staff.find((x) => x.id === s.noticeTestPersonId)?.fullName
  const told = s.noticeEveryone ? 'Everyone is told when this changes.' : `Staff do not see the pay dates. ${testName ? `Only ${testName} is` : 'Nobody is'} told when this changes.`
  return (
    <>
      <ErrorBanner message={failed ? errorMessage(failed) : null} />
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid && !same) save.mutate() }}>
        <Field label="Pay starts on day" inputMode="numeric" maxLength={2} placeholder={String(p.startDay)} value={typed}
          error={typed.trim() !== '' && !valid ? 'Enter a day from 1 to 31' : undefined}
          hint="For example 15: pay then runs from the 15th of every month to the 14th of the next."
          onChange={(e) => { setTyped(e.target.value); save.reset() }} />
        <label className="block text-sm font-medium text-slate-700"><span className="block">Start</span>
          <select className={selectClass} value={when} onChange={(e) => { setWhen(e.target.value as 'now' | 'next'); save.reset() }}>
            <option value="now">Now, with the running pay period</option>
            <option value="next">With the next pay period, from {dayTitle(addDays(p.end, 1))}</option>
          </select>
        </label>
        {valid && same && <p className="text-sm text-slate-700">Pay already starts on day {day}.</p>}
        {!same && when === 'now' && now && (
          <p className="text-sm text-slate-700">Pay would run from <strong>{payPeriodTitle(now.start, now.end)}</strong>, and then from the {payCycleText(day)} every month. The period before it ends on {dayTitle(addDays(now.start, -1))}.</p>
        )}
        {!same && when === 'next' && next && (
          <p className="text-sm text-slate-700">The next period would be <strong>{payPeriodTitle(next.start, next.end)}</strong>
            {after ? <>, a short one paid for its share of a full salary, and then <strong>{payPeriodTitle(after.start, after.end)}</strong></> : null}.</p>
        )}
        <p className="text-sm text-slate-600">{told}</p>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={save.isPending || !valid || same}>Save pay dates</Button>
          {save.isSuccess && <span role="status" className="text-sm text-slate-600">Saved. {save.data.told === 0 ? 'Nobody was told.' : `${save.data.told} ${save.data.told === 1 ? 'person was' : 'people were'} told.`}</span>}
        </div>
      </form>
      <label className="block text-sm font-medium text-slate-700"><span className="block">Who is told about a change</span>
        <select className={selectClass} disabled={notice.isPending} value={s.noticeEveryone ? 'everyone' : s.noticeTestPersonId ?? ''}
          onChange={(e) => notice.mutate({ everyone: e.target.value === 'everyone', testPersonId: e.target.value === 'everyone' ? null : e.target.value || null })}>
          <option value="">Nobody</option>
          {staff.map((x) => <option key={x.id} value={x.id}>Only {x.fullName} (testing)</option>)}
          <option value="everyone">Everyone</option>
        </select>
      </label>
    </>
  )
}
