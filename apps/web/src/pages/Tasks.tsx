import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { istDate } from '@arna/business-logic'
import { ASSIGNED_ITEM_KIND_LABEL, type AssignedItem, type AssignedItemKind } from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const KIND_HELP: Record<AssignedItemKind, string> = {
  task: 'A one-time job. Must be finished (or a reason given) before check-out.',
  follow_up: 'Something to chase or report back on. Must be finished (or a reason given) before check-out.',
  info: 'Something to read. The person taps "Got it"; it never blocks check-out.',
}
const KINDS: AssignedItemKind[] = ['task', 'follow_up', 'info']

function Give() {
  const { assigned, employees } = useServices()
  const qc = useQueryClient()
  const [kind, setKind] = useState<AssignedItemKind>('task')
  const [title, setTitle] = useState('')
  const [details, setDetails] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [required, setRequired] = useState(true)
  const [chosen, setChosen] = useState<string[]>([])
  const [sent, setSent] = useState<string | null>(null)
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const staff = useMemo(() => people.data?.filter((p) => p.role === 'employee' && p.isActive) ?? [], [people.data])
  const send = useMutation({
    mutationFn: () => assigned.create({ kind, title, details: details.trim() || null, assigneeIds: chosen, dueDate: dueDate || null, isRequired: kind === 'info' ? false : required }),
    onSuccess: (made) => {
      setSent(`${ASSIGNED_ITEM_KIND_LABEL[kind]} sent to ${made.length} ${made.length === 1 ? 'person' : 'people'}. They have been notified.`)
      setTitle(''); setDetails(''); setDueDate(''); setChosen([])
      void qc.invalidateQueries({ queryKey: ['assigned-items'] })
    },
  })
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))
  return (
    <Card className="mb-6 space-y-4 p-4">
      <h2 className="text-base font-semibold">Give something to people</h2>
      <div role="radiogroup" aria-label="What are you giving?" className="grid gap-2 sm:grid-cols-3">
        {KINDS.map((k) => (
          <label key={k} className={`cursor-pointer rounded-lg border p-3 text-sm ${kind === k ? 'border-brand bg-brand-soft' : 'border-slate-200 hover:bg-slate-50'}`}>
            <input type="radio" name="kind" className="sr-only" checked={kind === k} onChange={() => setKind(k)} />
            <span className="block font-medium">{ASSIGNED_ITEM_KIND_LABEL[k]}</span>
            <span className="block text-xs text-slate-600">{KIND_HELP[k]}</span>
          </label>
        ))}
      </div>
      <ErrorBanner message={send.isError ? errorMessage(send.error) : null} />
      <Field label="Title" value={title} maxLength={120} onChange={(e) => { setTitle(e.target.value); setSent(null) }} />
      <div className="text-sm">
        <label htmlFor="task-details" className="font-medium text-slate-700">Details (optional)</label>
        <textarea id="task-details" rows={3} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)}
          className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft" />
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <Field label="Due date (optional)" type="date" min={istDate()} value={dueDate} onChange={(e) => setDueDate(e.target.value)}
          hint="Open items due today or earlier (or with no date) must be dealt with before check-out." />
        {kind !== 'info' && (
          <label className="flex items-center gap-2 pb-6 text-sm"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Required (blocks check-out)</label>
        )}
      </div>
      <fieldset>
        <legend className="mb-1 flex flex-wrap items-center gap-3 text-sm font-medium text-slate-700">
          Who? <span className="text-xs font-normal text-slate-500">{chosen.length} chosen</span>
          <button type="button" className="text-xs text-brand underline" onClick={() => setChosen(staff.map((p) => p.id))}>Everyone</button>
          <button type="button" className="text-xs text-brand underline" onClick={() => setChosen([])}>Nobody</button>
        </legend>
        {people.isPending && <Loading />}
        {people.isSuccess && staff.length === 0 && <p className="text-sm text-slate-500">No active employees yet.</p>}
        <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {staff.map((p) => (
            <label key={p.id} className="flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-slate-50">
              <input type="checkbox" checked={chosen.includes(p.id)} onChange={() => toggle(p.id)} /> {p.fullName}
            </label>
          ))}
        </div>
      </fieldset>
      {sent && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{sent}</p>}
      <Button disabled={send.isPending || title.trim().length === 0 || chosen.length === 0} onClick={() => send.mutate()}>
        {chosen.length > 1 ? `Send to ${chosen.length} people` : 'Send'}
      </Button>
    </Card>
  )
}

const statusTone = { open: 'amber', done: 'green', cancelled: 'slate' } as const

function Track() {
  const { assigned } = useServices()
  const qc = useQueryClient()
  const [filter, setFilter] = useState<'open' | 'done' | 'cancelled' | 'all'>('open')
  const [confirming, setConfirming] = useState<string | null>(null)
  const today = istDate()
  const list = useQuery({ queryKey: ['assigned-items'], queryFn: () => assigned.list() })
  const cancel = useMutation({
    mutationFn: (id: string) => assigned.cancel(id),
    onSuccess: () => { setConfirming(null); return qc.invalidateQueries({ queryKey: ['assigned-items'] }) },
  })
  const rows = (list.data ?? []).filter((x) => filter === 'all' || x.status === filter)
  const counts = (s: AssignedItem['status']) => (list.data ?? []).filter((x) => x.status === s).length
  const tabs = [['open', `Open (${counts('open')})`], ['done', `Done (${counts('done')})`], ['cancelled', 'Cancelled'], ['all', 'All']] as const
  return (
    <section aria-label="Tracking">
      <h2 className="mb-2 text-base font-semibold">Who has what</h2>
      <div role="tablist" aria-label="Filter" className="mb-3 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <Button key={k} role="tab" aria-selected={filter === k} variant={filter === k ? 'primary' : 'secondary'} onClick={() => setFilter(k)}>{label}</Button>
        ))}
      </div>
      <ErrorBanner message={list.isError ? errorMessage(list.error) : cancel.isError ? errorMessage(cancel.error) : null} />
      {list.isPending && <Loading />}
      {list.isSuccess && rows.length === 0 && <Empty title="Nothing here" hint={filter === 'open' ? 'Everything that was given out has been dealt with.' : undefined} />}
      <div className="space-y-2">
        {rows.map((x) => {
          const overdue = x.status === 'open' && x.dueDate !== null && x.dueDate < today
          return (
            <Card key={x.id} className="p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">
                    {x.title} <Badge>{ASSIGNED_ITEM_KIND_LABEL[x.kind]}</Badge>{' '}
                    <Badge tone={statusTone[x.status]}>{x.status}</Badge>{' '}
                    {x.isRequired && x.status === 'open' && <Badge tone="red">Required</Badge>}{' '}
                    {overdue && <Badge tone="red">Overdue</Badge>}
                  </p>
                  <p className="text-sm text-slate-600">
                    For {x.assigneeName ?? 'employee'}{x.dueDate ? ` · due ${x.dueDate}` : ''} · given by {x.assignedByName ?? 'management'}
                  </p>
                  {x.details && <p className="text-xs text-slate-500">{x.details}</p>}
                  {x.status === 'done' && (
                    <p className="text-sm text-slate-700">
                      {x.kind === 'info' ? 'Read' : 'Finished'} {x.completedAt ? fmt.format(new Date(x.completedAt)) : ''}{x.completedNote ? ` · “${x.completedNote}”` : ''}
                    </p>
                  )}
                </div>
                {x.status === 'open' && (
                  confirming === x.id ? (
                    <span className="flex items-center gap-2 text-sm">Take it back?
                      <Button variant="danger" disabled={cancel.isPending} onClick={() => cancel.mutate(x.id)}>Yes, cancel it</Button>
                      <Button variant="secondary" onClick={() => setConfirming(null)}>No</Button>
                    </span>
                  ) : <Button variant="secondary" onClick={() => setConfirming(x.id)}>Cancel</Button>
                )}
              </div>
            </Card>
          )
        })}
      </div>
    </section>
  )
}

export default function Tasks() {
  return (
    <>
      <PageHeader title="Tasks, follow-ups and information" />
      <p className="mb-4 max-w-2xl text-sm text-slate-600">One-time things for people. They get a notification on their phone, see it in Today, and finish it there. Repeating duties live under Checklists.</p>
      <Give />
      <Track />
    </>
  )
}
