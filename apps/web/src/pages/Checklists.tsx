import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { PersonTasks } from '../components/PersonTasks'
import { istDate } from '@arna/business-logic'
import { TASK_TYPE_LABEL, taskTypeOfRule, type ChecklistAssignment, type ChecklistItem, type ChecklistItemInput, type ChecklistRecurrence, type Profile } from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader, SegmentedTabs } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { DAY_NAMES, describeRecurrence } from '../lib/recurrence'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const selectClass = 'mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm'

const BLANK: ChecklistItemInput = { id: null, title: '', instructions: null, recurrence: { kind: 'daily' }, targetTime: null, isRequired: true, status: 'active' }

function ItemForm({ initial, onDone }: { initial: ChecklistItemInput; onDone: () => void }) {
  const { checklists } = useServices()
  const qc = useQueryClient()
  const [v, setV] = useState<ChecklistItemInput>(initial)
  const r = v.recurrence
  const save = useMutation({
    mutationFn: () => checklists.saveItem(v),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['checklist-items'] }); onDone() },
  })
  const toggleDay = (d: number) => {
    if (r.kind !== 'weekdays') return
    const days = r.days.includes(d) ? r.days.filter((x) => x !== d) : [...r.days, d]
    setV({ ...v, recurrence: { kind: 'weekdays', days } })
  }
  return (
    <Card className="mb-4 space-y-3 p-4">
      <ErrorBanner message={save.isError ? errorMessage(save.error) : null} />
      <Field label="Title" value={v.title} maxLength={120} onChange={(e) => setV({ ...v, title: e.target.value })} />
      <Field label="Instructions (optional)" value={v.instructions ?? ''} maxLength={500} onChange={(e) => setV({ ...v, instructions: e.target.value || null })} />
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm font-medium text-slate-700">Type and repeat
          <select className={selectClass} value={r.kind} onChange={(e) => {
            const k = e.target.value as ChecklistRecurrence['kind']
            setV({ ...v, recurrence: k === 'daily' ? { kind: 'daily' } : k === 'weekdays' ? { kind: 'weekdays', days: [1, 2, 3, 4, 5] } : k === 'weekly' ? { kind: 'weekly', day: 1 } : k === 'as_required' ? { kind: 'as_required' } : { kind: 'monthly', day: 1 } })
          }}>
            <optgroup label="Daily">
              <option value="daily">Every working day</option>
              <option value="weekdays">Chosen weekdays</option>
              <option value="weekly">Once a week</option>
            </optgroup>
            <option value="monthly">Monthly, with a deadline day</option>
            <option value="as_required">As required (send when needed)</option>
          </select>
        </label>
        {r.kind === 'weekly' && (
          <label className="text-sm font-medium text-slate-700">Day
            <select className={selectClass} value={r.day} onChange={(e) => setV({ ...v, recurrence: { kind: 'weekly', day: Number(e.target.value) } })}>
              {DAY_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
            </select>
          </label>
        )}
        {r.kind === 'monthly' && (
          <Field label="Deadline: day of month" type="number" min={1} max={31} value={r.day} hint="29-31 fall on the last day of shorter months" onChange={(e) => setV({ ...v, recurrence: { kind: 'monthly', day: Number(e.target.value) } })} />
        )}
        <Field label="Target time (optional)" type="time" value={v.targetTime ?? ''} onChange={(e) => setV({ ...v, targetTime: e.target.value || null })} />
      </div>
      {r.kind === 'weekdays' && (
        <fieldset className="flex flex-wrap gap-3 text-sm"><legend className="font-medium text-slate-700">Days</legend>
          {DAY_NAMES.map((n, i) => (
            <label key={n} className="flex items-center gap-1"><input type="checkbox" checked={r.days.includes(i)} onChange={() => toggleDay(i)} /> {n}</label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={v.isRequired} onChange={(e) => setV({ ...v, isRequired: e.target.checked })} /> Required (blocks check-out)</label>
        <label className="flex items-center gap-2">Status
          <select className="rounded-lg border border-slate-300 bg-surface px-2 py-1" value={v.status} onChange={(e) => setV({ ...v, status: e.target.value as ChecklistItem['status'] })}>
            <option value="active">Active</option><option value="paused">Paused</option><option value="inactive">Inactive</option>
          </select>
        </label>
      </div>
      {r.kind === 'monthly' && (
        <p className="text-sm text-slate-600">Reminders go out once a day from 7 days before the deadline, and people can tick it early. On the deadline day it is on their list. If that day is off for someone, it goes on their last working day before it.</p>
      )}
      {r.kind === 'as_required' && (
        <p className="text-sm text-slate-600">It never appears by itself. When it is needed, press “Send for today” on the item and choose who does it.</p>
      )}
      <p className="text-xs text-slate-500">Changes apply from the next day generated. Past days keep what they showed.</p>
      <div className="flex gap-2">
        <Button disabled={save.isPending || v.title.trim().length === 0} onClick={() => save.mutate()}>{v.id ? 'Save changes' : 'Create item'}</Button>
        <Button variant="secondary" onClick={onDone}>Cancel</Button>
      </div>
    </Card>
  )
}


/** One person's own repeat rule, time and "required" for an item. Empty = the item's own setting. Applies from tomorrow. */
function PersonSettings({ item, employeeId, name, current, onDone }: { item: ChecklistItem; employeeId: string; name: string; current: ChecklistAssignment | undefined; onDone: () => void }) {
  const { checklists } = useServices()
  const qc = useQueryClient()
  const [own, setOwn] = useState<ChecklistRecurrence | null>(current?.recurrence ?? null)
  const [time, setTime] = useState(current?.targetTime ?? '')
  const [req, setReq] = useState<'item' | 'required' | 'optional'>(current?.isRequired == null ? 'item' : current.isRequired ? 'required' : 'optional')
  const save = useMutation({
    mutationFn: () => checklists.setAssignmentOptions({ itemId: item.id, employeeId, recurrence: own, targetTime: time || null, isRequired: req === 'item' ? null : req === 'required' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['checklist-assignments'] }); onDone() },
  })
  const r = own ?? item.recurrence
  const setKind = (k: string) => {
    if (k === 'item') return setOwn(null)
    setOwn(k === 'daily' ? { kind: 'daily' } : k === 'weekdays' ? { kind: 'weekdays', days: [1, 2, 3, 4, 5] } : k === 'weekly' ? { kind: 'weekly', day: 1 } : { kind: 'monthly', day: 1 })
  }
  const toggleDay = (d: number) => {
    if (own?.kind !== 'weekdays') return
    const days = own.days.includes(d) ? own.days.filter((x) => x !== d) : [...own.days, d]
    setOwn({ kind: 'weekdays', days })
  }
  return (
    <div className="mt-2 w-full space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3" role="group" aria-label={`Settings for ${name}`}>
      <p className="text-sm font-medium">{name}: own settings for “{item.title}”</p>
      <ErrorBanner message={save.isError ? errorMessage(save.error) : null} />
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm font-medium text-slate-700">Repeats
          <select className={selectClass} value={own?.kind ?? 'item'} onChange={(e) => setKind(e.target.value)}>
            <option value="item">As the item: {describeRecurrence(item.recurrence)}</option>
            <option value="daily">Every working day</option>
            <option value="weekdays">Chosen weekdays</option>
            <option value="weekly">Once a week</option>
            <option value="monthly">Once a month</option>
          </select>
        </label>
        {own?.kind === 'weekly' && (
          <label className="text-sm font-medium text-slate-700">Day
            <select className={selectClass} value={own.day} onChange={(e) => setOwn({ kind: 'weekly', day: Number(e.target.value) })}>
              {DAY_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
            </select>
          </label>
        )}
        {own?.kind === 'monthly' && (
          <Field label="Day of month" type="number" min={1} max={31} value={own.day} onChange={(e) => setOwn({ kind: 'monthly', day: Number(e.target.value) })} />
        )}
        <Field label="Target time" type="time" value={time} hint={item.targetTime ? `Empty = ${item.targetTime}` : 'Empty = none'} onChange={(e) => setTime(e.target.value)} />
        <label className="text-sm font-medium text-slate-700">Required?
          <select className={selectClass} value={req} onChange={(e) => setReq(e.target.value as typeof req)}>
            <option value="item">As the item: {item.isRequired ? 'required' : 'optional'}</option>
            <option value="required">Required for {name}</option>
            <option value="optional">Optional for {name}</option>
          </select>
        </label>
      </div>
      {own?.kind === 'weekdays' && (
        <fieldset className="flex flex-wrap gap-3 text-sm"><legend className="font-medium text-slate-700">Days</legend>
          {DAY_NAMES.map((n, i) => (
            <label key={n} className="flex items-center gap-1"><input type="checkbox" checked={own.days.includes(i)} onChange={() => toggleDay(i)} /> {n}</label>
          ))}
        </fieldset>
      )}
      <p className="text-xs text-slate-500">Applies from tomorrow. Today&apos;s list stays as it is. Now: {describeRecurrence(r)}.</p>
      <div className="flex gap-2">
        <Button disabled={save.isPending || (own?.kind === 'weekdays' && own.days.length === 0)} onClick={() => save.mutate()}>Save for {name}</Button>
        <Button variant="secondary" onClick={onDone}>Close</Button>
      </div>
    </div>
  )
}

/** A short "own settings" note beside a person's name. */
function ownNote(a: ChecklistAssignment | undefined): string | null {
  if (!a) return null
  const bits = [a.recurrence ? describeRecurrence(a.recurrence) : null, a.targetTime ? `by ${a.targetTime}` : null, a.isRequired == null ? null : a.isRequired ? 'required' : 'optional'].filter(Boolean)
  return bits.length ? bits.join(' · ') : null
}

function CopyDuties() {
  const { checklists, employees } = useServices()
  const qc = useQueryClient()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const staff = people.data?.filter((p) => p.role === 'employee' && p.isActive) ?? []
  const copy = useMutation({
    mutationFn: () => checklists.copyAssignments({ fromEmployeeId: from, toEmployeeId: to }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['checklist-assignments'] }),
  })
  return (
    <Card className="mb-4 flex flex-wrap items-end gap-3 p-4">
      <label className="text-sm font-medium text-slate-700">Give the duties of
        <select className={selectClass} value={from} onChange={(e) => { setFrom(e.target.value); copy.reset() }}>
          <option value="">Choose a person</option>
          {staff.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
        </select>
      </label>
      <label className="text-sm font-medium text-slate-700">to
        <select className={selectClass} value={to} onChange={(e) => { setTo(e.target.value); copy.reset() }}>
          <option value="">Choose a person</option>
          {staff.filter((p) => p.id !== from).map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
        </select>
      </label>
      <Button variant="secondary" disabled={!from || !to || from === to || copy.isPending} onClick={() => copy.mutate()}>Copy duties</Button>
      {copy.isSuccess && <span role="status" className="text-sm text-slate-600">{copy.data === 0 ? 'Nothing to add: they already have these duties.' : `${copy.data} duties added, from tomorrow.`}</span>}
      {copy.isError && <span role="alert" className="text-sm text-red-600">{errorMessage(copy.error)}</span>}
    </Card>
  )
}

const peopleWord = (n: number) => (n === 1 ? 'person' : 'people')

/** "As required": put the item on the chosen people's list for today. */
function SendNow({ item, staff }: Readonly<{ item: ChecklistItem; staff: Profile[] }>) {
  const { checklists } = useServices()
  const qc = useQueryClient()
  const [chosen, setChosen] = useState<string[]>([])
  const send = useMutation({
    mutationFn: () => checklists.sendAsRequired({ itemId: item.id, employeeIds: chosen }),
    onSuccess: () => { setChosen([]); void qc.invalidateQueries({ queryKey: ['checklist-day'] }) },
  })
  const r = send.data
  return (
    <fieldset className="mt-3 text-sm">
      <legend className="mb-1 text-xs font-medium text-slate-500">Send for today to</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {staff.length === 0 && <span className="text-slate-500">No active employees</span>}
        {staff.map((p) => (
          <label key={p.id} className="flex items-center gap-2">
            <input type="checkbox" checked={chosen.includes(p.id)} onChange={(e) => { send.reset(); setChosen(e.target.checked ? [...chosen, p.id] : chosen.filter((x) => x !== p.id)) }} />
            {p.fullName}
          </label>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button disabled={chosen.length === 0 || send.isPending || item.status !== 'active'} onClick={() => send.mutate()}>Send for today</Button>
        {item.status !== 'active' && <span className="text-slate-500">Set it to Active to send it.</span>}
        {r && (
          <span role="status" className="text-slate-600">
            {[r.sent ? `Sent to ${r.sent} ${peopleWord(r.sent)}` : null,
              r.notWorking ? `${r.notWorking} not working today` : null,
              r.already ? `${r.already} already had it today` : null].filter(Boolean).join(' · ') || 'Nothing sent'}
          </span>
        )}
        {send.isError && <span role="alert" className="text-red-600">{errorMessage(send.error)}</span>}
      </div>
    </fieldset>
  )
}

function Items({ editing, setEditing }: { editing: ChecklistItemInput | null; setEditing: (v: ChecklistItemInput | null) => void }) {
  const { checklists, employees } = useServices()
  const qc = useQueryClient()
  const [tuning, setTuning] = useState<string | null>(null) // `${itemId}|${employeeId}`
  const items = useQuery({ queryKey: ['checklist-items'], queryFn: () => checklists.listItems() })
  const assigns = useQuery({ queryKey: ['checklist-assignments'], queryFn: () => checklists.listAssignments() })
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const staff = people.data?.filter((p) => p.role === 'employee' && p.isActive) ?? []
  const assign = useMutation({
    mutationFn: (v: { itemId: string; employeeId: string; assigned: boolean }) => checklists.setAssignment(v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['checklist-assignments'] }),
  })
  const shared = items.data?.filter((i) => !i.ownerId) ?? []
  const find = (itemId: string, employeeId: string) => assigns.data?.find((a) => a.itemId === itemId && a.employeeId === employeeId)
  return (
    <>
      <CopyDuties />
      {editing && <ItemForm key={editing.id ?? 'new'} initial={editing} onDone={() => setEditing(null)} />}
      <ErrorBanner message={items.isError ? errorMessage(items.error) : assign.isError ? errorMessage(assign.error) : null} />
      {items.isPending && <Loading />}
      {items.isSuccess && shared.length === 0 && <Empty title="No shared duties" hint="Shared duties are for something several people do. For one person's tasks, use By person." />}
      <div className="space-y-3">
        {shared.map((i) => (
          <Card key={i.id} className="p-0">
            <div className="flex flex-wrap items-start justify-between gap-3 p-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-slate-900">{i.title}</span>
                  <Badge tone="blue">{TASK_TYPE_LABEL[taskTypeOfRule(i.recurrence)]}</Badge>
                  {i.isRequired ? <Badge tone="red">Required</Badge> : <Badge>Optional</Badge>}
                  {i.status !== 'active' && <Badge tone="amber">{i.status}</Badge>}
                </div>
                <p className="mt-1 text-sm text-slate-600">{describeRecurrence(i.recurrence)}{i.targetTime ? ` · by ${i.targetTime}` : ''}</p>
                {i.instructions && <p className="mt-0.5 text-sm text-slate-500">{i.instructions}</p>}
              </div>
              <Button variant="secondary" onClick={() => setEditing({ ...i })}>Edit</Button>
            </div>
            {i.recurrence.kind === 'as_required' ? <div className="border-t border-slate-200 p-4"><SendNow item={i} staff={staff} /></div> : (
            <fieldset className="border-t border-slate-200 p-4 text-sm">
              <legend className="sr-only">Assigned to</legend>
              <p className="mb-2.5 text-xs font-medium text-slate-500">Who does this</p>
              {staff.length === 0 && <span className="text-slate-500">No active employees</span>}
              <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {staff.map((p) => {
                  const a = find(i.id, p.id)
                  const note = ownNote(a)
                  const key = `${i.id}|${p.id}`
                  return (
                    <div key={p.id} className="min-w-0">
                      <div className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${a ? 'border-brand/40 bg-brand-soft/40' : 'border-slate-200'}`}>
                        <label className="flex min-w-0 grow items-center gap-2">
                          <input type="checkbox" className="size-4 shrink-0" checked={a !== undefined} disabled={assign.isPending}
                            onChange={(e) => assign.mutate({ itemId: i.id, employeeId: p.id, assigned: e.target.checked })} />
                          <span className="truncate text-slate-900">{p.fullName}</span>
                        </label>
                        {note && <span className="shrink-0 rounded bg-brand-soft px-1.5 py-0.5 text-xs text-brand-ink" title="This person's own settings">{note}</span>}
                        <button type="button" className="shrink-0 text-xs font-medium text-brand-ink hover:underline" aria-label={`Own settings for ${p.fullName}`}
                          onClick={() => setTuning(tuning === key ? null : key)}>{a ? 'Own settings' : 'Assign with own settings'}</button>
                      </div>
                      {tuning === key && <PersonSettings item={i} employeeId={p.id} name={p.fullName} current={a} onDone={() => setTuning(null)} />}
                    </div>
                  )
                })}
              </div>
            </fieldset>
            )}
          </Card>
        ))}
      </div>
    </>
  )
}

/** Pick a person, see and change only their checklist. */
function People() {
  const { employees } = useServices()
  const [params, setParams] = useSearchParams()
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const staff = people.data?.filter((p) => p.role === 'employee' && p.isActive) ?? []
  const chosen = staff.find((p) => p.id === params.get('person'))
  return (
    <>
      <ErrorBanner message={people.isError ? errorMessage(people.error) : null} />
      {people.isPending && <Loading />}
      {people.isSuccess && staff.length === 0 && <Empty title="No active employees yet" hint="Add people under Employees, then write their tasks here." />}
      {staff.length > 0 && (
        <>
          <label className="mb-4 block max-w-sm text-sm font-medium text-slate-700">Person
            <select className={selectClass} value={chosen?.id ?? ''} onChange={(e) => setParams({ person: e.target.value }, { replace: true })}>
              <option value="" disabled>Choose an employee</option>
              {staff.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </select>
          </label>
          {chosen ? <PersonTasks key={chosen.id} employeeId={chosen.id} name={chosen.fullName} /> : <Empty title="Choose an employee" hint="Then you can see, add, edit and delete their tasks." />}
        </>
      )}
    </>
  )
}

function Day() {
  const { checklists, employees } = useServices()
  const qc = useQueryClient()
  const [date, setDate] = useState(istDate())
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const rows = useQuery({ queryKey: ['checklist-day', date], queryFn: () => checklists.listOccurrences({ date }) })
  const ensure = useMutation({
    mutationFn: () => checklists.ensureDay(date),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['checklist-day', date] }),
  })
  const nameOf = (id: string) => people.data?.find((p) => p.id === id)?.fullName ?? id
  const tone = { pending: 'amber', completed: 'green', waived: 'slate' } as const
  return (
    <>
      <Card className="mb-4 flex flex-wrap items-end gap-3 p-4">
        <Field label="Date" type="date" value={date} max={istDate()} onChange={(e) => e.target.value && setDate(e.target.value)} />
        <Button variant="secondary" disabled={ensure.isPending} onClick={() => ensure.mutate()}>Generate this day</Button>
        {ensure.isSuccess && <span className="text-sm text-slate-600">{ensure.data} new item{ensure.data === 1 ? '' : 's'} created</span>}
      </Card>
      <ErrorBanner message={rows.isError ? errorMessage(rows.error) : ensure.isError ? errorMessage(ensure.error) : null} />
      {rows.isPending && <Loading />}
      {rows.isSuccess && rows.data.length === 0 && <Empty title="Nothing for this day" hint="Items appear once an employee opens the app, or when you generate the day. Days off have none." />}
      {rows.isSuccess && rows.data.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500"><tr><th className="px-4 py-2">Employee</th><th className="px-4 py-2">Item</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Done at</th></tr></thead>
            <tbody>
              {rows.data.map((o) => (
                <tr key={o.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-2">{o.employeeName ?? nameOf(o.employeeId)}</td>
                  <td className="px-4 py-2">{o.title} {!o.isRequired && <span className="text-xs text-slate-500">(optional)</span>}{' '}
                    {o.source !== 'schedule' && <Badge tone="blue">{o.source === 'monthly' || o.extra ? 'Monthly' : 'As required'}</Badge>}</td>
                  <td className="px-4 py-2"><Badge tone={tone[o.status]}>{o.status}</Badge></td>
                  <td className="px-4 py-2 text-xs text-slate-600">{o.completedAt ? fmt.format(new Date(o.completedAt)) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  )
}

function Exceptions() {
  const { checklists } = useServices()
  const list = useQuery({ queryKey: ['checkout-exceptions'], queryFn: () => checklists.listExceptions() })
  return (
    <>
      <ErrorBanner message={list.isError ? errorMessage(list.error) : null} />
      {list.isPending && <Loading />}
      {list.isSuccess && list.data.length === 0 && <Empty title="No early check-outs" hint="These appear when someone checks out with required items still pending." />}
      <div className="space-y-3">
        {list.data?.map((x) => (
          <Card key={x.id} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{x.employeeName ?? 'Employee'} <span className="text-sm font-normal text-slate-500">{fmt.format(new Date(x.createdAt))}</span></span>
              <Badge tone={x.status === 'approved' ? 'green' : x.status === 'rejected' ? 'red' : 'amber'}>{x.status}</Badge>
            </div>
            <p className="mt-1 text-sm text-slate-700">Reason: “{x.reason}”</p>
            <p className="text-sm text-slate-600">Not done: {x.blockedItems.map((b) => b.title).join(', ')}</p>
          </Card>
        ))}
      </div>
    </>
  )
}

export default function Checklists() {
  const [tab, setTab] = useState<'people' | 'items' | 'day' | 'exceptions'>('people')
  const [editing, setEditing] = useState<ChecklistItemInput | null>(null)
  const tabs = [['people', 'By employee'], ['day', 'Daily view'], ['exceptions', 'Early check-outs'], ['items', 'Shared duties']] as const
  return (
    <>
      <PageHeader
        title="Checklists"
        description="Choose an employee to see and change their tasks. One-time tasks are under Tasks."
        actions={tab === 'items' ? <Button onClick={() => setEditing(BLANK)}>New checklist item</Button> : undefined}
      />
      <SegmentedTabs label="Checklist sections" value={tab} onChange={setTab} options={tabs} />
      {tab === 'people' ? <People /> : tab === 'items' ? <Items editing={editing} setEditing={setEditing} /> : tab === 'day' ? <Day /> : <Exceptions />}
    </>
  )
}
