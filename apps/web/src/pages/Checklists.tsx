import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { istDate } from '@arna/business-logic'
import { type ChecklistItem, type ChecklistItemInput, type ChecklistRecurrence } from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { DAY_NAMES, describeRecurrence } from '../lib/recurrence'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const selectClass = 'mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm'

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
        <label className="text-sm font-medium text-slate-700">Repeats
          <select className={selectClass} value={r.kind} onChange={(e) => {
            const k = e.target.value as ChecklistRecurrence['kind']
            setV({ ...v, recurrence: k === 'daily' ? { kind: 'daily' } : k === 'weekdays' ? { kind: 'weekdays', days: [1, 2, 3, 4, 5] } : k === 'weekly' ? { kind: 'weekly', day: 1 } : { kind: 'monthly', day: 1 } })
          }}>
            <option value="daily">Every working day</option>
            <option value="weekdays">Chosen weekdays</option>
            <option value="weekly">Once a week</option>
            <option value="monthly">Once a month</option>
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
          <Field label="Day of month" type="number" min={1} max={31} value={r.day} hint="29-31 fall on the last day of shorter months" onChange={(e) => setV({ ...v, recurrence: { kind: 'monthly', day: Number(e.target.value) } })} />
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
          <select className="rounded-md border border-slate-300 px-2 py-1" value={v.status} onChange={(e) => setV({ ...v, status: e.target.value as ChecklistItem['status'] })}>
            <option value="active">Active</option><option value="paused">Paused</option><option value="inactive">Inactive</option>
          </select>
        </label>
      </div>
      <p className="text-xs text-slate-500">Changes apply from the next day generated. Past days keep what they showed.</p>
      <div className="flex gap-2">
        <Button disabled={save.isPending || v.title.trim().length === 0} onClick={() => save.mutate()}>{v.id ? 'Save changes' : 'Create item'}</Button>
        <Button variant="secondary" onClick={onDone}>Cancel</Button>
      </div>
    </Card>
  )
}

function Items() {
  const { checklists, employees } = useServices()
  const qc = useQueryClient()
  const [editing, setEditing] = useState<ChecklistItemInput | null>(null)
  const items = useQuery({ queryKey: ['checklist-items'], queryFn: () => checklists.listItems() })
  const assigns = useQuery({ queryKey: ['checklist-assignments'], queryFn: () => checklists.listAssignments() })
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const staff = people.data?.filter((p) => p.role === 'employee' && p.isActive) ?? []
  const assign = useMutation({
    mutationFn: (v: { itemId: string; employeeId: string; assigned: boolean }) => checklists.setAssignment(v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['checklist-assignments'] }),
  })
  const has = (itemId: string, employeeId: string) => assigns.data?.some((a) => a.itemId === itemId && a.employeeId === employeeId) ?? false
  return (
    <>
      <div className="mb-4"><Button onClick={() => setEditing(BLANK)}>New checklist item</Button></div>
      {editing && <ItemForm key={editing.id ?? 'new'} initial={editing} onDone={() => setEditing(null)} />}
      <ErrorBanner message={items.isError ? errorMessage(items.error) : assign.isError ? errorMessage(assign.error) : null} />
      {items.isPending && <Loading />}
      {items.isSuccess && items.data.length === 0 && <Empty title="No checklist items yet" hint="Create one, then choose who does it." />}
      <div className="space-y-3">
        {items.data?.map((i) => (
          <Card key={i.id} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-medium">{i.title}</span>{' '}
                {i.isRequired ? <Badge tone="red">Required</Badge> : <Badge>Optional</Badge>}{' '}
                {i.status !== 'active' && <Badge tone="amber">{i.status}</Badge>}
                <p className="text-sm text-slate-600">{describeRecurrence(i.recurrence)}{i.targetTime ? ` · by ${i.targetTime}` : ''}</p>
                {i.instructions && <p className="text-xs text-slate-500">{i.instructions}</p>}
              </div>
              <Button variant="secondary" onClick={() => setEditing({ ...i })}>Edit</Button>
            </div>
            <fieldset className="mt-3 flex flex-wrap gap-4 text-sm">
              <legend className="mb-1 text-xs font-medium uppercase text-slate-500">Assigned to</legend>
              {staff.length === 0 && <span className="text-slate-500">No active employees</span>}
              {staff.map((p) => (
                <label key={p.id} className="flex items-center gap-2">
                  <input type="checkbox" checked={has(i.id, p.id)} disabled={assign.isPending}
                    onChange={(e) => assign.mutate({ itemId: i.id, employeeId: p.id, assigned: e.target.checked })} />
                  {p.fullName}
                </label>
              ))}
            </fieldset>
          </Card>
        ))}
      </div>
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
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500"><tr><th className="px-4 py-2">Employee</th><th className="px-4 py-2">Item</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Done at</th></tr></thead>
            <tbody>
              {rows.data.map((o) => (
                <tr key={o.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-2">{o.employeeName ?? nameOf(o.employeeId)}</td>
                  <td className="px-4 py-2">{o.title} {!o.isRequired && <span className="text-xs text-slate-500">(optional)</span>}</td>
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
  const [tab, setTab] = useState<'items' | 'day' | 'exceptions'>('items')
  const tabs = [['items', 'Items'], ['day', 'Daily view'], ['exceptions', 'Early check-outs']] as const
  return (
    <>
      <PageHeader title="Checklists" />
      <div role="tablist" aria-label="Checklist sections" className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <Button key={k} role="tab" aria-selected={tab === k} variant={tab === k ? 'primary' : 'secondary'} onClick={() => setTab(k)}>{label}</Button>
        ))}
      </div>
      {tab === 'items' ? <Items /> : tab === 'day' ? <Day /> : <Exceptions />}
    </>
  )
}
