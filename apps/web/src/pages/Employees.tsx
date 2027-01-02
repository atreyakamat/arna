import { formatDateShort } from '@arna/business-logic'
import { Avatar } from '../components/Avatar'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { canManageAccount, isDeletedAccount, canManageLogin, isManagement, type AppRole } from '@arna/shared'
import { type Profile } from '@arna/validation'
import { AddEmployeeDialog, type Issued } from '../components/AddEmployeeDialog'
import { ImportEmployeesDialog } from '../components/ImportEmployeesDialog'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { useSession } from '../lib/session'

const ROLE_LABEL: Record<AppRole, string> = { admin: 'Admin', super_user: 'Super User', employee: 'Employee' }

export default function Employees() {
  const { employees, passwordResets } = useServices()
  const { session } = useSession()
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const isAdmin = session?.role === 'admin'
  const [issued, setIssued] = useState<(Issued & { reset?: boolean }) | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const requests = useQuery({ queryKey: ['password-resets'], queryFn: () => passwordResets.list(), enabled: isAdmin })
  const dismissRequest = useMutation({
    mutationFn: (id: string) => passwordResets.dismiss(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['password-resets'] }),
    onError: (e) => setActionError(errorMessage(e)),
  })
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

  const [deleting, setDeleting] = useState<string | null>(null)
  const remove = useMutation({
    mutationFn: (p: Profile) => employees.remove(p.id),
    onSuccess: () => { setDeleting(null); void qc.invalidateQueries() },
    onError: (e) => { setDeleting(null); setActionError(errorMessage(e)) },
  })

  const resetPassword = useMutation({
    mutationFn: (p: Profile) => employees.resetPassword(p.id),
    onSuccess: ({ profile, temporaryPassword }) => {
      setIssued({ name: profile.fullName, phone: profile.phone, password: temporaryPassword, reset: true })
      void refresh()
      void qc.invalidateQueries({ queryKey: ['password-resets'] })
    },
    onError: (e) => setActionError(errorMessage(e)),
  })

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (list.data ?? []).filter((p) => !isDeletedAccount(p)).filter((p) => !q || p.fullName.toLowerCase().includes(q) || p.phone.includes(q.replace(/\s/g, '')))
  }, [list.data, search])

  // Admin and Super Users have the same powers; only the Admin account is protected (service layer enforces too).
  const canAct = (p: Profile) => !!session && canManageAccount(session.role, p.role)
  // Deactivating and resetting two-step sign-in for a Super User are the Admin's (20 Dec 2026).
  const canToggle = (p: Profile) => !!session && canManageLogin(session.role, p.role) && p.id !== session.profileId

  return (
    <>
      <PageHeader title="Team" actions={<div className="flex gap-2">{isAdmin && <Button variant="secondary" onClick={() => setImporting(true)}>Import people</Button>}<Button onClick={() => { setAdding(true); setIssued(null) }}>Add employee</Button></div>} />
      <ErrorBanner message={actionError} />
      {issued && (
        <Card className="mb-4 border-green-300 bg-green-50">
          <p className="font-medium">{issued.reset ? `New temporary password for ${issued.name}` : `Account created for ${issued.name}`}</p>
          <p className="mt-1 text-sm">Phone: <b>{issued.phone}</b>{issued.employeeCode && <> · ID: <b>{issued.employeeCode}</b></>} · Temporary password: <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-base">{issued.password}</code></p>
          {issued.warning && <p role="alert" className="mt-1 text-sm text-amber-800">{issued.warning}</p>}
          {issued.effectiveFrom && <p className="mt-1 text-xs text-slate-600">Work days and tasks start on {formatDateShort(issued.effectiveFrom)}. Change their tasks under Checklists.</p>}
          <p className="mt-1 text-xs text-slate-600">Share this securely. It is shown only once and must be changed at first sign-in.</p>
          <Button variant="secondary" className="mt-3" onClick={() => setIssued(null)}>Done</Button>
        </Card>
      )}
      {isAdmin && (requests.data ?? []).some((r) => r.status === 'pending') && (
        <Card className="mb-4 border-amber-300 bg-amber-50">
          <p className="font-medium">Password requests</p>
          <p className="text-xs text-slate-600">These people asked for a new sign-in code. Generate one and send it to them privately. Their data and history stay.</p>
          <ul className="mt-2 divide-y divide-amber-200">
            {(requests.data ?? []).filter((r) => r.status === 'pending').map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><b>{r.employeeName}</b> <span className="text-sm text-slate-600">{r.employeePhone}</span></span>
                <span className="flex gap-2">
                  <Button disabled={resetPassword.isPending} onClick={() => { setActionError(null); setIssued(null); resetPassword.mutate({ id: r.employeeId } as Profile) }}>Generate new code</Button>
                  <Button variant="secondary" disabled={dismissRequest.isPending} onClick={() => { setActionError(null); dismissRequest.mutate(r.id) }}>Dismiss</Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {importing && isAdmin && <ImportEmployeesDialog onClose={() => setImporting(false)} onImported={() => void qc.invalidateQueries()} />}
      {adding && <AddEmployeeDialog onCancel={() => setAdding(false)} onCreated={(i) => { setAdding(false); setIssued(i); void qc.invalidateQueries(); }} />}

      <div className="mb-3">
        <Field label="Search" placeholder="Name or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {list.isPending && <Loading />}
      {list.isError && <ErrorBanner message={errorMessage(list.error)} />}
      {list.isSuccess && rows.length === 0 && <Empty title={search ? 'No matches' : 'No employees yet'} hint={search ? 'Try a different search.' : 'Add your first employee to get started.'} />}
      {list.isSuccess && rows.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="stack-phone w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
              <tr><th className="px-4 py-2">Name</th><th className="px-4 py-2">Phone</th><th className="px-4 py-2">Role</th><th className="px-4 py-2">Status</th><th className="px-4 py-2 text-right">Actions</th></tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-2 font-medium"><span className="flex items-center gap-3"><Avatar name={p.fullName} seed={p.id} ring={p.role !== 'employee'} /><Link to={`/employees/${p.id}/summary`} className="underline decoration-slate-300 underline-offset-2 hover:decoration-slate-900">{p.fullName}</Link></span></td>
                  <td className="px-4 py-2 font-mono text-xs">{p.phone}</td>
                  <td className="px-4 py-2">{ROLE_LABEL[p.role]}</td>
                  <td className="px-4 py-2">
                    {p.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="red">Deactivated</Badge>}{' '}
                    {p.mustChangePassword && <Badge tone="amber">Password pending</Badge>}
                  </td>
                  <td data-wide className="px-4 py-2 text-right">
                    <div className="flex justify-end gap-2">
                      {canToggle(p) && (
                        <Button variant={p.isActive ? 'danger' : 'secondary'} disabled={toggle.isPending}
                          onClick={() => { setActionError(null); toggle.mutate(p) }}>
                          {p.isActive ? 'Deactivate' : 'Reactivate'}
                        </Button>
                      )}
                      {isAdmin && !p.isActive && p.role !== 'admin' && (deleting === p.id ? (
                        <>
                          <span className="self-center text-xs text-slate-600">Delete for good? Past records stay.</span>
                          <Button variant="danger" disabled={remove.isPending} onClick={() => { setActionError(null); remove.mutate(p) }}>Yes, delete</Button>
                          <Button variant="secondary" onClick={() => setDeleting(null)}>No</Button>
                        </>
                      ) : (
                        <Button variant="danger" onClick={() => setDeleting(p.id)}>Delete</Button>
                      ))}
                      {isAdmin && canAct(p) && p.isActive && (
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
