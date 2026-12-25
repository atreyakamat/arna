import { Button } from './ui'

/** One box per subtask. Blank boxes are ignored when saved. */
export function SubtaskEditor({ value, onChange }: Readonly<{ value: string[]; onChange: (v: string[]) => void }>) {
  const add = () => { if (value.length < 30) onChange([...value, '']) }
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-xs font-medium text-slate-600">Subtasks (optional)</legend>
      {value.map((step, i) => (
        // a plain ordered list: position is the identity
        <div key={i} className="flex items-center gap-2">
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-amber-500" />
          <input aria-label={`Subtask ${i + 1}`} value={step} maxLength={120} autoFocus={step === ''} placeholder="For example: Master bedroom"
            className="block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm"
            onChange={(e) => onChange(value.map((x, n) => (n === i ? e.target.value : x)))}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
          <Button type="button" variant="ghost" aria-label={`Remove subtask ${i + 1}`} onClick={() => onChange(value.filter((_, n) => n !== i))}>✕</Button>
        </div>
      ))}
      <Button type="button" variant="ghost" onClick={add}>+ Add subtask</Button>
    </fieldset>
  )
}

/** Subtasks under a task, showing which are done. */
export function SubtaskList({ steps, done = [] }: Readonly<{ steps?: string[]; done?: string[] }>) {
  if (!steps?.length) return null
  return (
    <ul aria-label="Subtasks" className="mt-1.5 space-y-1 border-l-2 border-slate-200 pl-3 text-sm">
      {steps.map((s) => (
        <li key={s} className={done.includes(s) ? 'text-slate-500 line-through' : 'text-slate-700'}>
          <span aria-hidden className="mr-1.5">{done.includes(s) ? '✓' : '○'}</span>{s}
          {done.includes(s) && <span className="sr-only"> (done)</span>}
        </li>
      ))}
    </ul>
  )
}
