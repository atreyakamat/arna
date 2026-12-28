import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AppRole } from '@arna/shared'
import type { Profile } from '@arna/validation'
import { Button, ErrorBanner, Field } from './ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

/** Name, mobile number and role, for the Admin. */
export function AccountForm({ person }: Readonly<{ person: Profile }>) {
  const { employees } = useServices()
  const qc = useQueryClient()
  const [fullName, setName] = useState(person.fullName)
  const [phone, setPhone] = useState(person.phone)
  const [role, setRole] = useState<AppRole>(person.role)
  const save = useMutation({
    mutationFn: () => employees.updateAccount(person.id, { fullName, phone, role }),
    onSuccess: (p) => { setName(p.fullName); setPhone(p.phone); void qc.invalidateQueries() },
  })
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate() }
  return (
    <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-3" noValidate>
      <div className="sm:col-span-3"><ErrorBanner message={save.isError ? errorMessage(save.error) : null} /></div>
      <Field label="Name" value={fullName} onChange={(e) => setName(e.target.value)} maxLength={120} />
      <Field label="Mobile number" type="tel" hint="The password stays the same" value={phone} onChange={(e) => setPhone(e.target.value)} />
      {person.role !== 'admin' && (
        <div className="text-sm">
          <label htmlFor="acc-role" className="font-medium text-slate-700">Role</label>
          <select id="acc-role" value={role} onChange={(e) => setRole(e.target.value as AppRole)}
            className="mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-slate-900">
            <option value="employee">Employee</option>
            <option value="super_user">Super User</option>
          </select>
        </div>
      )}
      <div className="sm:col-span-3"><Button type="submit" disabled={save.isPending || !fullName.trim()}>{save.isPending ? 'Saving…' : 'Save account'}</Button>
        {save.isSuccess && <span role="status" className="ml-3 text-sm text-green-800">Saved.</span>}</div>
    </form>
  )
}
