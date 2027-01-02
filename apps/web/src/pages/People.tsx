import { Link, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { formatDateShort, istDate, SCORECARD_COLOUR_LABEL, SCORECARD_LABEL, SCORECARD_MEASURES, scorecardCount, type ScorecardColour, type ScorecardMeasure, type ScorecardNumber, type ScorecardVerdict } from '@arna/business-logic'
import { loadScorecard } from '@arna/services'
import { Avatar } from '../components/Avatar'
import { Badge, Card, Empty, ErrorBanner, Field, Loading, PageHeader, Th } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const COLUMN_HELP: Record<ScorecardMeasure, string> = {
  attendance: 'Working days they came in', onTime: 'Days they were not late', tasks: 'Finished by the deadline', checklist: 'Daily items ticked on time', hours: 'Worked, out of their shift',
}
const COLOUR_TONE: Record<ScorecardColour, 'green' | 'amber' | 'red' | 'slate'> = { green: 'green', amber: 'amber', red: 'red', none: 'slate' }
const VERDICT_CLASS: Record<ScorecardVerdict, string> = { good: 'text-green-800', between: 'text-amber-800', watch: 'text-red-700' }

/** One number with the count it is made of. Its colour always comes with words: the reasons beside the name say the same. */
function Figure({ n, text }: Readonly<{ n: ScorecardNumber; text: string }>) {
  return (
    <>
      <span data-stat className={`text-base font-semibold ${n.verdict ? VERDICT_CLASS[n.verdict] : 'text-slate-500'}`}>{n.percent === null ? '–' : `${n.percent}%`}</span>
      <span className="block whitespace-nowrap text-xs text-slate-500">{text}</span>
    </>
  )
}

/** People: everyone's month on one screen. Five plain numbers each, and a colour that says who to talk to. */
export default function People() {
  const services = useServices()
  const [params, setParams] = useSearchParams()
  const thisMonth = istDate().slice(0, 7)
  const asked = params.get('month')
  const month = asked && /^\d{4}-\d{2}$/.test(asked) && asked <= thisMonth ? asked : thisMonth
  const q = useQuery({ queryKey: ['scorecard', month], queryFn: () => loadScorecard(services, { month }) })
  const rows = q.data?.rows ?? []
  const count = (c: ScorecardColour) => rows.filter((r) => r.card.colour === c).length

  return (
    <>
      <PageHeader
        title="People"
        description="How each person is doing this month. Choose a name to see the whole month."
        actions={<div className="w-44"><Field label="Month" type="month" max={thisMonth} value={month} onChange={(e) => {
          const next = new URLSearchParams(params)
          if (e.target.value && e.target.value !== thisMonth) next.set('month', e.target.value); else next.delete('month')
          setParams(next, { replace: true })
        }} /></div>}
      />
      <ErrorBanner message={q.isError ? errorMessage(q.error) : null} />
      {q.isPending && <Loading />}
      {q.isSuccess && rows.length === 0 && <Empty title="No employees yet" hint="People appear here once they are added." />}
      <p className="mb-4 text-sm text-slate-600">
        More detail: <Link className="underline" to="/performance?tab=hours">Hours by day</Link> · <Link className="underline" to="/performance">All the numbers</Link> · <Link className="underline" to="/insights">Attendance trends</Link>
      </p>
      {rows.length > 0 && (
        <>
          <p className="mb-3 flex flex-wrap items-center gap-2 text-sm text-slate-600">
            {(['red', 'amber', 'green'] as const).filter((c) => count(c) > 0).map((c) => <Badge key={c} tone={COLOUR_TONE[c]}>{SCORECARD_COLOUR_LABEL[c]}: {count(c)}</Badge>)}
            <span>{formatDateShort(q.data!.month)} to {formatDateShort(q.data!.upto)}</span>
          </p>
          <Card className="overflow-x-auto p-0">
            <table className="stack-phone w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
                <tr><th scope="col" className="px-4 py-2">Person</th>{SCORECARD_MEASURES.map((m) => <Th key={m} label={SCORECARD_LABEL[m]} help={COLUMN_HELP[m]} />)}</tr>
              </thead>
              <tbody>
                {rows.map(({ employeeId, fullName, card }) => (
                  <tr key={employeeId} className="border-b border-slate-100 align-top last:border-0">
                    <td className="px-4 py-3">
                      <div className="flex items-start gap-3">
                        <Avatar name={fullName} seed={employeeId} />
                        <div>
                          <span className="flex flex-wrap items-center gap-2">
                            <Link to={`/employees/${employeeId}/summary${month === thisMonth ? '' : `?month=${month}`}`} className="font-medium underline decoration-slate-300 underline-offset-2 hover:decoration-slate-900">{fullName}</Link>
                            <Badge tone={COLOUR_TONE[card.colour]}>{SCORECARD_COLOUR_LABEL[card.colour]}</Badge>
                            {card.flexible && <Badge tone="blue">Flexible hours</Badge>}
                          </span>
                          {card.reasons.map((r) => <span key={r} className="mt-0.5 block text-xs text-slate-600">{r}</span>)}
                          {card.openDays > 0 && <span className="mt-0.5 block text-xs text-slate-500">{card.openDays} {card.openDays === 1 ? 'day' : 'days'} never checked out, left out of the hours</span>}
                        </div>
                      </div>
                    </td>
                    {SCORECARD_MEASURES.map((m) => <td key={m} data-label={SCORECARD_LABEL[m]} className="px-3 py-3"><Figure n={card.numbers[m]} text={scorecardCount(m, card.numbers[m], card.flexible)} /></td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <p className="mt-3 max-w-3xl text-xs text-slate-500">
            Approved leave and weekly offs never count against anyone. A public holiday is an ordinary working day unless they took leave. Today&apos;s checklist and hours count from tomorrow. Checklist shows when items were ticked, not when the work was done: a whole list ticked at once still counts as on time.
          </p>
        </>
      )}
    </>
  )
}
