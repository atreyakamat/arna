import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { HOLIDAY_IMPORT_SAMPLE, planHolidayImport, runHolidayImport } from '@arna/services'
import { Button, Card, ErrorBanner } from './ui'
import { downloadText, readFileText } from '../lib/download'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

/** Admin only: paste or upload a CSV (date,name), check it, then import. */
export function ImportHolidays({ existingDates }: { existingDates: string[] }) {
  const services = useServices()
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const plan = useMemo(() => (checked ? planHolidayImport(text, existingDates) : null), [checked, text, existingDates])

  async function run() {
    if (!plan) return
    setBusy(true); setError(null); setDone(null)
    try {
      const r = await runHolidayImport(services, plan)
      setDone(`${r.added} holiday${r.added === 1 ? '' : 's'} added${r.failed.length ? `, ${r.failed.length} failed: ${r.failed.map((f) => f.message).join('; ')}` : ''}.`)
      setText(''); setChecked(false)
      await Promise.all([qc.invalidateQueries({ queryKey: ['holidays'] }), qc.invalidateQueries({ queryKey: ['preview'] })])
    } catch (e) {
      setError(errorMessage(e))
    } finally { setBusy(false) }
  }

  return (
    <Card>
      <h2 className="mb-1 font-medium">Import holidays from CSV <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-normal text-slate-600">Admin only</span></h2>
      <p className="mb-3 text-xs text-slate-500">Two columns: <code>date,name</code>. Dates as 2027-01-26 or 26/01/2027. Dates already in the calendar are left alone. You see a check before anything is saved.</p>
      <ErrorBanner message={error} />
      {done && <p role="status" className="mb-3 rounded bg-green-50 px-3 py-2 text-sm text-green-800">{done}</p>}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <label className="text-sm">
          <span className="sr-only">CSV file</span>
          <input type="file" accept=".csv,text/csv,text/plain" aria-label="CSV file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setText(await readFileText(f)); setChecked(false); setDone(null) } }} />
        </label>
        <Button type="button" variant="secondary" onClick={() => downloadText('holidays-sample.csv', HOLIDAY_IMPORT_SAMPLE, 'text/csv;charset=utf-8')}>Download sample</Button>
      </div>
      <textarea aria-label="Holidays CSV" rows={6} value={text} onChange={(e) => { setText(e.target.value); setChecked(false); setDone(null) }} placeholder={'date,name\n2027-01-26,Republic Day'}
        className="block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 font-mono text-xs" />
      <div className="mt-2 flex gap-2">
        <Button type="button" variant="secondary" disabled={!text.trim()} onClick={() => { setChecked(true); setDone(null); setError(null) }}>Check file</Button>
        <Button type="button" disabled={busy || !plan || plan.add.length === 0} onClick={() => void run()}>{busy ? 'Importing…' : plan ? `Import ${plan.add.length} holiday${plan.add.length === 1 ? '' : 's'}` : 'Import'}</Button>
      </div>
      {plan && (
        <div className="mt-3 text-sm" aria-label="Import check">
          <p><b>{plan.add.length}</b> to add{plan.existing.length > 0 && <>, <b>{plan.existing.length}</b> already in the calendar (skipped)</>}{plan.issues.length > 0 && <>, <b className="text-red-700">{plan.issues.length}</b> with problems (skipped)</>}.</p>
          {plan.issues.length > 0 && <ul className="mt-1 list-disc pl-5 text-red-700">{plan.issues.map((i) => <li key={`${i.row}-${i.message}`}>Line {i.row}: {i.message}</li>)}</ul>}
          {plan.add.length > 0 && <ul className="mt-2 grid gap-1 sm:grid-cols-2">{plan.add.slice(0, 40).map((h) => <li key={h.date}><span className="font-mono text-xs">{h.date}</span> · {h.name}</li>)}</ul>}
        </div>
      )}
    </Card>
  )
}
