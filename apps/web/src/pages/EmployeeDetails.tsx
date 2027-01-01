import { Avatar } from '../components/Avatar'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { canManageAccount, isDeletedAccount, type AppRole } from '@arna/shared'
import { istDate } from '@arna/business-logic'
import { EMPLOYMENT_STATUSES, EMPLOYMENT_STATUS_LABEL, SCHEDULE_MODES, SCHEDULE_MODE_LABEL, type EmployeeDetails as Details } from '@arna/validation'
import { AccountForm } from '../components/AccountForm'
import { OwnTaskRequests } from '../components/OwnTaskRequests'
import { PersonTasks } from '../components/PersonTasks'
import { DepartmentPicker } from '../components/DepartmentPicker'
import { Badge, Button, Card, ErrorBanner, Field, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { useSession } from '../lib/session'
import EmployeeSchedule from './schedules/EmployeeSchedule'

const ROLE_LABEL: Record<AppRole, string> = { admin: 'Admin', super_user: 'Super User', employee: 'Employee' }

type Form = { employeeCode: string; jobTitle: string; department: string; joinedOn: string; employmentStatus: Details['employmentStatus']; scheduleMode: NonNullable<Details['scheduleMode']>; contactEmail: string }
const toForm = (d: Details): Form => ({
  employeeCode: d.employeeCode ?? '', jobTitle: d.jobTitle ?? '', department: d.department ?? '', joinedOn: d.joinedOn ?? '', employmentStatus: d.employmentStatus, scheduleMode: d.scheduleMode ?? 'fixed', contactEmail: d.contactEmail ?? '',
})

export default function EmployeeDetails() {
  const { id = '' } = useParams()
  const { employees } = useServices()
  const { session } = useSession()
  const qc = useQueryClient()
  const profile = useQuery({ queryKey: ['employee', id], queryFn: () => employees.get(id) })
  const details = useQuery({ queryKey: ['employee-details', id], queryFn: () => employees.getDetails(id) })
  const [form, setForm] = useState<Form | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => { if (details.data) setForm(toForm(details.data)) }, [details.data])

  const save = useMutation({
    mutationFn: (f: Form) => employees.saveDetails(id, f),
    onSuccess: (d) => { setForm(toForm(d)); setSaved(true); void qc.invalidateQueries({ queryKey: ['employee-details', id] }) },
  })

  if (profile.isLoading || details.isLoading || !form) {
    return profile.isError || details.isError ? <ErrorBanner message={errorMessage(profile.error ?? details.error)} /> : <Loading />
  }
  const p = profile.data!
  const canEdit = !!session && canManageAccount(session.role, p.role)
  const set = (k: keyof Form) => (e: { target: { value: string } }) => { setSaved(false); setForm({ ...form, [k]: e.target.value } as Form) }

  function submit(e: FormEvent) {
    e.preventDefault()
    setSaved(false)
    save.mutate(form!)
  }

  return (
    <>
      <p className="mb-2 text-sm"><Link to="/employees" className="text-slate-600 underline">← Employees</Link></p>
      <div className="mb-2 flex items-center gap-4"><Avatar name={p.fullName} seed={p.id} size={56} ring={p.role !== 'employee'} /><div className="min-w-0 flex-1"><PageHeader title={p.fullName} /></div></div>

      <Card className="mb-4">
        <h2 className="mb-3 font-medium">Account</h2>
        <dl className="grid gap-3 text-sm sm:grid-cols-4">
          <div><dt className="text-slate-500">Phone</dt><dd className="font-mono">{isDeletedAccount(p) ? 'Account deleted' : p.phone}</dd></div>
          <div><dt className="text-slate-500">Role</dt><dd>{ROLE_LABEL[p.role]}</dd></div>
          <div><dt className="text-slate-500">Access</dt><dd>{p.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="red">Deactivated</Badge>}</dd></div>
          <div><dt className="text-slate-500">Password</dt><dd>{p.mustChangePassword ? <Badge tone="amber">Not changed yet</Badge> : <Badge tone="green">Set by employee</Badge>}</dd></div>
        </dl>
        {session?.role === 'admin' && !isDeletedAccount(p)
          ? <AccountForm key={p.id} person={p} />
          : <p className="mt-3 text-xs text-slate-500">Only the Admin can change name, number and role.</p>}
      </Card>

      {p.role === 'employee' && p.isActive && details.data?.scheduleMode !== 'flexible' && <div className="mb-4"><EmployeeSchedule employeeId={p.id} /></div>}

      {p.role === 'employee' && p.isActive && <div className="mb-4"><OwnTaskRequests employeeId={p.id} /><PersonTasks employeeId={p.id} name={p.fullName} /></div>}

      <Card>
        <h2 className="mb-3 font-medium">Work details</h2>
        <ErrorBanner message={save.isError ? errorMessage(save.error) : null} />
        {saved && <p role="status" className="mb-3 rounded bg-green-50 px-3 py-2 text-sm text-green-800">Saved.</p>}
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2" noValidate>
          <Field label="Employee code" hint="Assigned automatically; change only if you must. Must be unique." value={form.employeeCode} onChange={set('employeeCode')} disabled={!canEdit} maxLength={30} />
          <Field label="Job title" value={form.jobTitle} onChange={set('jobTitle')} disabled={!canEdit} maxLength={80} />
          <DepartmentPicker value={form.department} onChange={(v) => { setSaved(false); setForm({ ...form, department: v }) }} disabled={!canEdit} />
          <Field label="Email" type="email" hint="Used if they forget their password" value={form.contactEmail} onChange={set('contactEmail')} disabled={!canEdit} />
          <Field label="Date of joining" type="date" max={istDate()} value={form.joinedOn} onChange={set('joinedOn')} disabled={!canEdit} />
          <div className="text-sm">
            <label htmlFor="emp-status" className="font-medium text-slate-700">Employment status</label>
            <select id="emp-status" value={form.employmentStatus} onChange={set('employmentStatus')} disabled={!canEdit}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-slate-900 disabled:bg-slate-100">
              {EMPLOYMENT_STATUSES.map((s) => <option key={s} value={s}>{EMPLOYMENT_STATUS_LABEL[s]}</option>)}
            </select>
            <span className="mt-1 block text-xs text-slate-500">Informational. Sign-in access is controlled by Deactivate on the Employees list.</span>
          </div>
          {p.role === 'employee' && (
            <div className="text-sm">
              <label htmlFor="emp-mode" className="font-medium text-slate-700">How they work</label>
              <select id="emp-mode" value={form.scheduleMode} onChange={set('scheduleMode')} disabled={!canEdit}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-slate-900 disabled:bg-slate-100">
                {SCHEDULE_MODES.map((m) => <option key={m} value={m}>{SCHEDULE_MODE_LABEL[m]}</option>)}
              </select>
              <span className="mt-1 block text-xs text-slate-500">Fixed: has set work hours. Flexible: no schedule; Arna records the hours they work. Once someone has attendance, only the Admin can change this.</span>
            </div>
          )}
          {canEdit ? (
            <div className="sm:col-span-2"><Button type="submit" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save details'}</Button></div>
          ) : (
            <p className="text-sm text-slate-500 sm:col-span-2">Only the Admin can edit the Admin account.</p>
          )}
        </form>
      </Card>
    </>
  )
}
