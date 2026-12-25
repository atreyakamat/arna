import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { istDate } from '@arna/business-logic'
import type { AssignedItem } from '@arna/validation'
import { Button, ErrorBanner, Field } from './ui'
import { SubtaskEditor } from './Subtasks'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

/** Change a task after giving it. The person is told. */
export function EditTask({ item, onDone }: { item: AssignedItem; onDone: () => void }) {
  const { assigned } = useServices()
  const qc = useQueryClient()
  const [title, setTitle] = useState(item.title)
  const [details, setDetails] = useState(item.details ?? '')
  const [steps, setSteps] = useState(item.steps ?? [])
  const [due, setDue] = useState(item.dueDate ?? '')
  const [urgent, setUrgent] = useState(item.priority === 'high')
  const [required, setRequired] = useState(item.isRequired)
  const save = useMutation({
    mutationFn: () => assigned.update({ id: item.id, title, details: details.trim() || null, dueDate: due || null, priority: urgent ? 'high' : 'normal', isRequired: required, steps }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['assigned-items'] }); onDone() },
  })
  return (
    <form aria-label="Edit task" className="mt-3 grid gap-2 border-t border-slate-200 pt-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
      <div className="sm:col-span-2"><ErrorBanner message={save.isError ? errorMessage(save.error) : null} /></div>
      <Field label="Title" value={title} maxLength={120} required onChange={(e) => setTitle(e.target.value)} />
      <Field label="Deadline" type="date" value={due} min={istDate()} onChange={(e) => setDue(e.target.value)} />
      <div className="sm:col-span-2"><Field label="Description" value={details} maxLength={1000} onChange={(e) => setDetails(e.target.value)} /></div>
      {item.kind !== 'info' && <div className="sm:col-span-2"><SubtaskEditor value={steps} onChange={setSteps} /></div>}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />Urgent</label>
      {item.kind !== 'info' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />Required: managers are told if it is left at check-out</label>}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" disabled={save.isPending || !title.trim()}>Save changes</Button>
        <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  )
}
