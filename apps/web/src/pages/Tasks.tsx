import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { istDate } from '@arna/business-logic'
import { ASSIGNED_ITEM_KIND_LABEL, ASSIGNED_ITEM_STATUS_LABEL, isItemActive, isItemUnfinished, type AssignedItem, type AssignedItemKind } from '@arna/validation'
import { Avatar } from '../components/Avatar'
import { FollowUpPanel } from '../components/FollowUpPanel'
import { TaskChat } from '../components/TaskChat'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const KIND_HELP: Record<AssignedItemKind, string> = {
  task: 'A one-time job. If required, it must be finished (or a reason given) before check-out on the day it is due.',
  follow_up: 'Something to chase or report back on. Same rules as a task.',
  info: 'Something to read. The person taps "Got it"; it never blocks check-out.',
}
const KINDS: AssignedItemKind[] = ['task', 'follow_up', 'info']
function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

function Give() {
  const { assigned, employees } = useServices()
  const qc = useQueryClient()
  const [kind, setKind] = useState<AssignedItemKind>('task')
  const [title, setTitle] = useState('')
  const [details, setDetails] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [required, setRequired] = useState(true)
  const [priority, setPriority] = useState<'normal' | 'high'>('normal')
  const [approval, setApproval] = useState(false)
  const [chosen, setChosen] = useState<string[]>([])
  const [sent, setSent] = useState<string | null>(null)
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const staff = useMemo(() => people.data?.filter((p) => p.role === 'employee' && p.isActive) ?? [], [people.data])
  const send = useMutation({
    mutationFn: () => assigned.create({ kind, title, details: details.trim() || null, assigneeIds: chosen, dueDate: dueDate || null, isRequired: kind === 'info' ? false : required, priority, requiresApproval: kind !== 'info' && approval }),
    onSuccess: (made) => {
      setSent(`${ASSIGNED_ITEM_KIND_LABEL[kind]} sent to ${made.length} ${made.length === 1 ? 'person' : 'people'}. They have been notified.`)
      setTitle(''); setDetails(''); setDueDate(''); setChosen([]); setPriority('normal'); setApproval(false)
      void qc.invalidateQueries({ queryKey: ['assigned-items'] })
    },
  })
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))
  return (
    <Card className="mb-8 space-y-6 p-5 sm:p-6">
      <h2 className="text-base font-semibold">Give something to people</h2>
      <div role="radiogroup" aria-label="What are you giving?" className="grid gap-3 sm:grid-cols-3">
        {KINDS.map((k) => (
          <label key={k} className={`cursor-pointer rounded-xl border p-4 text-sm ${kind === k ? 'border-brand bg-brand-soft' : 'border-slate-200 hover:bg-slate-50'}`}>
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
      <div className="grid gap-6 md:grid-cols-2">
        <div>
          <p className="mb-2 text-sm font-medium text-slate-700">Deadline (optional)</p>
          <div className="mb-3 flex flex-wrap gap-2">
            {[['Today', 0], ['Tomorrow', 1], ['In 3 days', 3], ['In a week', 7]].map(([label, n]) => {
              const d = addDays(istDate(), n as number)
              return <Button key={label as string} type="button" variant={dueDate === d ? 'primary' : 'secondary'} onClick={() => setDueDate(dueDate === d ? '' : d)}>{label}</Button>
            })}
          </div>
          <Field label="Or pick a date" type="date" min={istDate()} value={dueDate} onChange={(e) => setDueDate(e.target.value)}
            hint="A required item stops check-out only on the day it is due (or the day it is given, with no date). After that it carries forward as not done." />
        </div>
        <div className="space-y-4">
          <div role="radiogroup" aria-label="How important?">
            <p className="mb-2 text-sm font-medium text-slate-700">How important?</p>
            <div className="flex gap-2">
              {(['normal', 'high'] as const).map((v) => (
                <label key={v} className={`flex-1 cursor-pointer rounded-xl border px-4 py-3 text-center text-sm font-medium ${priority === v ? (v === 'high' ? 'border-red-500 bg-red-50 text-red-800' : 'border-brand bg-brand-soft') : 'border-slate-200 hover:bg-slate-50'}`}>
                  <input type="radio" name="priority" className="sr-only" checked={priority === v} onChange={() => setPriority(v)} />
                  {v === 'high' ? 'Urgent' : 'Normal'}
                </label>
              ))}
            </div>
          </div>
          {kind !== 'info' && (
            <label className="flex items-center gap-3 rounded-xl border border-slate-200 px-4 py-3 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={required} onChange={(e) => setRequired(e.target.checked)} />
              <span><span className="font-medium">Required</span><span className="block text-xs text-slate-500">Blocks check-out until done or a reason is given</span></span>
            </label>
          )}
          {kind !== 'info' && (
            <label className="flex items-center gap-3 rounded-xl border border-slate-200 px-4 py-3 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={approval} onChange={(e) => setApproval(e.target.checked)} />
              <span><span className="font-medium">Needs my approval</span><span className="block text-xs text-slate-500">When they finish, you approve it or ask for changes</span></span>
            </label>
          )}
        </div>
      </div>
      <fieldset>
        <legend className="mb-1 flex flex-wrap items-center gap-3 text-sm font-medium text-slate-700">
          Who? <span className="text-xs font-normal text-slate-500">{chosen.length} chosen</span>
          <button type="button" className="text-xs text-brand-ink underline" onClick={() => setChosen(staff.map((p) => p.id))}>Everyone</button>
          <button type="button" className="text-xs text-brand-ink underline" onClick={() => setChosen([])}>Nobody</button>
        </legend>
        {people.isPending && <Loading />}
        {people.isSuccess && staff.length === 0 && <p className="text-sm text-slate-500">No active employees yet.</p>}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {staff.map((p) => (
            <label key={p.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm ${chosen.includes(p.id) ? 'border-brand bg-brand-soft' : 'border-slate-200 hover:bg-slate-50'}`}>
              <input type="checkbox" className="h-4 w-4" checked={chosen.includes(p.id)} onChange={() => toggle(p.id)} />
              <Avatar name={p.fullName} seed={p.id} size={28} /> {p.fullName}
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

const statusTone: Record<AssignedItem['status'], 'amber' | 'green' | 'slate' | 'blue' | 'red'> = {
  open: 'amber', accepted: 'blue', in_progress: 'blue', submitted: 'amber', changes_requested: 'red', done: 'green', cancelled: 'slate',
}
type TrackFilter = 'approval' | 'open' | 'done' | 'cancelled' | 'all'
const inFilter = (f: TrackFilter, x: AssignedItem) =>
  f === 'all' || (f === 'approval' ? x.status === 'submitted' : f === 'open' ? isItemActive(x.status) : x.status === f)

function History({ itemId }: { itemId: string }) {
  const { assigned } = useServices()
  const q = useQuery({ queryKey: ['assigned-history', itemId], queryFn: () => assigned.history(itemId) })
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorBanner message={errorMessage(q.error)} />
  return (
    <ol className="mt-3 space-y-1 border-l-2 border-slate-200 pl-3 text-xs text-slate-600">
      {q.data.map((e) => (
        <li key={e.id}>
          <span className="font-medium text-slate-800">{ASSIGNED_ITEM_STATUS_LABEL[e.toStatus]}</span>
          {' · '}{fmt.format(new Date(e.at))}{e.actorName ? ` · ${e.actorName}` : ''}{e.note ? ` · “${e.note}”` : ''}
        </li>
      ))}
    </ol>
  )
}

function Track() {
  const { assigned } = useServices()
  const qc = useQueryClient()
  const [filter, setFilter] = useState<TrackFilter>('open')
  const [confirming, setConfirming] = useState<string | null>(null)
  const [chatId, setChatId] = useState<string | null>(null)
  const [followId, setFollowId] = useState<string | null>(null)
  const [historyId, setHistoryId] = useState<string | null>(null)
  const [changesFor, setChangesFor] = useState<string | null>(null)
  const [changesNote, setChangesNote] = useState('')
  const today = istDate()
  const list = useQuery({ queryKey: ['assigned-items'], queryFn: () => assigned.list() })
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['assigned-items'] }), qc.invalidateQueries({ queryKey: ['assigned-history'] })])
  const cancel = useMutation({
    mutationFn: (id: string) => assigned.cancel(id),
    onSuccess: () => { setConfirming(null); return refresh() },
  })
  const decide = useMutation({
    mutationFn: (v: { id: string; approve: boolean; note?: string | null }) => assigned.decide(v),
    onSuccess: () => { setChangesFor(null); setChangesNote(''); return refresh() },
  })
  const all = list.data ?? []
  const rows = all.filter((x) => inFilter(filter, x)).sort((a, b) =>
    Number(b.status === 'submitted') - Number(a.status === 'submitted')
    || Number(isItemActive(b.status) && b.dueDate !== null && b.dueDate < today) - Number(isItemActive(a.status) && a.dueDate !== null && a.dueDate < today)
    || Number(b.priority === 'high') - Number(a.priority === 'high'))
  const count = (f: TrackFilter) => all.filter((x) => inFilter(f, x)).length
  const tabs: [TrackFilter, string][] = [
    ['approval', `Waiting for approval (${count('approval')})`], ['open', `Open (${count('open')})`], ['done', `Done (${count('done')})`],
    ['cancelled', 'Closed'], ['all', 'All'],
  ]
  const err = list.isError ? list.error : cancel.isError ? cancel.error : decide.isError ? decide.error : null
  return (
    <section aria-label="Tracking">
      <h2 className="mb-2 text-base font-semibold">Who has what</h2>
      <div role="tablist" aria-label="Filter" className="mb-3 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <Button key={k} role="tab" aria-selected={filter === k} variant={filter === k ? 'primary' : 'secondary'} onClick={() => setFilter(k)}>{label}</Button>
        ))}
      </div>
      <ErrorBanner message={err ? errorMessage(err) : null} />
      {list.isPending && <Loading />}
      {list.isSuccess && rows.length === 0 && <Empty title="Nothing here" hint={filter === 'open' ? 'Everything that was given out has been dealt with.' : filter === 'approval' ? 'Nothing is waiting for your approval.' : undefined} />}
      <div className="space-y-3">
        {rows.map((x) => {
          const overdue = isItemActive(x.status) && x.dueDate !== null && x.dueDate < today
          const unfinished = isItemUnfinished(x.status)
          return (
            <Card key={x.id} className={`p-4 ${x.status === 'submitted' ? 'border-amber-300' : overdue ? 'border-red-300' : ''}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">
                    {x.title} <Badge>{ASSIGNED_ITEM_KIND_LABEL[x.kind]}</Badge>{' '}
                    <Badge tone={statusTone[x.status]}>{ASSIGNED_ITEM_STATUS_LABEL[x.status]}</Badge>{' '}
                    {x.isRequired && unfinished && <Badge tone="red">Required</Badge>}{' '}
                    {x.priority === 'high' && unfinished && <Badge tone="red">Urgent</Badge>}{' '}
                    {x.requiresApproval && <Badge tone="blue">Needs approval</Badge>}{' '}
                    {overdue && <Badge tone="red">Overdue</Badge>}
                  </p>
                  <p className="text-sm text-slate-600">
                    For {x.assigneeName ?? 'employee'}{x.dueDate ? ` · due ${x.dueDate}` : ''} · given by {x.assignedByName ?? 'management'}
                  </p>
                  {x.details && <p className="text-xs text-slate-500">{x.details}</p>}
                  {x.status === 'submitted' && (
                    <p className="text-sm text-slate-700">Handed in {x.submittedAt ? fmt.format(new Date(x.submittedAt)) : ''}{x.completedNote ? ` · “${x.completedNote}”` : ''}</p>
                  )}
                  {x.status === 'changes_requested' && x.decisionNote && <p className="text-sm text-red-700">Changes asked: “{x.decisionNote}”</p>}
                  {x.status === 'done' && (
                    <p className="text-sm text-slate-700">
                      {x.kind === 'info' ? 'Read' : 'Finished'} {x.completedAt ? fmt.format(new Date(x.completedAt)) : ''}{x.completedNote ? ` · “${x.completedNote}”` : ''}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {x.status === 'submitted' && (
                    <>
                      <Button disabled={decide.isPending} onClick={() => decide.mutate({ id: x.id, approve: true })}>Approve</Button>
                      <Button variant="secondary" onClick={() => { setChangesFor(changesFor === x.id ? null : x.id); setChangesNote('') }}>Ask for changes</Button>
                    </>
                  )}
                  {x.kind !== 'info' && isItemActive(x.status) && (
                    <Button variant="secondary" disabled={decide.isPending} onClick={() => decide.mutate({ id: x.id, approve: true, note: 'Marked done by management' })}>Mark done</Button>
                  )}
                  <Button variant="secondary" aria-expanded={historyId === x.id} onClick={() => setHistoryId(historyId === x.id ? null : x.id)}>History</Button>
                  <Button variant="secondary" aria-expanded={followId === x.id} onClick={() => setFollowId(followId === x.id ? null : x.id)}>Follow-up</Button>
                  <Button variant="secondary" aria-expanded={chatId === x.id} onClick={() => setChatId(chatId === x.id ? null : x.id)}>Chat</Button>
                  {unfinished && (
                    confirming === x.id ? (
                      <span className="flex items-center gap-2 text-sm">Close it?
                        <Button variant="danger" disabled={cancel.isPending} onClick={() => cancel.mutate(x.id)}>Yes, close</Button>
                        <Button variant="secondary" onClick={() => setConfirming(null)}>No</Button>
                      </span>
                    ) : <Button variant="secondary" onClick={() => setConfirming(x.id)}>Close</Button>
                  )}
                </div>
              </div>
              {changesFor === x.id && (
                <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); decide.mutate({ id: x.id, approve: false, note: changesNote }) }}>
                  <div className="min-w-64 flex-1">
                    <Field label="What needs to change?" value={changesNote} maxLength={500} onChange={(e) => setChangesNote(e.target.value)} />
                  </div>
                  <Button type="submit" disabled={decide.isPending || changesNote.trim().length === 0}>Send back</Button>
                </form>
              )}
              {followId === x.id && <FollowUpPanel item={x} />}
              {historyId === x.id && <History itemId={x.id} />}
              {chatId === x.id && <TaskChat itemId={x.id} open={unfinished} />}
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
      <p className="mb-4 max-w-2xl text-sm text-slate-600">One-time things for people. They get a notification on their phone, accept it, work on it and mark it done. Tasks that need approval come back to you here. Repeating duties live under Checklists.</p>
      <Give />
      <Track />
    </>
  )
}
