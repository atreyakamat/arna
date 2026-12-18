import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from './ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const NEW = '__new__'

/** Choose a department from the list, or create a new one on the spot. */
export function DepartmentPicker({ value, onChange, disabled }: { value: string; onChange(v: string): void; disabled?: boolean }) {
  const { departments } = useServices()
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['departments'], queryFn: () => departments.list() })
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function add() {
    setBusy(true)
    setError(null)
    try {
      const created = await departments.create(name)
      await qc.invalidateQueries({ queryKey: ['departments'] })
      onChange(created)
      setCreating(false)
      setName('')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="text-sm">
      <label htmlFor="dept" className="font-medium text-slate-700">Department</label>
      <select id="dept" value={creating ? NEW : value} disabled={disabled}
        onChange={(e) => { if (e.target.value === NEW) setCreating(true); else { setCreating(false); onChange(e.target.value) } }}
        className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-slate-900 focus:border-brand focus:outline-none disabled:bg-slate-50">
        <option value="">No department</option>
        {(list.data ?? []).map((d) => <option key={d} value={d}>{d}</option>)}
        {!disabled && <option value={NEW}>+ New department…</option>}
      </select>
      {list.isError && <span className="mt-1 block text-xs text-red-700">{errorMessage(list.error)}</span>}
      {creating && (
        <div className="mt-2">
          <label htmlFor="dept-new" className="text-xs font-medium text-slate-700">Type the new department name, then press Add</label>
          <div className="mt-1 flex gap-2">
            <input id="dept-new" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Front desk"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (name.trim() && !busy) void add() } }}
              className="block w-full rounded-md border border-slate-300 px-3 py-2" />
            <Button type="button" disabled={busy || !name.trim()} onClick={add}>{busy ? 'Adding…' : 'Add'}</Button>
          </div>
        </div>
      )}
      {error && <span role="alert" className="mt-1 block text-xs text-red-700">{error}</span>}
    </div>
  )
}
