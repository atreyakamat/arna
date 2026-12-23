import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { istDate } from '@arna/business-logic'
import { ASSIGNED_ITEM_KIND_LABEL, ASSIGNED_ITEM_STATUS_LABEL, isItemActive, isItemUnfinished, TASK_TYPE_LABEL, taskTypeOfRule, type AssignedItem, type Ticket } from '@arna/validation'
import { Avatar } from '../components/Avatar'
import { FollowUpPanel } from '../components/FollowUpPanel'
import { TaskChat } from '../components/TaskChat'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader, SegmentedTabs } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const areaClass = 'block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm'

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Give someone a one-time job: what, who, and (if it matters) by when and how important. Nothing else to pick. */
function Give({ presetAssignee }: { presetAssignee?: string }) {
  const { assigned, employees } = useServices()
  const qc = useQueryClient()
  const [title, setTitle] = useState('')
  const [details, setDetails] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [required, setRequired] = useState(true)
  const [priority, setPriority] = useState<'normal' | 'high'>('normal')
  const [approval, setApproval] = useState(false)
  const [chosen, setChosen] = useState<string[]>(presetAssignee ? [presetAssignee] : [])
  const [sent, setSent] = useState<string | null>(null)
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const staff = useMemo(() => people.data?.filter((p) => p.role === 'employee' && p.isActive) ?? [], [people.data])
  const send = useMutation({
    mutationFn: () => assigned.create({ kind: 'task', title, details: details.trim() || null, assigneeIds: chosen, dueDate: dueDate || null, isRequired: required, priority, requiresApproval: approval }),
    onSuccess: (made) => {
      setSent(`Sent to ${made.length} ${made.length === 1 ? 'person' : 'people'}. It is on their phone now.`)
      setTitle(''); setDetails(''); setDueDate(''); setChosen(presetAssignee ? [presetAssignee] : []); setPriority('normal'); setApproval(false)
      void qc.invalidateQueries({ queryKey: ['assigned-items'] })
    },
  })
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))
  return (
    <Card className="mb-6 space-y-5">
      <ErrorBanner message={send.isError ? errorMessage(send.error) : null} />
      <Field label="What needs doing?" value={title} maxLength={120} placeholder="Collect the paint from the shop" onChange={(e) => { setTitle(e.target.value); setSent(null) }} />
      <div className="text-sm">
        <label htmlFor="task-details" className="mb-1.5 block text-xs font-medium text-slate-600">Anything else they should know (optional)</label>
        <textarea id="task-details" rows={3} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} className={areaClass} />
      </div>

      <fieldset>
        <legend className="mb-2 flex flex-wrap items-center gap-3 text-xs font-medium text-slate-600">
          Who does it? <span className="font-normal text-slate-500">{chosen.length} chosen</span>
          <button type="button" className="font-medium text-brand-ink hover:underline" onClick={() => setChosen(staff.map((p) => p.id))}>Everyone</button>
          <button type="button" className="font-medium text-brand-ink hover:underline" onClick={() => setChosen([])}>Nobody</button>
        </legend>
        {people.isPending && <Loading />}
        {people.isSuccess && staff.length === 0 && <p className="text-sm text-slate-500">No active employees yet.</p>}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {staff.map((p) => (
            <label key={p.id} className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm ${chosen.includes(p.id) ? 'border-brand/50 bg-brand-soft' : 'border-slate-200 hover:bg-slate-100'}`}>
              <input type="checkbox" className="size-4" checked={chosen.includes(p.id)} onChange={() => toggle(p.id)} />
              <Avatar name={p.fullName} seed={p.id} size={24} /> <span className="truncate">{p.fullName}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <p className="mb-2 text-xs font-medium text-slate-600">By when? (optional)</p>
          <div className="mb-3 flex flex-wrap gap-2">
            {([['Today', 0], ['Tomorrow', 1], ['In 3 days', 3], ['In a week', 7]] as const).map(([label, n]) => {
              const d = addDays(istDate(), n)
              return <Button key={label} type="button" className="h-8 px-3 text-xs" variant={dueDate === d ? 'primary' : 'secondary'} onClick={() => setDueDate(dueDate === d ? '' : d)}>{label}</Button>
            })}
          </div>
          <Field label="Or pick a date" type="date" min={istDate()} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>
        <div className="space-y-3">
          <div role="radiogroup" aria-label="How important?">
            <p className="mb-2 text-xs font-medium text-slate-600">How important?</p>
            <div className="flex gap-2">
              {(['normal', 'high'] as const).map((v) => (
                <label key={v} className={`flex-1 cursor-pointer rounded-lg border px-3 py-2 text-center text-sm font-medium ${priority === v ? (v === 'high' ? 'border-red-300 bg-red-50 text-red-800' : 'border-brand/50 bg-brand-soft') : 'border-slate-200 hover:bg-slate-100'}`}>
                  <input type="radio" name="priority" className="sr-only" checked={priority === v} onChange={() => setPriority(v)} />
                  {v === 'high' ? 'Top priority' : 'Normal'}
                </label>
              ))}
            </div>
          </div>
          <label className="flex items-start gap-3 rounded-lg border border-slate-200 px-3 py-2.5 text-sm">
            <input type="checkbox" className="mt-0.5 size-4" checked={required} onChange={(e) => setRequired(e.target.checked)} />
            <span><span className="font-medium">Required</span><span className="block text-xs text-slate-500">Blocks check-out until done or a reason is given</span></span>
          </label>
          <label className="flex items-start gap-3 rounded-lg border border-slate-200 px-3 py-2.5 text-sm">
            <input type="checkbox" className="mt-0.5 size-4" checked={approval} onChange={(e) => setApproval(e.target.checked)} />
            <span><span className="font-medium">Check it before it counts as done</span><span className="block text-xs text-slate-500">When they finish, you approve it or send it back</span></span>
          </label>
        </div>
      </div>

      {sent && <p role="status" className="rounded-lg border border-green-300/60 bg-green-50 px-3 py-2 text-sm text-green-800">{sent}</p>}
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
    ['approval', `To check (${count('approval')})`], ['open', `Open (${count('open')})`], ['done', `Done (${count('done')})`],
    ['cancelled', 'Closed'], ['all', 'All'],
  ]
  const err = list.isError ? list.error : cancel.isError ? cancel.error : decide.isError ? decide.error : null
  return (
    <section aria-label="Tracking">
      <div role="tablist" aria-label="Filter" className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <Button key={k} role="tab" className="h-8 px-3 text-xs" aria-selected={filter === k} variant={filter === k ? 'primary' : 'secondary'} onClick={() => setFilter(k)}>{label}</Button>
        ))}
      </div>
      <ErrorBanner message={err ? errorMessage(err) : null} />
      {list.isPending && <Loading />}
      {list.isSuccess && rows.length === 0 && <Empty title="Nothing here" hint={filter === 'open' ? 'Everything that was given out has been dealt with.' : filter === 'approval' ? 'Nothing is waiting for you to check.' : undefined} />}
      <div className="space-y-3">
        {rows.map((x) => {
          const overdue = isItemActive(x.status) && x.dueDate !== null && x.dueDate < today
          const unfinished = isItemUnfinished(x.status)
          return (
            <Card key={x.id} className={`p-4 ${x.status === 'submitted' ? 'border-amber-300' : overdue ? 'border-red-300' : ''}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-slate-900">{x.title}</span>
                    {x.kind !== 'task' && <Badge>{ASSIGNED_ITEM_KIND_LABEL[x.kind]}</Badge>}
                    <Badge tone={statusTone[x.status]}>{ASSIGNED_ITEM_STATUS_LABEL[x.status]}</Badge>
                    {x.isRequired && unfinished && <Badge tone="red">Required</Badge>}
                    {x.priority === 'high' && unfinished && <Badge tone="red">Top priority</Badge>}
                    {x.requiresApproval && <Badge tone="blue">To check</Badge>}
                    {overdue && <Badge tone="red">Overdue</Badge>}
                  </div>
                  <p className="mt-1 text-sm text-slate-600">
                    For {x.assigneeName ?? 'employee'}{x.dueDate ? ` · due ${x.dueDate}` : ''} · given by {x.assignedByName ?? 'management'}
                  </p>
                  {x.details && <p className="mt-0.5 text-sm text-slate-500">{x.details}</p>}
                  {x.status === 'submitted' && (
                    <p className="mt-1 text-sm text-slate-700">Handed in {x.submittedAt ? fmt.format(new Date(x.submittedAt)) : ''}{x.completedNote ? ` · “${x.completedNote}”` : ''}</p>
                  )}
                  {x.status === 'changes_requested' && x.decisionNote && <p className="mt-1 text-sm text-red-700">Sent back: “{x.decisionNote}”</p>}
                  {x.status === 'done' && (
                    <p className="mt-1 text-sm text-slate-700">
                      {x.kind === 'info' ? 'Read' : 'Finished'} {x.completedAt ? fmt.format(new Date(x.completedAt)) : ''}{x.completedNote ? ` · “${x.completedNote}”` : ''}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {x.status === 'submitted' && (
                    <>
                      <Button disabled={decide.isPending} onClick={() => decide.mutate({ id: x.id, approve: true })}>Approve</Button>
                      <Button variant="secondary" onClick={() => { setChangesFor(changesFor === x.id ? null : x.id); setChangesNote('') }}>Send back…</Button>
                    </>
                  )}
                  {x.kind !== 'info' && isItemActive(x.status) && (
                    <Button variant="secondary" disabled={decide.isPending} onClick={() => decide.mutate({ id: x.id, approve: true, note: 'Marked done by management' })}>Mark done</Button>
                  )}
                  <Button variant="secondary" aria-expanded={historyId === x.id} onClick={() => setHistoryId(historyId === x.id ? null : x.id)}>History</Button>
                  <Button variant="secondary" aria-expanded={followId === x.id} onClick={() => setFollowId(followId === x.id ? null : x.id)}>Follow-up</Button>
                  <Button variant="secondary" aria-expanded={chatId === x.id} onClick={() => setChatId(chatId === x.id ? null : x.id)}>Messages</Button>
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
                    <Field label="Why are you sending it back?" value={changesNote} maxLength={500} onChange={(e) => setChangesNote(e.target.value)} hint="They get this on their phone straight away." />
                  </div>
                  <Button type="submit" disabled={decide.isPending || changesNote.trim().length === 0}>Send back</Button>
                </form>
              )}
              {followId === x.id && <FollowUpPanel item={x} />}
              {historyId === x.id && <History itemId={x.id} />}
              {chatId === x.id && <TaskChat itemId={x.id} open={x.status !== 'cancelled'} />}
            </Card>
          )
        })}
      </div>
    </section>
  )
}

/** The reply thread on something an employee raised: write back, or close it with a note. */
function Thread({ t }: Readonly<{ t: Ticket }>) {
  const { tickets } = useServices()
  const qc = useQueryClient()
  const msgs = useQuery({ queryKey: ['ticket-messages', t.id], queryFn: () => tickets.messages(t.id) })
  const [text, setText] = useState('')
  const [closing, setClosing] = useState(false)
  const [note, setNote] = useState('')
  const post = useMutation({
    mutationFn: () => tickets.post({ ticketId: t.id, body: text }),
    onSuccess: () => { setText(''); void qc.invalidateQueries({ queryKey: ['ticket-messages', t.id] }); void qc.invalidateQueries({ queryKey: ['tickets'] }) },
  })
  const close = useMutation({
    mutationFn: () => tickets.close({ id: t.id, note: note.trim() || null }),
    onSuccess: () => { setClosing(false); void qc.invalidateQueries({ queryKey: ['tickets'] }) },
  })
  const failure = post.isError ? errorMessage(post.error) : close.isError ? errorMessage(close.error) : msgs.isError ? errorMessage(msgs.error) : null
  return (
    <div className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-surface-sunk p-3">
      <ErrorBanner message={failure} />
      {msgs.isPending && <Loading />}
      {msgs.data?.length === 0 && <p className="text-sm text-slate-500">No replies yet.</p>}
      {msgs.data?.map((m) => (
        <div key={m.id} className="rounded-lg bg-surface px-3 py-2 text-sm">
          <p className="text-xs text-slate-500">{m.authorName ?? 'Someone'} · {fmt.format(new Date(m.createdAt))}</p>
          <p className="whitespace-pre-wrap">{m.body}</p>
        </div>
      ))}
      {t.status === 'open' && (
        <>
          <label htmlFor={`reply-${t.id}`} className="block text-xs font-medium text-slate-600">Reply (they see it on their phone)</label>
          <textarea id={`reply-${t.id}`} rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} className={areaClass} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={text.trim().length === 0 || post.isPending} onClick={() => post.mutate()}>Send reply</Button>
            {!closing && <Button variant="secondary" onClick={() => setClosing(true)}>Close it…</Button>}
          </div>
          {closing && (
            <div className="space-y-2">
              <label htmlFor={`close-${t.id}`} className="block text-xs font-medium text-slate-600">Closing note (optional, they see it)</label>
              <textarea id={`close-${t.id}`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={areaClass} />
              <div className="flex gap-2">
                <Button disabled={close.isPending} onClick={() => close.mutate()}>Close it</Button>
                <Button variant="secondary" onClick={() => setClosing(false)}>Back</Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** Things employees raised with the office: a question on a job, a quote to approve, something to fix. */
function Raised() {
  const { tickets } = useServices()
  const [params, setParams] = useSearchParams()
  const filter = params.get('show') === 'closed' ? 'closed' : 'open'
  const openId = params.get('ticket')
  const list = useQuery({ queryKey: ['tickets'], queryFn: () => tickets.list() })
  const rows = (list.data ?? []).filter((t) => t.status === filter)
  const waiting = (list.data ?? []).filter((t) => t.status === 'open').length
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }) }
  return (
    <section aria-label="Raised by employees">
      <div role="tablist" aria-label="Filter" className="mb-4 flex flex-wrap gap-2">
        <Button role="tab" className="h-8 px-3 text-xs" aria-selected={filter === 'open'} variant={filter === 'open' ? 'primary' : 'secondary'} onClick={() => set('show', null)}>Waiting on you{waiting > 0 ? ` (${waiting})` : ''}</Button>
        <Button role="tab" className="h-8 px-3 text-xs" aria-selected={filter === 'closed'} variant={filter === 'closed' ? 'primary' : 'secondary'} onClick={() => set('show', 'closed')}>Closed</Button>
      </div>
      <ErrorBanner message={list.isError ? errorMessage(list.error) : null} />
      {list.isPending && <Loading />}
      {list.isSuccess && rows.length === 0 && <Empty title={filter === 'open' ? 'Nothing waiting on you' : 'Nothing closed yet'} hint={filter === 'open' ? 'When someone needs an answer on a job, it appears here and on your phone.' : undefined} />}
      <div className="space-y-3">
        {rows.map((t) => (
          <Card key={t.id} className="p-4">
            <button type="button" className="w-full text-left" aria-expanded={openId === t.id} onClick={() => set('ticket', openId === t.id ? null : t.id)}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-slate-900">{t.employeeName ?? 'Employee'}: {t.title}</span>
                <Badge tone={t.status === 'open' ? 'amber' : 'green'}>{t.status === 'open' ? 'Waiting' : 'Closed'}</Badge>
              </div>
              {t.details && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{t.details}</p>}
              <p className="mt-1 text-xs text-slate-500">Raised {fmt.format(new Date(t.createdAt))}{t.closedAt ? ` · closed by ${t.closedByName ?? 'a manager'}${t.closingNote ? `: “${t.closingNote}”` : ''}` : ''}</p>
            </button>
            {openId === t.id && <Thread t={t} />}
          </Card>
        ))}
      </div>
    </section>
  )
}

/** One person at a time: the duties that repeat for them, what they are holding right now, and a way to add more. */
function ByPerson() {
  const { assigned, checklists, employees } = useServices()
  const [giveTo, setGiveTo] = useState<string | null>(null)
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const items = useQuery({ queryKey: ['assigned-items'], queryFn: () => assigned.list() })
  const duties = useQuery({ queryKey: ['checklist-items'], queryFn: () => checklists.listItems() })
  const assigns = useQuery({ queryKey: ['checklist-assignments'], queryFn: () => checklists.listAssignments() })
  const staff = people.data?.filter((p) => p.role === 'employee' && p.isActive) ?? []
  const err = people.isError ? people.error : items.isError ? items.error : duties.isError ? duties.error : assigns.isError ? assigns.error : null
  return (
    <section aria-label="By person">
      <ErrorBanner message={err ? errorMessage(err) : null} />
      {(people.isPending || duties.isPending) && <Loading />}
      {people.isSuccess && staff.length === 0 && <Empty title="No active employees yet" hint="Add people under Employees, then give them work here." />}
      <div className="space-y-3">
        {staff.map((p) => {
          const theirDuties = (assigns.data ?? []).filter((a) => a.employeeId === p.id)
            .map((a) => duties.data?.find((d) => d.id === a.itemId)).filter((d) => d !== undefined)
          const theirTasks = (items.data ?? []).filter((x) => x.assigneeId === p.id && isItemActive(x.status))
          return (
            <Card key={p.id} className="p-0">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar name={p.fullName} seed={p.id} size={32} />
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900">{p.fullName}</p>
                    <p className="text-sm text-slate-500">
                      {theirDuties.length} repeating {theirDuties.length === 1 ? 'duty' : 'duties'} · {theirTasks.length} open {theirTasks.length === 1 ? 'task' : 'tasks'}
                    </p>
                  </div>
                </div>
                <Button variant={giveTo === p.id ? 'secondary' : 'primary'} aria-expanded={giveTo === p.id} onClick={() => setGiveTo(giveTo === p.id ? null : p.id)}>
                  {giveTo === p.id ? 'Cancel' : 'Give a task'}
                </Button>
              </div>
              {giveTo === p.id && <div className="border-t border-slate-200 p-4"><Give presetAssignee={p.id} /></div>}
              <div className="grid gap-4 border-t border-slate-200 p-4 sm:grid-cols-2">
                <div>
                  <p className="mb-2 text-xs font-medium text-slate-600">Repeats</p>
                  {theirDuties.length === 0 ? <p className="text-sm text-slate-500">Nothing repeating. Set these under Checklists.</p> : (
                    <ul className="space-y-1.5 text-sm">
                      {theirDuties.map((d) => (
                        <li key={d.id} className="flex flex-wrap items-center gap-2">
                          <span className="text-slate-900">{d.title}</span>
                          <Badge tone="blue">{TASK_TYPE_LABEL[taskTypeOfRule(d.recurrence)]}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <p className="mb-2 text-xs font-medium text-slate-600">Open one-time tasks</p>
                  {theirTasks.length === 0 ? <p className="text-sm text-slate-500">Nothing open.</p> : (
                    <ul className="space-y-1.5 text-sm">
                      {theirTasks.map((x) => (
                        <li key={x.id} className="flex flex-wrap items-center gap-2">
                          <span className="text-slate-900">{x.title}</span>
                          <Badge tone={statusTone[x.status]}>{ASSIGNED_ITEM_STATUS_LABEL[x.status]}</Badge>
                          {x.dueDate && <span className="text-xs text-slate-500">due {x.dueDate}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </Card>
          )
        })}
      </div>
    </section>
  )
}

export default function Tasks() {
  const [tab, setTab] = useState<'given' | 'raised' | 'person'>('given')
  const [giving, setGiving] = useState(false)
  const { tickets } = useServices()
  const open = useQuery({ queryKey: ['tickets'], queryFn: () => tickets.list() })
  const waiting = (open.data ?? []).filter((t) => t.status === 'open').length
  const tabs = [
    ['given', 'Given out'],
    ['raised', waiting > 0 ? `Raised by employees (${waiting})` : 'Raised by employees'],
    ['person', 'By person'],
  ] as const
  return (
    <>
      <PageHeader
        title="Tasks"
        description="One-time jobs for people. They get it on their phone, work on it and mark it done. Repeating duties live under Checklists."
        actions={<Button onClick={() => setGiving((v) => !v)} aria-expanded={giving}>{giving ? 'Cancel' : 'Give a task'}</Button>}
      />
      {giving && <Give />}
      <SegmentedTabs label="Task sections" value={tab} onChange={setTab} options={tabs} />
      {tab === 'given' ? <Track /> : tab === 'raised' ? <Raised /> : <ByPerson />}
    </>
  )
}
