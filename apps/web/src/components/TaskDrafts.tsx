import type { NewTask } from '@arna/services'
import { SubtaskEditor } from './Subtasks'
import { Button, Field } from './ui'

const GROUPS = [
  { kind: 'daily', title: 'Daily', add: 'Add daily task' },
  { kind: 'monthly', title: 'Monthly', add: 'Add monthly task' },
  { kind: 'as_required', title: 'As required (optional)', add: 'Add as required task' },
] as const

/** The new person's tasks while the account form is open: type, change or remove them before saving. */
export function TaskDrafts({ value, onChange }: Readonly<{ value: (NewTask & { key: number })[]; onChange: (v: (NewTask & { key: number })[]) => void }>) {
  const next = value.reduce((m, t) => Math.max(m, t.key), 0) + 1
  const set = (key: number, patch: Partial<NewTask>) => onChange(value.map((t) => (t.key === key ? { ...t, ...patch } : t)))
  return (
    <div className="space-y-4">
      {GROUPS.map((g) => {
        const rows = value.filter((t) => t.kind === g.kind)
        const add = () => onChange([...value, { key: next, kind: g.kind, title: '', ...(g.kind === 'monthly' ? { day: 15 } : {}) }])
        return (
          <div key={g.kind} className="space-y-2">
            <p className="text-sm font-medium text-slate-900">{g.title}</p>
            {rows.map((t, i) => (
              <div key={t.key} className="flex flex-wrap items-end gap-2">
                <div className="min-w-48 grow">
                  <Field label={`${g.title.replace(' (optional)', '')} task ${i + 1}`} value={t.title} maxLength={120} autoFocus={t.title === ''}
                    onChange={(e) => set(t.key, { title: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (t.title.trim()) add() } }} />
                </div>
                {g.kind === 'monthly' && (
                  <div className="w-24"><Field label="Day" type="number" min={1} max={31} value={t.day ?? ''} onChange={(e) => set(t.key, { day: Number(e.target.value) })} /></div>
                )}
                <Button type="button" variant="ghost" aria-label={`Remove ${t.title || 'empty task'}`} onClick={() => onChange(value.filter((x) => x.key !== t.key))}>Remove</Button>
                {t.title.trim() && (
                  <div className="w-full space-y-2 pl-3">
                    <Field label={`Description for task ${i + 1}`} value={t.description ?? ''} maxLength={500} onChange={(e) => set(t.key, { description: e.target.value })} />
                    <SubtaskEditor value={t.steps ?? []} onChange={(steps) => set(t.key, { steps })} />
                  </div>
                )}
              </div>
            ))}
            <Button type="button" variant="secondary" onClick={add}>{g.add}</Button>
          </div>
        )
      })}
    </div>
  )
}
