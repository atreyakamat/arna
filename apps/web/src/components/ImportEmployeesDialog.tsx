import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { EMPLOYEE_IMPORT_SAMPLE, planEmployeeImport, runEmployeeImport, type EmployeeImportOutcome } from '@arna/services'
import { istDate } from '@arna/business-logic'
import { Badge, Button, ErrorBanner } from './ui'
import { downloadText, readFileText } from '../lib/download'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const csvCell = (v: string) => `"${v.replace(/"/g, '""')}"`

/** Admin only: paste or upload JSON for many people, check every row, then create them. */
export function ImportEmployeesDialog({ onClose, onImported }: { onClose(): void; onImported(): void }) {
  const services = useServices()
  const { employees, schedules, workplaces, checklists } = services
  const lookups = useQuery({
    queryKey: ['import-lookups'],
    queryFn: async () => {
      const [shifts, places, items, people] = await Promise.all([schedules.listShifts(), workplaces.list(), checklists.listItems().then((all) => all.filter((i) => !i.ownerId)), employees.list()])
      return { shifts, workplaces: places, items, existingPhones: people.map((p) => p.phone) }
    },
  })
  const [text, setText] = useState('')
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<EmployeeImportOutcome[] | null>(null)
  const plan = useMemo(() => (checked && lookups.data ? planEmployeeImport(text, { ...lookups.data, today: istDate() }) : null), [checked, text, lookups.data])
  const valid = plan?.rows.filter((r) => r.input).length ?? 0

  async function run() {
    if (!plan) return
    setBusy(true); setError(null)
    try { setOutcome(await runEmployeeImport(services, plan)); onImported() }
    catch (e) { setError(errorMessage(e)) }
    finally { setBusy(false) }
  }
  const created = outcome?.filter((o) => o.result) ?? []
  const passwordsCsv = () =>
    ['Name,Phone,Employee ID,Temporary password,Starts on', ...created.map((o) => [o.name, o.phone, o.result!.details?.employeeCode ?? '', o.result!.temporaryPassword, o.result!.effectiveFrom].map(csvCell).join(','))].join('\n')

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="imp-title">
      <div className="my-6 w-full max-w-4xl rounded-xl bg-surface p-5 shadow-xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 id="imp-title" className="text-lg font-semibold">Import people (JSON)</h2>
            <p className="text-sm text-slate-500">Admin only. Each person gets an automatic employee ID; work days and duties start tomorrow.</p>
          </div>
          <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
        </div>
        <ErrorBanner message={error} />

        {!outcome ? (
          <>
            <p className="mb-2 text-xs text-slate-500">
              Fields per person: <code>fullName</code>, <code>phone</code>, <code>role</code> (employee or super_user), <code>jobTitle</code>, <code>department</code>, <code>joinedOn</code>, <code>email</code> (optional),
              {' '}<code>workplaces</code> (names), <code>workDays</code> (Mon–Sun), <code>shift</code> (hours, like 09:00-18:00), <code>duties</code> (checklist titles). Workplace and duty names must already exist.
            </p>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <input type="file" accept=".json,application/json,text/plain" aria-label="JSON file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setText(await readFileText(f)); setChecked(false) } }} />
              <Button type="button" variant="secondary" onClick={() => downloadText('people-sample.json', EMPLOYEE_IMPORT_SAMPLE, 'application/json')}>Download sample</Button>
            </div>
            <textarea aria-label="People JSON" rows={10} value={text} onChange={(e) => { setText(e.target.value); setChecked(false) }} placeholder={EMPLOYEE_IMPORT_SAMPLE}
              className="block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 font-mono text-xs" />
            <div className="mt-2 flex gap-2">
              <Button type="button" variant="secondary" disabled={!text.trim() || !lookups.data} onClick={() => setChecked(true)}>Check file</Button>
              <Button type="button" disabled={busy || valid === 0} onClick={() => void run()}>{busy ? 'Creating…' : `Create ${valid} account${valid === 1 ? '' : 's'}`}</Button>
            </div>
            {plan?.fatal && <p role="alert" className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-800">{plan.fatal}</p>}
            {plan && !plan.fatal && (
              <div className="mt-3 overflow-x-auto" aria-label="Import check">
                <p className="mb-2 text-sm"><b>{valid}</b> ready, <b className={plan.rows.length - valid ? 'text-red-700' : ''}>{plan.rows.length - valid}</b> with problems (skipped).</p>
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500"><tr><th className="px-2 py-1">#</th><th className="px-2 py-1">Person</th><th className="px-2 py-1">Check</th></tr></thead>
                  <tbody>
                    {plan.rows.map((r) => (
                      <tr key={r.row} className="border-b border-slate-100 align-top">
                        <td className="px-2 py-1">{r.row}</td>
                        <td className="px-2 py-1 font-medium">{r.label}</td>
                        <td className="px-2 py-1">{r.input ? <Badge tone="green">Ready</Badge> : <span className="text-red-700">{r.issues.join('; ')}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : (
          <div aria-label="Import result">
            <p className="mb-2 text-sm"><b>{created.length}</b> account{created.length === 1 ? '' : 's'} created, <b>{outcome.length - created.length}</b> not created.</p>
            {created.length > 0 && (
              <p className="mb-2 rounded bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Temporary passwords are shown only now. Download the list and share each one privately; every person must change theirs at first sign-in. Delete the file afterwards.
              </p>
            )}
            <div className="mb-2 flex gap-2">
              {created.length > 0 && <Button type="button" onClick={() => downloadText('new-people-passwords.csv', passwordsCsv(), 'text/csv;charset=utf-8')}>Download passwords (CSV)</Button>}
              <Button type="button" variant="secondary" onClick={onClose}>Done</Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500"><tr><th className="px-2 py-1">Person</th><th className="px-2 py-1">Phone</th><th className="px-2 py-1">ID</th><th className="px-2 py-1">Temporary password</th><th className="px-2 py-1">Notes</th></tr></thead>
                <tbody>
                  {outcome.map((o) => (
                    <tr key={o.row} className="border-b border-slate-100 align-top">
                      <td className="px-2 py-1 font-medium">{o.name}</td>
                      <td className="px-2 py-1 font-mono text-xs">{o.phone}</td>
                      <td className="px-2 py-1">{o.result?.details?.employeeCode ?? ''}</td>
                      <td className="px-2 py-1 font-mono">{o.result?.temporaryPassword ?? ''}</td>
                      <td className="px-2 py-1">{o.error ? <span className="text-red-700">{o.error}</span> : o.result?.warnings.length ? <span className="text-amber-800">{o.result.warnings.join('; ')}</span> : <Badge tone="green">Created</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
