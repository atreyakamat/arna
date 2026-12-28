import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addDays, istDate } from '@arna/business-logic'
import { taskStartsToday } from '@arna/shared'
import { describeTaskChange, describeTaskRule } from '@arna/services'
import type { ChecklistAssignment, ChecklistItem, ChecklistRecurrence, PersonTaskInput } from '@arna/validation'
import { Badge, Button, Card, ErrorBanner, Field, Loading } from './ui'
import { SubtaskEditor, SubtaskList } from './Subtasks'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { useSession } from '../lib/session'
import { DAY_NAMES } from '../lib/recurrence'

const selectClass = 'mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm'
const fmtDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' })
const day = (d: string) => fmtDay.format(new Date(`${d}T00:00:00Z`))
const fmtAt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

const SECTIONS = [
  { kind: 'daily', title: 'Daily', hint: 'Every working day' },
  { kind: 'monthly', title: 'Monthly', hint: 'Once a month, the 15th unless you change it. All monthly tasks show in their daily list on the 15th' },
  { kind: 'as_required', title: 'As required (optional)', hint: 'Shows only when you press Send today' },
] as const
type Kind = (typeof SECTIONS)[number]['kind']
const kindOf = (r: ChecklistRecurrence): Kind => (r.kind === 'monthly' || r.kind === 'as_required' ? r.kind : 'daily')

/** The rule a task gets when it is moved to another list; monthly starts on the 15th. */
const ruleFor = (kind: Kind): ChecklistRecurrence => (kind === 'monthly' ? { kind, day: 15 } : { kind })

type Draft = { title: string; instructions: string; steps: string[]; recurrence: ChecklistRecurrence; targetTime: string; isRequired: boolean }
/** What this person really gets: their own settings for a task win over the item's. */
const draftOf = (i: ChecklistItem, a: ChecklistAssignment): Draft => ({
  title: i.title, instructions: i.instructions ?? '', steps: i.steps ?? [], recurrence: a.recurrence ?? i.recurrence,
  targetTime: a.targetTime ?? i.targetTime ?? '', isRequired: a.isRequired ?? i.isRequired,
})

function TaskForm({ draft, busy, onSave, onCancel }: { draft: Draft; busy: boolean; onSave: (d: Draft) => void; onCancel: () => void }) {
  const [v, setV] = useState(draft)
  const r = v.recurrence
  const invalid = !v.title.trim() || (r.kind === 'weekdays' && r.days.length === 0)
  const submit = (e: FormEvent) => { e.preventDefault(); if (!invalid) onSave(v) }
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3" aria-label="Change task" noValidate>
      <Field label="Task" value={v.title} maxLength={120} onChange={(e) => setV({ ...v, title: e.target.value })} />
      <Field label="Description" value={v.instructions} maxLength={500} onChange={(e) => setV({ ...v, instructions: e.target.value })} />
      <SubtaskEditor value={v.steps} onChange={(steps) => setV({ ...v, steps })} />
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm font-medium text-slate-700">Goes in
          <select className={selectClass} value={kindOf(r)} onChange={(e) => setV({ ...v, recurrence: ruleFor(e.target.value as Kind) })}>
            <option value="daily">Daily</option>
            <option value="monthly">Monthly</option>
            <option value="as_required">As required</option>
          </select>
        </label>
        {kindOf(r) === 'daily' && (
          <label className="text-sm font-medium text-slate-700">Repeats
            <select className={selectClass} value={r.kind} onChange={(e) => {
              const k = e.target.value
              setV({ ...v, recurrence: k === 'weekdays' ? { kind: 'weekdays', days: [1, 2, 3, 4, 5] } : k === 'weekly' ? { kind: 'weekly', day: 1 } : { kind: 'daily' } })
            }}>
              <option value="daily">Every working day</option>
              <option value="weekdays">Chosen weekdays</option>
              <option value="weekly">Once a week</option>
            </select>
          </label>
        )}
        {r.kind === 'weekly' && (
          <label className="text-sm font-medium text-slate-700">Day
            <select className={selectClass} value={r.day} onChange={(e) => setV({ ...v, recurrence: { kind: 'weekly', day: Number(e.target.value) } })}>
              {DAY_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
            </select>
          </label>
        )}
        {r.kind === 'monthly' && (
          <Field label="Day of month" type="number" min={1} max={31} value={r.day} onChange={(e) => setV({ ...v, recurrence: { kind: 'monthly', day: Number(e.target.value) } })} />
        )}
        <Field label="Time (optional)" type="time" value={v.targetTime} onChange={(e) => setV({ ...v, targetTime: e.target.value })} />
      </div>
      {r.kind === 'weekdays' && (
        <fieldset className="flex flex-wrap gap-3 text-sm"><legend className="font-medium text-slate-700">Days</legend>
          {DAY_NAMES.map((n, i) => (
            <label key={n} className="flex items-center gap-1">
              <input type="checkbox" checked={r.days.includes(i)} onChange={() => setV({ ...v, recurrence: { kind: 'weekdays', days: r.days.includes(i) ? r.days.filter((x) => x !== i) : [...r.days, i] } })} /> {n}
            </label>
          ))}
        </fieldset>
      )}
      {r.kind !== 'as_required' && (
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.isRequired} onChange={(e) => setV({ ...v, isRequired: e.target.checked })} /> Required: managers are told if it is left at check-out</label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || invalid}>Save changes</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}

type NewOne = { title: string; instructions: string | null; steps: string[]; recurrence: ChecklistRecurrence }

function AddRow({ kind, busy, onAdd }: { kind: Kind; busy: boolean; onAdd: (task: NewOne, done: () => void) => void }) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [steps, setSteps] = useState<string[]>([])
  const [monthDay, setMonthDay] = useState('15') // the monthly task day
  const n = Number(monthDay)
  const ok = !!title.trim() && (kind !== 'monthly' || (Number.isInteger(n) && n >= 1 && n <= 31))
  const name = kind === 'as_required' ? 'as required' : kind
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (ok) onAdd({ title, instructions: description.trim() || null, steps, recurrence: kind === 'monthly' ? { kind, day: n } : { kind } },
      () => { setTitle(''); setDescription(''); setSteps([]) })
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2" aria-label={`Add ${name} task`} noValidate>
      <div className="min-w-48 grow"><Field label={`New ${name} task`} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></div>
      {kind === 'monthly' && <div className="w-24"><Field label="Day" type="number" min={1} max={31} value={monthDay} onChange={(e) => setMonthDay(e.target.value)} /></div>}
      <Button type="submit" disabled={!ok || busy}>Add {name} task</Button>
      {title.trim() && (
        <div className="w-full space-y-2">
          <Field label="Description" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
          <SubtaskEditor value={steps} onChange={setSteps} />
        </div>
      )}
    </form>
  )
}

/** One person's own checklist: daily, monthly and as-required tasks, with the record of every change. */
export function PersonTasks({ employeeId, name }: Readonly<{ employeeId: string; name: string }>) {
  const { checklists } = useServices()
  const { session } = useSession()
  const qc = useQueryClient()
  const items = useQuery({ queryKey: ['checklist-items'], queryFn: () => checklists.listItems() })
  const assigns = useQuery({ queryKey: ['checklist-assignments'], queryFn: () => checklists.listAssignments() })
  const changes = useQuery({ queryKey: ['checklist-changes', employeeId], queryFn: () => checklists.listTaskChanges(employeeId) })
  const [editing, setEditing] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [sent, setSent] = useState('')
  const refresh = () => Promise.all(['checklist-items', 'checklist-assignments', 'checklist-changes', 'checklist-day'].map((k) => qc.invalidateQueries({ queryKey: [k] })))
  // refreshed after a failure too: if only the answer was lost, the list still shows what was really saved
  const save = useMutation({ mutationFn: (v: PersonTaskInput) => checklists.savePersonTask(v), onSuccess: refresh, onError: refresh })
  const remove = useMutation({ mutationFn: (itemId: string) => checklists.removePersonTask({ employeeId, itemId }), onSuccess: () => { setDeleting(null); return refresh() }, onError: refresh })
  const send = useMutation({
    mutationFn: (itemId: string) => checklists.sendAsRequired({ itemId, employeeIds: [employeeId] }),
    onSuccess: (r) => { setSent(r.sent ? 'Sent for today.' : r.already ? 'Already on today\'s list.' : 'Not sent: not working today.'); return refresh() },
  })

  const tasks = (assigns.data ?? []).filter((a) => a.employeeId === employeeId).flatMap((a) => {
    const item = items.data?.find((i) => i.id === a.itemId)
    return item && item.status !== 'inactive' ? [{ item, a, d: draftOf(item, a) }] : []
  }).sort((a, b) => (a.d.targetTime || '99').localeCompare(b.d.targetTime || '99') || a.d.title.localeCompare(b.d.title))
  const today = istDate()
  const tomorrow = addDays(today, 1)
  const fail = items.error ?? assigns.error ?? save.error ?? remove.error ?? send.error ?? changes.error

  return (
    <Card className="p-0">
      <section aria-label={`${name}'s checklist`}>
        <div className="space-y-1 p-4">
          <h2 className="font-medium">{name}&apos;s checklist</h2>
          <p className="text-sm text-slate-500">Add, edit or delete below. {taskStartsToday(session?.role, today) ? 'Changes show today. A task already done today stays on the list.' : `Changes start tomorrow (${day(tomorrow)}); today’s list stays the same.`}</p>
          <ErrorBanner message={fail ? errorMessage(fail) : null} />
          {sent && <p role="status" className="text-sm text-slate-600">{sent}</p>}
        </div>
        {(items.isPending || assigns.isPending) && <Loading />}
        {SECTIONS.map((s) => {
          const list = tasks.filter((t) => kindOf(t.d.recurrence) === s.kind)
          return (
            <div key={s.kind} className="space-y-3 border-t border-slate-200 p-4">
              <div>
                <h3 className="font-medium text-slate-900">{s.title} <span className="text-sm font-normal text-slate-500">({list.length})</span></h3>
                <p className="text-xs text-slate-500">{s.hint}</p>
              </div>
              <ul className="divide-y divide-slate-100">
                {list.map(({ item, a, d }) => (
                  <li key={item.id} className="py-2">
                    {editing === item.id ? (
                      <TaskForm draft={d} busy={save.isPending} onCancel={() => setEditing(null)} onSave={(v) => save.mutate(
                        { employeeId, itemId: item.id, title: v.title, instructions: v.instructions || null, steps: v.steps, recurrence: v.recurrence, targetTime: v.targetTime || null, isRequired: v.isRequired },
                        { onSuccess: () => setEditing(null) })} />
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 grow">
                          <p className="break-words text-slate-900">{d.title} {!d.isRequired && s.kind !== 'as_required' && <Badge>Optional</Badge>} {a.startsOn && a.startsOn > today && <Badge tone="blue">From {day(a.startsOn)}</Badge>}</p>
                          {(d.recurrence.kind !== 'daily' && d.recurrence.kind !== 'as_required') || d.targetTime ? (
                            <p className="text-xs text-slate-500">{describeTaskRule(d.recurrence)}{d.targetTime ? ` · by ${d.targetTime}` : ''}</p>
                          ) : null}
                          {d.instructions && <p className="text-xs text-slate-500">{d.instructions}</p>}
                {editing !== item.id && <SubtaskList steps={d.steps} />}
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-2">
                          {deleting === item.id ? (
                            <>
                              <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(item.id)}>Yes, delete</Button>
                              <Button variant="secondary" onClick={() => setDeleting(null)}>Keep</Button>
                            </>
                          ) : (
                            <>
                              {s.kind === 'as_required' && <Button variant="secondary" disabled={send.isPending} aria-label={`Send ${d.title} today`} onClick={() => { setSent(''); send.mutate(item.id) }}>Send today</Button>}
                              <Button variant="secondary" aria-label={`Edit ${d.title}`} onClick={() => { setEditing(item.id); setDeleting(null) }}>Edit</Button>
                              <Button variant="secondary" aria-label={`Delete ${d.title}`} onClick={() => setDeleting(item.id)}>Delete</Button>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              <AddRow kind={s.kind} busy={save.isPending} onAdd={(task, done) => save.mutate({ employeeId, ...task }, { onSuccess: done })} />
            </div>
          )
        })}
        <details className="border-t border-slate-200 p-4 text-sm">
          <summary className="cursor-pointer font-medium text-slate-900">Change history ({changes.data?.length ?? 0})</summary>
          <ul className="mt-2 space-y-2">
            {(changes.data ?? []).map((c) => (
              <li key={c.id}>
                <p className="break-words text-slate-900">{describeTaskChange(c)}</p>
                <p className="text-xs text-slate-500">{fmtAt.format(new Date(c.at))} · {c.actorName} · from {day(c.effectiveOn)}</p>
              </li>
            ))}
          </ul>
        </details>
      </section>
    </Card>
  )
}
