import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ChecklistAssignment, ChecklistItem, ChecklistRecurrence, PersonTaskInput } from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading } from './ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { DAY_NAMES, describeRecurrence } from '../lib/recurrence'

const selectClass = 'mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm'
type Draft = { itemId: string | null; title: string; instructions: string; recurrence: ChecklistRecurrence; targetTime: string; isRequired: boolean }

/** What this person really gets: their own settings for a task win over the item's. */
const draftOf = (i: ChecklistItem, a: ChecklistAssignment): Draft => ({
  itemId: i.id, title: i.title, instructions: i.instructions ?? '', recurrence: a.recurrence ?? i.recurrence,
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
      <Field label="Instructions (optional)" value={v.instructions} maxLength={500} onChange={(e) => setV({ ...v, instructions: e.target.value })} />
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm font-medium text-slate-700">Repeats
          <select className={selectClass} value={r.kind} onChange={(e) => {
            const k = e.target.value
            setV({ ...v, recurrence: k === 'weekdays' ? { kind: 'weekdays', days: [1, 2, 3, 4, 5] } : k === 'weekly' ? { kind: 'weekly', day: 1 } : k === 'monthly' ? { kind: 'monthly', day: 1 } : { kind: 'daily' } })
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
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.isRequired} onChange={(e) => setV({ ...v, isRequired: e.target.checked })} /> Must be done before check-out</label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || invalid}>Save changes</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}

/** One person's own checklist: add, change and delete their repeating tasks. Nobody else's tasks appear here. */
export function PersonTasks({ employeeId, name }: Readonly<{ employeeId: string; name: string }>) {
  const { checklists } = useServices()
  const qc = useQueryClient()
  const items = useQuery({ queryKey: ['checklist-items'], queryFn: () => checklists.listItems() })
  const assigns = useQuery({ queryKey: ['checklist-assignments'], queryFn: () => checklists.listAssignments() })
  const [today, setToday] = useState(true)
  const [title, setTitle] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const refresh = () => Promise.all(['checklist-items', 'checklist-assignments', 'checklist-day'].map((k) => qc.invalidateQueries({ queryKey: [k] })))
  const save = useMutation({ mutationFn: (v: PersonTaskInput) => checklists.savePersonTask(v), onSuccess: refresh })
  const remove = useMutation({ mutationFn: (itemId: string) => checklists.removePersonTask({ employeeId, itemId, today }), onSuccess: () => { setDeleting(null); return refresh() } })

  const tasks = (assigns.data ?? []).filter((a) => a.employeeId === employeeId).flatMap((a) => {
    const item = items.data?.find((i) => i.id === a.itemId)
    return item && item.status !== 'inactive' && item.recurrence.kind !== 'as_required' ? [{ item, d: draftOf(item, a) }] : []
  }).sort((a, b) => (a.d.targetTime || '99').localeCompare(b.d.targetTime || '99') || a.d.title.localeCompare(b.d.title))

  const add = (e: FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    save.mutate({ employeeId, title, today }, { onSuccess: () => setTitle('') })
  }
  const fail = items.error ?? assigns.error ?? save.error ?? remove.error
  return (
    <Card className="p-0" >
      <section aria-label={`${name}'s checklist`}>
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">{name}&apos;s checklist <span className="text-sm font-normal text-slate-500">({tasks.length})</span></h2>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={today} onChange={(e) => setToday(e.target.checked)} /> Change today&apos;s list too</label>
          </div>
          <p className="text-xs text-slate-500">{today ? 'Adds, edits and deletes show today. Ticked tasks and past days stay as they were.' : 'Adds, edits and deletes start tomorrow. Today stays as it is.'}</p>
          <ErrorBanner message={fail ? errorMessage(fail) : null} />
          <form onSubmit={add} className="flex flex-wrap items-end gap-2" aria-label="Add task">
            <div className="min-w-48 grow"><Field label="New task" placeholder="e.g. Water the plants" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></div>
            <Button type="submit" disabled={!title.trim() || save.isPending}>Add task</Button>
          </form>
        </div>
        {(items.isPending || assigns.isPending) && <Loading />}
        {items.isSuccess && assigns.isSuccess && tasks.length === 0 && <div className="p-4"><Empty title="No tasks yet" hint={`Write ${name}'s first task above. Use Edit for the time or repeat days.`} /></div>}
        <ul>
          {tasks.map(({ item, d }) => (
            <li key={item.id} className="border-t border-slate-200 p-4">
              {editing === item.id ? (
                <TaskForm draft={d} busy={save.isPending} onCancel={() => setEditing(null)} onSave={(v) => save.mutate(
                  { employeeId, itemId: item.id, title: v.title, instructions: v.instructions || null, recurrence: v.recurrence, targetTime: v.targetTime || null, isRequired: v.isRequired, today },
                  { onSuccess: () => setEditing(null) })} />
              ) : (
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 grow">
                    <p className="break-words font-medium text-slate-900">{d.title} {!d.isRequired && <Badge>Optional</Badge>} {item.status === 'paused' && <Badge tone="amber">Paused</Badge>}</p>
                    <p className="text-sm text-slate-600">{describeRecurrence(d.recurrence)}{d.targetTime ? ` · by ${d.targetTime}` : ''}</p>
                    {d.instructions && <p className="text-sm text-slate-500">{d.instructions}</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {deleting === item.id ? (
                      <>
                        <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(item.id)}>Yes, delete</Button>
                        <Button variant="secondary" onClick={() => setDeleting(null)}>Keep</Button>
                      </>
                    ) : (
                      <>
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
      </section>
    </Card>
  )
}
