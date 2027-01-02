import { formatDateShort } from '@arna/business-logic'
import { useQuery } from '@tanstack/react-query'
import { TASK_LOG_KIND_LABEL, taskLogCsv, tickedText } from '@arna/validation'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { Button, Card, Empty, ErrorBanner, Loading } from './ui'

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

/** Every task in the range with the time it was ticked, one block per person. */
export function TaskTimes({ from, to }: Readonly<{ from: string; to: string }>) {
  const { reports } = useServices()
  const q = useQuery({ queryKey: ['report-task-times', from, to], queryFn: () => reports.taskLog(from, to) })
  const rows = q.data ?? []
  const people = [...new Set(rows.map((r) => r.employeeId))]
  return (
    <section aria-label="Task times" className="mt-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-slate-900">Task times</h3>
        {rows.length > 0 && (
          <Button variant="secondary" className="print:hidden" onClick={() => download(`task-times-${from}-to-${to}.csv`, taskLogCsv(rows))}>Download spreadsheet</Button>
        )}
      </div>
      {q.isPending && <Loading />}
      {q.isError && <ErrorBanner message={errorMessage(q.error)} />}
      {q.isSuccess && rows.length === 0 && <Empty title="No tasks in this period" />}
      {people.map((id) => {
        const mine = rows.filter((r) => r.employeeId === id)
        return (
          <Card key={id} className="mb-3 overflow-x-auto p-0 print:border-0 print:shadow-none">
            <details open={from === to}>
              <summary className="cursor-pointer px-3 py-2 font-medium text-slate-900">{mine[0]!.fullName}: {mine.filter((r) => r.completedAt).length} of {mine.length} done</summary>
              <table className="w-full text-left text-sm">
                <thead className="border-y border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
                  <tr>{[...(from === to ? [] : ['Date']), 'Task', 'Type', 'Ticked at'].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {mine.map((r) => (
                    <tr key={r.id} className="break-inside-avoid border-b border-slate-100 last:border-0">
                      {from !== to && <td className="whitespace-nowrap px-3 py-2">{formatDateShort(r.date)}</td>}
                      <td className="px-3 py-2">{r.title}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-500">{TASK_LOG_KIND_LABEL[r.kind]}</td>
                      <td className={`whitespace-nowrap px-3 py-2 ${r.completedAt ? '' : 'text-red-700'}`}>{tickedText(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </Card>
        )
      })}
    </section>
  )
}
