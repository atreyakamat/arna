import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { addDays, formatHours, istDate, minutesSoFar, toCsv, type DayHours } from '@arna/business-logic'
import { LEAVE_TYPE_LABEL } from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, Th } from '../../components/ui'
import { downloadCsv } from '../../lib/download'
import { errorMessage } from '../../lib/errors'
import { useServices } from '../../lib/services'

const clock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })
const longDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const time = (at: string | null) => (at ? clock.format(new Date(at)) : '–')

/** What to know about someone's hours that day, in a few words. */
function noteOf(d: DayHours, today: string): { text: string; tone: 'slate' | 'green' | 'red' | 'amber' | 'blue' } | null {
  if (d.openSession) return d.date === today ? { text: 'Still in', tone: 'green' } : { text: 'Never checked out: not counted', tone: 'red' }
  if (d.autoOut) return { text: 'Checked out automatically', tone: 'amber' }
  if (d.firstIn) return d.kind === 'working' ? null : { text: 'Worked on a day off', tone: 'blue' }
  if (d.kind === 'leave') return { text: `${LEAVE_TYPE_LABEL[d.leaveType ?? 'casual']}${d.leavePaid === false ? ' (unpaid)' : ''}`, tone: 'blue' }
  if (d.kind !== 'working') return { text: 'Day off', tone: 'slate' }
  if (d.date > today) return null
  return d.date === today ? { text: 'Not in yet', tone: 'slate' } : { text: 'Absent', tone: 'red' }
}

/** Everyone's hours on one day, whatever their shift. One request, so any screen can use the same numbers. */
export function Hours() {
  const { reports } = useServices()
  const today = istDate()
  const [day, setDay] = useState(today)
  const q = useQuery({ queryKey: ['team-hours', day], queryFn: () => reports.teamHours(day, day), refetchInterval: day === today ? 60_000 : false })
  const rows = q.data ?? []
  const read = q.dataUpdatedAt
  const total = rows.reduce((t, d) => t + minutesSoFar(d, today, read), 0)
  const exportCsv = () => downloadCsv(`arna-hours-${day}.csv`, toCsv([
    ['Name', 'In', 'Out', 'Hours', 'Note'],
    ...rows.map((d) => [d.fullName, d.firstIn ? time(d.firstIn) : '', d.openSession || !d.lastOut ? '' : time(d.lastOut), (minutesSoFar(d, today, read) / 60).toFixed(2), noteOf(d, today)?.text ?? '']),
  ]))
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Button variant="secondary" onClick={() => setDay(addDays(day, -1))}>Previous day</Button>
        <div className="w-48"><Field label="Day" type="date" max={today} value={day} onChange={(e) => e.target.value && e.target.value <= today && setDay(e.target.value)} /></div>
        <Button variant="secondary" disabled={day >= today} onClick={() => setDay(addDays(day, 1))}>Next day</Button>
        <Button variant="secondary" disabled={rows.length === 0} onClick={exportCsv}>Download CSV</Button>
      </div>
      <ErrorBanner message={q.isError ? errorMessage(q.error) : null} />
      {q.isPending && <Loading />}
      {q.isSuccess && rows.length === 0 && <Empty title="Nobody here" hint="Active employees appear here." />}
      {rows.length > 0 && (
        <>
          <h2 className="mb-2 text-lg font-semibold">{longDay.format(new Date(`${day}T00:00:00Z`))}: {formatHours(total)} in all</h2>
          <Card className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
                <tr><Th label="Employee" /><Th label="In" help="First check-in" /><Th label="Out" help="Last check-out" /><Th label="Hours" help="Time at work" /><Th label="" /></tr>
              </thead>
              <tbody>
                {rows.map((d) => {
                  const note = noteOf(d, today)
                  const minutes = minutesSoFar(d, today, read)
                  return (
                    <tr key={d.employeeId} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 font-medium">{d.fullName}</td>
                      <td className="px-3 py-2">{time(d.firstIn)}</td>
                      <td className="px-3 py-2">{d.openSession ? '–' : time(d.lastOut)}</td>
                      <td className="px-3 py-2 font-semibold">{d.firstIn ? formatHours(minutes) : '–'}</td>
                      <td className="px-3 py-2">{note && <Badge tone={note.tone}>{note.text}</Badge>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </Card>
          <p className="mt-2 text-xs text-slate-500">
            Hours are the time between check-in and check-out, all sessions added, whatever the shift. When someone forgets to check out, the day counts to the end
            of their shift, or to the last task they ticked in the two hours after it. People with flexible hours have no shift to close against, so a forgotten check-out
            counts 0 until you correct it under Attendance.
          </p>
        </>
      )}
    </>
  )
}
