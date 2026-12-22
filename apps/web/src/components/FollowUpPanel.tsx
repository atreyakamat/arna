import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { istDate } from '@arna/business-logic'
import { MAX_OVERDUE_REMINDERS, type AssignedItem } from '@arna/validation'
import { Button, ErrorBanner, Field, Loading } from './ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

/** SOW 5.5 and 5.6 for one task: its reminder settings, the task it follows up, and a new linked follow-up task. */
export function FollowUpPanel({ item }: { item: AssignedItem }) {
  const { assigned } = useServices()
  const qc = useQueryClient()
  const [enabled, setEnabled] = useState(item.followUpEnabled)
  const [max, setMax] = useState(String(item.maxOverdueReminders))
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  const links = useQuery({ queryKey: ['assigned-links', item.id], queryFn: () => assigned.links(item.id) })
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['assigned-items'] }), qc.invalidateQueries({ queryKey: ['assigned-links'] })])
  const save = useMutation({
    mutationFn: () => assigned.setFollowUp({ id: item.id, enabled, maxOverdueReminders: Number(max) }),
    onSuccess: refresh,
  })
  const add = useMutation({
    mutationFn: () => assigned.createFollowUp({ parentId: item.id, title, dueDate: due || null }),
    onSuccess: () => { setTitle(''); setDue(''); return refresh() },
  })
  const err = save.isError ? save.error : add.isError ? add.error : links.isError ? links.error : null
  const name = item.assigneeName ?? 'the person'
  const canRemind = item.kind !== 'info'
  return (
    <div className="mt-3 space-y-4 rounded-md border border-slate-200 p-3 text-sm" aria-label="Follow-up">
      <ErrorBanner message={err ? errorMessage(err) : null} />
      {links.isPending && <Loading />}
      {links.data?.parent && <p className="font-medium text-slate-700">{`Follows up: ${links.data.parent.title}`}</p>}
      {links.data && links.data.followUps.length > 0 && (
        <div>
          <p className="font-medium text-slate-700">Follow-ups of this task</p>
          <ul className="list-disc pl-5 text-slate-600">
            {links.data.followUps.map((f) => <li key={f.id}>{f.title}{f.dueDate ? ` · due ${f.dueDate}` : ''}</li>)}
          </ul>
        </div>
      )}
      {canRemind && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
          <p className="font-medium text-slate-700">Reminders</p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span>Remind {name} about the deadline</span>
          </label>
          <p className="text-xs text-slate-500">A heads-up the day before, a message on the day, then reminders while it is overdue. They arrive on the phone during {name}&apos;s working hours only, never at night. {item.dueDate ? '' : 'This task has no deadline, so nothing is sent.'}</p>
          <label className="block">
            <span className="font-medium text-slate-700">Overdue reminders</span>
            <select value={max} disabled={!enabled} onChange={(e) => setMax(e.target.value)} className="mt-1 block w-40 rounded-lg border border-slate-300 bg-surface px-3 py-2 disabled:bg-slate-100">
              {Array.from({ length: MAX_OVERDUE_REMINDERS + 1 }, (_, n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <p className="text-xs text-slate-500">Management is told once when the task goes overdue.</p>
          <Button type="submit" variant="secondary" disabled={save.isPending}>Save reminders</Button>
        </form>
      )}
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (title.trim()) add.mutate() }}>
        <p className="font-medium text-slate-700">Add a follow-up task for {name}</p>
        <Field label="Follow-up title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        <Field label="Follow-up due date" type="date" min={istDate()} value={due} onChange={(e) => setDue(e.target.value)} />
        <Button type="submit" disabled={add.isPending || title.trim().length === 0}>Add follow-up</Button>
      </form>
    </div>
  )
}
