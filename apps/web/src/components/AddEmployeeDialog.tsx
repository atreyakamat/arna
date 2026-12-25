import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { istDate, parseCoordinates } from '@arna/business-logic'
import { newWeek, onboardEmployee, weekHours, type NewTask } from '@arna/services'
import type { AppRole } from '@arna/shared'
import { SCHEDULE_MODES, SCHEDULE_MODE_LABEL, type ScheduleMode } from '@arna/validation'
import { DepartmentPicker } from './DepartmentPicker'
import { HoursFields } from './HoursFields'
import { TaskDrafts } from './TaskDrafts'
import { Button, ErrorBanner, Field, PhoneField } from './ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { useSession } from '../lib/session'

export interface Issued { name: string; phone: string; password: string; warning?: string; employeeCode?: string; effectiveFrom?: string }

/**
 * The one place to create a person: account, work details, workplaces, their own work hours and tasks.
 * The employee ID is assigned automatically. Work days start tomorrow.
 */
export function AddEmployeeDialog({ onCancel, onCreated }: { onCancel(): void; onCreated(i: Issued): void }) {
  const services = useServices()
  const { workplaces } = services
  const qc = useQueryClient()
  const [newPlace, setNewPlace] = useState(false)
  const places = useQuery({ queryKey: ['workplaces'], queryFn: () => workplaces.list() })

  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [role, setRole] = useState<AppRole>('employee')
  const isAdmin = useSession().session?.role === 'admin'
  const [jobTitle, setJobTitle] = useState('')
  const [department, setDepartment] = useState('')
  const [joinedOn, setJoinedOn] = useState('')
  const [email, setEmail] = useState('')
  const [placeIds, setPlaceIds] = useState<string[]>([])
  const [week, setWeek] = useState(newWeek)
  const [mode, setMode] = useState<ScheduleMode>('fixed')
  const [tasks, setTasks] = useState<(NewTask & { key: number })[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const isEmployee = role === 'employee'

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await onboardEmployee(services, {
        fullName, phone, role, jobTitle, department, joinedOn, email,
        workplaceIds: isEmployee ? placeIds : [],
        scheduleMode: isEmployee ? mode : 'fixed',
        week: isEmployee && mode === 'fixed' ? weekHours(week) : [],
        tasks: isEmployee ? tasks : [],
      })
      onCreated({
        name: r.profile.fullName, phone: r.profile.phone, password: r.temporaryPassword,
        employeeCode: r.details?.employeeCode ?? undefined, effectiveFrom: r.effectiveFrom,
        warning: r.warnings.length ? `The account was created, but: ${r.warnings.join('; ')}. Open the person to finish these.` : undefined,
      })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const fieldset = 'rounded-lg border border-slate-200 p-4'
  const legend = 'px-1 text-sm font-semibold text-slate-800'
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="add-title">
      <div className="my-6 w-full max-w-3xl rounded-xl bg-surface p-5 shadow-xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 id="add-title" className="text-lg font-semibold">New account</h2>
            <p className="text-sm text-slate-500">Everything for a new person in one place. The employee ID is assigned automatically.</p>
          </div>
          <Button type="button" variant="secondary" onClick={onCancel}>Close</Button>
        </div>
        <ErrorBanner message={error} />
        <form onSubmit={submit} className="space-y-4">
          <fieldset className={fieldset}>
            <legend className={legend}>Account</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Full name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
              <PhoneField label="Phone number" hint="10-digit Indian mobile number; +91 is added for you" value={phone} onChange={setPhone} required />
              <label className="block text-sm">
                <span className="font-medium text-slate-700">Role</span>
                <select value={role} onChange={(e) => setRole(e.target.value as AppRole)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2">
                  <option value="employee">Employee</option>
                  {isAdmin && <option value="super_user">Super User</option>}
                </select>
                <span className="mt-1 block text-xs text-slate-500">{isAdmin ? 'Super Users have the same access as the Admin. There is one Admin.' : 'Only the Admin adds Super Users.'}</span>
              </label>
            </div>
          </fieldset>

          <fieldset className={fieldset}>
            <legend className={legend}>Work details</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Job title" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} maxLength={80} />
              <DepartmentPicker value={department} onChange={setDepartment} />
              <Field label="Email (optional)" type="email" autoComplete="off" hint="Used if they forget their password" value={email} onChange={(e) => setEmail(e.target.value)} />
              <Field label="Date of joining" type="date" max={istDate()} value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} />
            </div>
            <p className="mt-2 text-xs text-slate-500">Employee ID: <b>assigned automatically</b> (E-001, E-002 …) when you create the account.</p>
          </fieldset>

          {isEmployee && (
            <>
              <fieldset className={fieldset}>
                <legend className={legend}>Where they work</legend>
                {places.isSuccess && (places.data ?? []).length === 0 && <p className="text-sm text-slate-500">No workplaces yet. Add one here.</p>}
                <div className="grid gap-1 sm:grid-cols-2">
                  {(places.data ?? []).filter((w) => w.isActive).map((w) => (
                    <label key={w.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={placeIds.includes(w.id)} onChange={() => setPlaceIds(toggle(placeIds, w.id))} /> {w.name}
                    </label>
                  ))}
                </div>
                {newPlace
                  ? <QuickWorkplace onCancel={() => setNewPlace(false)} onCreated={(id) => { setNewPlace(false); setPlaceIds((p) => [...p, id]); void qc.invalidateQueries({ queryKey: ['workplaces'] }) }} />
                  : <button type="button" className="mt-2 text-sm text-brand-ink underline" onClick={() => setNewPlace(true)}>+ New workplace</button>}
              </fieldset>

              <fieldset className={fieldset}>
                <legend className={legend}>How they work</legend>
                <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="How they work">
                  {SCHEDULE_MODES.map((m) => (
                    <label key={m} className={`cursor-pointer rounded-lg border px-3 py-2 text-sm ${mode === m ? 'border-brand bg-brand-soft' : 'border-slate-300'}`}>
                      <input type="radio" name="schedule-mode" className="mr-2" checked={mode === m} onChange={() => setMode(m)} />
                      <span className="font-medium">{SCHEDULE_MODE_LABEL[m]}</span>
                      <span className="mt-1 block text-xs text-slate-500">
                        {m === 'fixed' ? 'Set work days and hours. Arna checks they arrive on time and are on track.' : 'No schedule: they check in and out when they work, such as managers and reservations. Arna records the hours. They are never marked late or absent.'}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {mode === 'fixed' && (
              <fieldset className={fieldset}>
                <legend className={legend}>Their work hours</legend>
                <HoursFields value={week} onChange={setWeek} />
                <p className="mt-1 text-xs text-slate-500">Starts tomorrow. You can change this later on their page.</p>
              </fieldset>
              )}

              <fieldset className={fieldset}>
                <legend className={legend}>Their tasks</legend>
                <TaskDrafts value={tasks} onChange={setTasks} />
                <p className="mt-2 text-xs text-slate-500">Only this person gets these. They start on the first work day.</p>
              </fieldset>
            </>
          )}

          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</Button>
            <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
          </div>
        </form>
      </div>
    </div>
  )
}

/** Add a workplace without leaving the form: a name and the coordinates copied from Google Maps ("15.5937, 73.8081"). */
function QuickWorkplace({ onCreated, onCancel }: { onCreated(id: string): void; onCancel(): void }) {
  const { workplaces } = useServices()
  const [name, setName] = useState('')
  const [coords, setCoords] = useState('')
  const [radius, setRadius] = useState('100')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function save() {
    const parsed = parseCoordinates(coords)
    if (!parsed) return setError('Enter latitude and longitude, e.g. 15.5937, 73.8081 (right-click a place in Google Maps to copy them)')
    setBusy(true); setError(null)
    try { const w = await workplaces.create({ name, ...parsed, geofenceRadiusM: Number(radius) }); onCreated(w.id) }
    catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  return (
    <div className="mt-3 space-y-2 rounded-md bg-slate-50 p-3" role="group" aria-label="New workplace">
      <ErrorBanner message={error} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Workplace name" value={name} onChange={(e) => setName(e.target.value)} />
        <Field label="Coordinates" placeholder="15.5937, 73.8081" value={coords} onChange={(e) => setCoords(e.target.value)} />
        <Field label="Radius (m)" type="number" min={1} max={1000} value={radius} onChange={(e) => setRadius(e.target.value)} />
      </div>
      <div className="flex gap-2">
        <Button type="button" onClick={() => void save()} disabled={busy || !name.trim() || !coords.trim()}>Add workplace</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  )
}
