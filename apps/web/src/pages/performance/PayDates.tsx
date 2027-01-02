import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addDays, istDate, payCycleText, payPeriodsAfterChange, payPeriodTitle } from '@arna/business-logic'
import { Button, Card, ErrorBanner, Loading } from '../../components/ui'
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

/** Settings: the day pay periods start on, and who is told about a change (0085). */
export function PayDates() {
  const { pay, employees } = useServices()
  const { session } = useSession()
  const qc = useQueryClient()
  const q = usePayPeriod()
  const settings = useQuery({ queryKey: ['pay-settings'], queryFn: () => pay.settings() })
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const [day, setDay] = useState<number | ''>('')
  const p = q.data
  const present = p ? p.next?.startDay ?? p.startDay : 1
  const chosen = day === '' ? present : day
  const preview = p ? payPeriodsAfterChange(chosen, p.end) : []
  const save = useMutation({
    mutationFn: () => pay.setCycle({ startDay: chosen, from: addDays(p!.end, 1) }),
    onSuccess: () => { setDay(''); void qc.invalidateQueries({ queryKey: ['pay-period'] }); void qc.invalidateQueries({ queryKey: ['salary'] }) },
  })
  const notice = useMutation({
    mutationFn: (v: { everyone: boolean; testPersonId: string | null }) => pay.setNotice(v),
    onSuccess: (x) => qc.setQueryData(['pay-settings'], x),
  })
  const failed = q.error ?? settings.error ?? save.error ?? notice.error
  const s = settings.data
  const staff = (people.data ?? []).filter((x) => x.role === 'employee' && x.isActive)
  const testName = staff.find((x) => x.id === s?.noticeTestPersonId)?.fullName
  return (
    <Card className="mt-4 max-w-2xl space-y-4 p-4">
      <h2 className="text-base font-semibold">Pay dates</h2>
      <ErrorBanner message={failed ? errorMessage(failed) : null} />
      {q.isPending && <Loading />}
      {p && (
        <>
          <p className="text-sm">The running pay period is <strong>{payPeriodTitle(p.start, p.end)}</strong>. Its dates never change.
            {p.next && <> From {dayTitle(p.next.from)}, pay runs from the <strong>{payCycleText(p.next.startDay)}</strong>.</>}</p>
          <label className="block text-sm font-medium text-slate-700"><span className="block">After that, pay runs from the</span>
            <select className={selectClass} value={chosen} onChange={(e) => { setDay(Number(e.target.value)); save.reset() }}>
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{payCycleText(d)}</option>)}
            </select>
          </label>
          {chosen !== present && preview[0] && (
            <p className="text-sm text-slate-700">The next period would be <strong>{payPeriodTitle(preview[0].start, preview[0].end)}</strong>
              {preview[1] ? <>, a short one paid for its share of a full salary, and then <strong>{payPeriodTitle(preview[1].start, preview[1].end)}</strong></> : null}.</p>
          )}
          <p className="text-sm text-slate-600">{s?.noticeEveryone ? 'Everyone is told when this changes.' : `Staff do not see the pay dates. ${testName ? `Only ${testName} is` : 'Nobody is'} told when this changes.`}</p>
          <div className="flex items-center gap-3">
            <Button disabled={save.isPending || chosen === present} onClick={() => save.mutate()}>Save pay dates</Button>
            {save.isSuccess && <span role="status" className="text-sm text-slate-600">Saved. {save.data.told === 0 ? 'Nobody was told.' : `${save.data.told} ${save.data.told === 1 ? 'person was' : 'people were'} told.`}</span>}
          </div>
          {session?.role === 'admin' && s && (
            <label className="block text-sm font-medium text-slate-700"><span className="block">Who is told about a change</span>
              <select className={selectClass} disabled={notice.isPending} value={s.noticeEveryone ? 'everyone' : s.noticeTestPersonId ?? ''}
                onChange={(e) => notice.mutate({ everyone: e.target.value === 'everyone', testPersonId: e.target.value === 'everyone' ? null : e.target.value || null })}>
                <option value="">Nobody</option>
                {staff.map((x) => <option key={x.id} value={x.id}>Only {x.fullName} (testing)</option>)}
                <option value="everyone">Everyone</option>
              </select>
            </label>
          )}
        </>
      )}
    </Card>
  )
}
