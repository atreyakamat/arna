import { useQuery } from '@tanstack/react-query'
import { formatHours, formatRupees, salaryDayLabel, type SalaryDay } from '@arna/business-logic'
import { adjustmentCounts, type SalaryLine } from '@arna/validation'
import { Badge, Button, Card, ErrorBanner, Loading } from '../../components/ui'
import { errorMessage } from '../../lib/errors'
import { useServices } from '../../lib/services'

const weekday = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
const dayName = (d: string) => weekday.format(new Date(`${d}T00:00:00Z`))
const signed = (paise: number) => (paise > 0 ? `+${formatRupees(paise)}` : formatRupees(paise))
const TONE: Partial<Record<SalaryDay['kind'], 'slate' | 'green' | 'red' | 'amber' | 'blue'>> = {
  worked: 'green', worked_off: 'green', absent: 'red', unpaid_leave: 'red', before_start: 'red', half_day: 'amber', paid_leave: 'blue',
}

/** One person's salary for a pay period, line by line: the start, each day, each incentive and signed penalty, and the total. */
export function SalaryDays({ line, start: month, end, onClose }: Readonly<{ line: SalaryLine; start: string; end: string; onClose: () => void }>) {
  const { pay } = useServices()
  const q = useQuery({
    queryKey: ['salary', month, 'days', line.employeeId],
    queryFn: async () => {
      const [days, adjustments] = await Promise.all([pay.salaryDays(line.employeeId, month), pay.listAdjustments({ from: month, to: end, employeeId: line.employeeId })])
      return { days, extras: adjustments.filter(adjustmentCounts).sort((a, b) => a.workDate.localeCompare(b.workDate)) }
    },
  })
  const monthly = line.basis === 'monthly'
  const start = monthly ? line.basePaise + line.deductionPaise : 0
  const days = q.data?.days ?? []
  const added = (q.data?.extras ?? []).map((a) => ({ a, change: a.kind === 'penalty' ? -a.amountPaise : a.amountPaise }))
  /** Pay after the first n lines (the days, then the incentives and penalties). */
  const changes = [...days.map((d) => d.changePaise), ...added.map((x) => x.change)]
  const after = (n: number) => changes.slice(0, n).reduce((t, c) => t + c, start)
  const oneDay = q.data?.days.at(-1)?.dayPaise ?? null
  return (
    <Card className="mt-4 space-y-3 p-4 print:hidden">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{line.fullName}: day by day</h2>
          <p className="text-sm text-slate-600">
            {line.basis === null ? 'No pay set, so nothing is worked out yet.'
              : monthly ? `${formatRupees(start)} for the pay period${line.rateChanges === 0 && oneDay !== null ? `, ÷ ${line.dayBasis} = ${formatRupees(oneDay)} a day` : ''}. Unpaid days take a day's pay off, half days half of it.`
                : 'Paid by the hour. Each day adds its hours × the rate.'}
          </p>
        </div>
        <Button variant="secondary" onClick={onClose}>Close</Button>
      </div>
      <ErrorBanner message={q.isError ? errorMessage(q.error) : null} />
      {q.isPending && <Loading />}
      {q.data && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" aria-label={`${line.fullName}, salary day by day`}>
            <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
              <tr>{['Day', 'What it was', 'Hours', 'Adds or takes', 'Pay so far'].map((h) => <th key={h} scope="col" className="px-3 py-2">{h}</th>)}</tr>
            </thead>
            <tbody>
              {monthly && <tr className="border-b border-slate-100"><td className="px-3 py-1.5" colSpan={3}>Monthly salary</td><td /><td className="px-3 py-1.5">{formatRupees(start)}</td></tr>}
              {days.map((d, i) => (
                <tr key={d.date} className="border-b border-slate-100">
                  <td className="px-3 py-1.5">{dayName(d.date)}</td>
                  <td className="px-3 py-1.5"><Badge tone={TONE[d.kind] ?? 'slate'}>{salaryDayLabel(d)}</Badge>{d.openSession && <span className="ml-2 text-xs text-amber-700">no check-out</span>}{d.autoOut && <span className="ml-2 text-xs text-slate-500">checked out automatically</span>}</td>
                  <td className="px-3 py-1.5">{d.workedMinutes > 0 ? formatHours(d.workedMinutes) : '–'}</td>
                  <td className="px-3 py-1.5">{d.changePaise === 0 ? '–' : signed(d.changePaise)}</td>
                  <td className="px-3 py-1.5">{d.kind === 'upcoming' ? '' : formatRupees(after(i + 1))}</td>
                </tr>
              ))}
              {added.map(({ a, change }, i) => (
                <tr key={a.id} className="border-b border-slate-100">
                  <td className="px-3 py-1.5">{dayName(a.workDate)}</td>
                  <td className="px-3 py-1.5" colSpan={2}>{a.kind === 'penalty' ? 'Penalty, signed' : 'Incentive'}: {a.reason}</td>
                  <td className="px-3 py-1.5">{signed(change)}</td>
                  <td className="px-3 py-1.5">{formatRupees(after(days.length + i + 1))}</td>
                </tr>
              ))}
              <tr className="font-semibold"><td className="px-3 py-2" colSpan={4}>Total</td><td className="px-3 py-2">{formatRupees(line.totalPaise)}</td></tr>
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
