import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { describeTaskRule } from '@arna/services'
import type { OwnTaskRequest } from '@arna/validation'
import { Badge, Button, Card, ErrorBanner } from './ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })

function Row({ r }: Readonly<{ r: OwnTaskRequest }>) {
  const { checklists } = useServices()
  const qc = useQueryClient()
  const [saying, setSaying] = useState(false)
  const [note, setNote] = useState('')
  const decide = useMutation({
    mutationFn: (approve: boolean) => checklists.decideOwnTask({ id: r.id, approve, note: approve ? null : note }),
    // also after a failure: another manager may have decided it, or only the answer was lost
    onSettled: () => Promise.all(['own-task-requests', 'checklist-items', 'checklist-assignments', 'checklist-changes', 'checklist-day', 'dashboard']
      .map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  })
  return (
    <li className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words font-medium text-slate-900">{r.title} <Badge tone="blue">{r.recurrence.kind === 'daily' ? 'Daily' : describeTaskRule(r.recurrence)}</Badge></p>
          {r.instructions && <p className="break-words text-sm text-slate-600">{r.instructions}</p>}
          <p className="text-xs text-slate-500">{r.employeeName ?? 'Employee'} · {fmt.format(new Date(r.createdAt))}</p>
        </div>
        {!saying && (
          <div className="flex gap-2">
            <Button disabled={decide.isPending} aria-label={`Approve ${r.title}`} onClick={() => decide.mutate(true)}>Approve</Button>
            <Button variant="secondary" disabled={decide.isPending} aria-label={`Say no to ${r.title}`} onClick={() => setSaying(true)}>Say no…</Button>
          </div>
        )}
      </div>
      {saying && (
        <div className="mt-3 space-y-2">
          <label htmlFor={`why-${r.id}`} className="text-sm font-medium text-slate-700">Why not? (the person sees this)</label>
          <textarea id={`why-${r.id}`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
            className="block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm" />
          <div className="flex gap-2">
            <Button variant="danger" disabled={decide.isPending || note.trim().length < 3} onClick={() => decide.mutate(false)}>Say no</Button>
            <Button variant="secondary" onClick={() => setSaying(false)}>Back</Button>
          </div>
        </div>
      )}
      <ErrorBanner message={decide.isError ? errorMessage(decide.error) : null} />
    </li>
  )
}

/** Tasks staff want on their own checklist (0083). Nothing shows when none wait. With `employeeId`, only that person's. */
export function OwnTaskRequests({ employeeId }: Readonly<{ employeeId?: string }>) {
  const { checklists } = useServices()
  const q = useQuery({ queryKey: ['own-task-requests'], queryFn: () => checklists.listOwnTaskRequests({ status: 'pending' }) })
  const rows = (q.data ?? []).filter((r) => !employeeId || r.employeeId === employeeId)
  if (q.isError) return <ErrorBanner message={errorMessage(q.error)} />
  if (rows.length === 0) return null
  return (
    <Card className="mb-4 p-0">
      <section aria-label="Tasks from staff to approve">
        <div className="border-b border-slate-200 px-4 py-3">
          <h2 className="font-medium">Tasks from staff to approve ({rows.length})</h2>
          <p className="text-sm text-slate-500">An approved task goes on the person&apos;s checklist. You can edit or delete it there afterwards.</p>
        </div>
        <ul className="divide-y divide-slate-100">{rows.map((r) => <Row key={r.id} r={r} />)}</ul>
      </section>
    </Card>
  )
}
