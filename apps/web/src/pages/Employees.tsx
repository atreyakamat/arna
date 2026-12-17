import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isManagement, type AppRole } from '@arna/shared'
import { type Profile } from '@arna/validation'
import { DepartmentPicker } from '../components/DepartmentPicker'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { useSession } from '../lib/session'

const ROLE_LABEL: Record<AppRole, string> = { admin: 'Admin', super_user: 'Super User', employee: 'Employee' }

export default function Employees() {
  const { employees } = useServices()
  const { session } = useSession()
  const isAdmin = session?.role === 'admin'
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [issued, setIssued] = useState<{ name: string; phone: string; password: string; reset?: boolean; warning?: string } | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const list = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const refresh = () => qc.invalidateQueries({ queryKey: ['employees'] })

  const toggle = useMutation({
    mutationFn: (p: Profile) => employees.setActive(p.id, !p.isActive),
    onSuccess: refresh,
    onError: (e) => setActionError(errorMessage(e)),
  })
  const resetMfa = useMutation({
    mutationFn: (p: Profile) => employees.resetMfa(p.id),
    onSuccess: refresh,
    onError: (e) => setActionError(errorMessage(e)),
  })

  const resetPassword = useMutation({
    mutationFn: (p: Profile) => employees.resetPassword(p.id),
    onSuccess: ({ profile, temporaryPassword }) => {
      setIssued({ name: profile.fullName, phone: profile.phone, password: temporaryPassword, reset: true })
      void refresh()
    },
    onError: (e) => setActionError(errorMessage(e)),
  })

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (list.data ?? []).filter((p) => !q || p.fullName.toLowerCase().includes(q) || p.phone.includes(q.replace(/\s/g, '')))
  }, [list.data, search])

  // A Super User may only act on employees; an Admin may act on everyone (service layer enforces too).
  const canAct = (p: Profile) => isAdmin || p.role === 'employee'
  const canToggle = (p: Profile) => canAct(p) && p.id !== session?.profileId

  return (
    <>
      <PageHeader title="Employees" actions={<Button onClick={() => { setAdding(true); setIssued(null) }}>Add employee</Button>} />
      <ErrorBanner message={actionError} />
      {issued && (
        <Card className="mb-4 border-green-300 bg-green-50">
          <p className="font-medium">{issued.reset ? `New temporary password for ${issued.name}` : `Account created for ${issued.name}`}</p>
          <p className="mt-1 text-sm">Phone: <b>{issued.phone}</b> · Temporary password: <code className="rounded bg-white px-1.5 py-0.5 font-mono text-base">{issued.password}</code></p>
          {issued.warning && <p role="alert" className="mt-1 text-sm text-amber-800">{issued.warning}</p>}
          <p className="mt-1 text-xs text-slate-600">Share this securely. It is shown only once and must be changed at first sign-in.</p>
          <Button variant="secondary" className="mt-3" onClick={() => setIssued(null)}>Done</Button>
        </Card>
      )}
      {adding && <AddEmployee isAdmin={isAdmin} onCancel={() => setAdding(false)} onCreated={(i) => { setAdding(false); setIssued(i); void refresh() }} />}

      <div className="mb-3">
        <Field label="Search" placeholder="Name or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {list.isPending && <Loading />}
      {list.isError && <ErrorBanner message={errorMessage(list.error)} />}
      {list.isSuccess && rows.length === 0 && <Empty title={search ? 'No matches' : 'No employees yet'} hint={search ? 'Try a different search.' : 'Add your first employee to get started.'} />}
      {list.isSuccess && rows.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr><th className="px-4 py-2">Name</th><th className="px-4 py-2">Phone</th><th className="px-4 py-2">Role</th><th className="px-4 py-2">Status</th><th className="px-4 py-2 text-right">Actions</th></tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-2 font-medium"><Link to={`/employees/${p.id}`} className="underline decoration-slate-300 underline-offset-2 hover:decoration-slate-900">{p.fullName}</Link></td>
                  <td className="px-4 py-2 font-mono text-xs">{p.phone}</td>
                  <td className="px-4 py-2">{ROLE_LABEL[p.role]}</td>
                  <td className="px-4 py-2">
                    {p.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="red">Deactivated</Badge>}{' '}
                    {p.mustChangePassword && <Badge tone="amber">Password pending</Badge>}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <div className="flex justify-end gap-2">
                      {canToggle(p) && (
                        <Button variant={p.isActive ? 'danger' : 'secondary'} disabled={toggle.isPending}
                          onClick={() => { setActionError(null); toggle.mutate(p) }}>
                          {p.isActive ? 'Deactivate' : 'Reactivate'}
                        </Button>
                      )}
                      {canAct(p) && p.isActive && (
                        <Button variant="secondary" disabled={resetPassword.isPending}
                          onClick={() => { setActionError(null); setIssued(null); resetPassword.mutate(p) }}>Reset password</Button>
                      )}
                      {isAdmin && isManagement(p.role) && (
                        <Button variant="secondary" disabled={resetMfa.isPending} onClick={() => { setActionError(null); resetMfa.mutate(p) }}>Reset MFA</Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  )
}

function AddEmployee({ isAdmin, onCancel, onCreated }: {
  isAdmin: boolean
  onCancel(): void
  onCreated(i: { name: string; phone: string; password: string; warning?: string }): void
}) {
  const { employees } = useServices()
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [role, setRole] = useState<AppRole>('employee')
  const [employeeCode, setEmployeeCode] = useState('')
  const [jobTitle, setJobTitle] = useState('')
  const [department, setDepartment] = useState('')
  const [joinedOn, setJoinedOn] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const { profile, temporaryPassword } = await employees.provision({ fullName, phone, role })
      let warning: string | undefined
      if (employeeCode || jobTitle || department || joinedOn) {
        try {
          await employees.saveDetails(profile.id, { employeeCode, jobTitle, department, joinedOn, employmentStatus: 'working' })
        } catch (err) {
          warning = `The account was created, but the work details were not saved (${errorMessage(err)}). Open the person and save them again.`
        }
      }
      onCreated({ name: profile.fullName, phone: profile.phone, password: temporaryPassword, warning })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="mb-4">
      <h2 className="mb-3 font-medium">New account</h2>
      <ErrorBanner message={error} />
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-3">
        <Field label="Full name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
        <Field label="Phone (+91)" inputMode="tel" placeholder="98765 43210" hint="10-digit Indian mobile number" value={phone} onChange={(e) => setPhone(e.target.value)} required />
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value as AppRole)} disabled={!isAdmin}
            className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2">
            <option value="employee">Employee</option>
            {isAdmin && <option value="super_user">Super User</option>}
          </select>
          <span className="mt-1 block text-xs text-slate-500">There is one Admin. Super Users can be added, all with the same access.</span>
        </label>
        <Field label="Job title" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} maxLength={80} />
        <DepartmentPicker value={department} onChange={setDepartment} />
        <Field label="Employee code" hint="Optional, must be unique, e.g. E-001" value={employeeCode} onChange={(e) => setEmployeeCode(e.target.value)} maxLength={30} />
        <Field label="Date of joining" type="date" value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} />
        <div className="flex gap-2 sm:col-span-3">
          <Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</Button>
          <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  )
}
