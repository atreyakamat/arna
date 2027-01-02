import { lazy, Suspense, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { DEFAULT_GEOFENCE_RADIUS_M } from '@arna/shared'
import { GPS_ALLOWANCE_MAX_M, parseCoordinates } from '@arna/business-logic'
import { DEFAULT_WORKPLACE_GRACE_MINUTES, type Workplace } from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

export default function Workplaces() {
  const { workplaces, employees, requests } = useServices()
  const qc = useQueryClient()
  const [editing, setEditing] = useState<Workplace | 'new' | null>(null)
  const [staffFor, setStaffFor] = useState<string | null>(null)
  const [tagFor, setTagFor] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const list = useQuery({ queryKey: ['workplaces'], queryFn: () => workplaces.list() })
  const assignments = useQuery({ queryKey: ['assignments'], queryFn: () => workplaces.listAssignments() })
  const managers = useQuery({ queryKey: ['property-managers'], queryFn: () => requests.managers() })
  const people = useQuery({ queryKey: ['employees'], queryFn: () => employees.list() })
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['workplaces'] }), qc.invalidateQueries({ queryKey: ['assignments'] }), qc.invalidateQueries({ queryKey: ['property-managers'] })])

  const toggleActive = useMutation({
    mutationFn: (w: Workplace) => workplaces.update(w.id, { isActive: !w.isActive }),
    onSuccess: refresh,
    onError: (e) => setActionError(errorMessage(e)),
  })
  const setAssigned = useMutation({
    mutationFn: ({ employeeId, workplaceId, on }: { employeeId: string; workplaceId: string; on: boolean }) =>
      on ? workplaces.assign(employeeId, workplaceId) : workplaces.unassign(employeeId, workplaceId),
    onSuccess: refresh,
    onError: (e) => setActionError(errorMessage(e)),
  })

  const setTagged = useMutation({
    mutationFn: ({ employeeId, workplaceId, on }: { employeeId: string; workplaceId: string; on: boolean }) =>
      on ? requests.tag(workplaceId, employeeId) : requests.untag(workplaceId, employeeId),
    onSuccess: refresh,
    onError: (e) => setActionError(errorMessage(e)),
  })

  const countFor = (id: string) => (assignments.data ?? []).filter((a) => a.workplaceId === id).length
  const staff = (people.data ?? []).filter((p) => p.role === 'employee' && p.isActive)

  return (
    <>
      <PageHeader title="Workplaces" actions={<Button onClick={() => setEditing('new')}>Add workplace</Button>} />
      <ErrorBanner message={actionError} />
      {editing && (
        <WorkplaceForm key={editing === 'new' ? 'new' : editing.id} workplace={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); void refresh() }} />
      )}

      {list.isPending && <Loading />}
      {list.isError && <ErrorBanner message={errorMessage(list.error)} />}
      {list.isSuccess && list.data.length === 0 && <Empty title="No workplaces yet" hint="Add a workplace with its coordinates so people can check in there." />}
      <div className="space-y-3">
        {list.data?.map((w) => (
          <Card key={w.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-medium">{w.name} {w.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="red">Inactive</Badge>}</h2>
                {w.address && <p className="text-sm text-slate-600">{w.address}</p>}
                <p className="mt-1 text-xs text-slate-500">
                  {w.latitude}, {w.longitude} · check-in within {w.geofenceRadiusM} m · {w.graceMinutes === null || w.graceMinutes === undefined ? "late after each person’s own minutes" : `late after ${w.graceMinutes} min`} ·{' '}
                  <a className="underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${w.latitude},${w.longitude}`}>Open in Maps</a>
                </p>
                <p className="mt-1 text-xs text-slate-500">{countFor(w.id)} employee(s) assigned</p>
                <p className="mt-1 text-xs text-slate-500">
                  {w.kind === 'office' ? 'Office' : `Hotel property · requests go to ${staff.filter((p) => (managers.data ?? []).some((m) => m.workplaceId === w.id && m.employeeId === p.id)).map((p) => p.fullName).join(', ') || 'nobody yet'}`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => setStaffFor(staffFor === w.id ? null : w.id)}>{staffFor === w.id ? 'Hide staff' : 'Assign staff'}</Button>
                {w.kind !== 'office' && <Button variant="secondary" onClick={() => setTagFor(tagFor === w.id ? null : w.id)}>{tagFor === w.id ? 'Hide office people' : 'Office people'}</Button>}
                <Button variant="secondary" onClick={() => setEditing(w)}>Edit</Button>
                <Button variant={w.isActive ? 'danger' : 'secondary'} disabled={toggleActive.isPending} onClick={() => { setActionError(null); toggleActive.mutate(w) }}>
                  {w.isActive ? 'Deactivate' : 'Reactivate'}
                </Button>
              </div>
            </div>
            {tagFor === w.id && w.kind !== 'office' && (
              <fieldset className="mt-3 border-t border-slate-100 pt-3">
                <legend className="text-sm font-medium">Who receives requests from {w.name}</legend>
                {staff.length === 0 && <p className="text-sm text-slate-500">No active employees to tag.</p>}
                <div className="mt-2 grid gap-1 sm:grid-cols-2">
                  {staff.map((p) => {
                    const on = (managers.data ?? []).some((m) => m.workplaceId === w.id && m.employeeId === p.id)
                    return (
                      <label key={p.id} className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={on} disabled={setTagged.isPending}
                          onChange={(e) => { setActionError(null); setTagged.mutate({ employeeId: p.id, workplaceId: w.id, on: e.target.checked }) }} />
                        {p.fullName}
                      </label>
                    )
                  })}
                </div>
              </fieldset>
            )}
            {staffFor === w.id && (
              <fieldset className="mt-3 border-t border-slate-100 pt-3">
                <legend className="text-sm font-medium">Employees at {w.name}</legend>
                {staff.length === 0 && <p className="text-sm text-slate-500">No active employees to assign.</p>}
                <div className="mt-2 grid gap-1 sm:grid-cols-2">
                  {staff.map((p) => {
                    const on = (assignments.data ?? []).some((a) => a.workplaceId === w.id && a.employeeId === p.id)
                    return (
                      <label key={p.id} className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={on} disabled={setAssigned.isPending}
                          onChange={(e) => { setActionError(null); setAssigned.mutate({ employeeId: p.id, workplaceId: w.id, on: e.target.checked }) }} />
                        {p.fullName}
                      </label>
                    )
                  })}
                </div>
              </fieldset>
            )}
          </Card>
        ))}
      </div>
    </>
  )
}

const MapPicker = lazy(() => import('../components/MapPicker'))

function WorkplaceForm({ workplace, onCancel, onSaved }: { workplace: Workplace | null; onCancel(): void; onSaved(): void }) {
  const { workplaces } = useServices()
  const [kind, setKind] = useState<'property' | 'office'>(workplace?.kind ?? 'property')
  const [name, setName] = useState(workplace?.name ?? '')
  const [address, setAddress] = useState(workplace?.address ?? '')
  const [coords, setCoords] = useState(workplace ? `${workplace.latitude}, ${workplace.longitude}` : '')
  const [radius, setRadius] = useState(String(workplace?.geofenceRadiusM ?? DEFAULT_GEOFENCE_RADIUS_M))
  const [grace, setGrace] = useState(workplace ? (workplace.graceMinutes ?? '').toString() : String(DEFAULT_WORKPLACE_GRACE_MINUTES))
  const [error, setError] = useState<string | null>(null)
  const [coordError, setCoordError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)

  function useMyLocation() {
    if (!navigator.geolocation) return setCoordError('This browser cannot share your location. Click the map instead.')
    navigator.geolocation.getCurrentPosition(
      (pos) => { setCoords(`${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}`); setCoordError(undefined) },
      () => setCoordError('Location permission was denied. Click the map instead.'),
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const parsed = parseCoordinates(coords)
    if (!parsed) return setCoordError('Enter latitude and longitude, e.g. 15.5937, 73.8081')
    setCoordError(undefined)
    setBusy(true)
    try {
      const input = { name, address: address || undefined, ...parsed, geofenceRadiusM: Number(radius), graceMinutes: grace.trim() === '' ? null : Number(grace), kind }
      if (workplace) await workplaces.update(workplace.id, input)
      else await workplaces.create(input)
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="mb-4">
      <h2 className="mb-3 font-medium">{workplace ? 'Edit workplace' : 'New workplace'}</h2>
      <ErrorBanner message={error} />
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <fieldset className="flex gap-4 text-sm sm:col-span-2">
          <legend className="font-medium">This place is a</legend>
          {([['property', 'Hotel property'], ['office', 'Office']] as const).map(([value, label]) => (
            <label key={value} className="mt-1 flex items-center gap-2">
              <input type="radio" name="kind" checked={kind === value} onChange={() => setKind(value)} />
              {label}
            </label>
          ))}
        </fieldset>
        <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <Field label="Address" value={address} onChange={(e) => setAddress(e.target.value)} />
        <Field label="Coordinates" placeholder="15.5937, 73.8081" hint="Click the map below, use your current location, or paste coordinates." error={coordError}
          value={coords} onChange={(e) => setCoords(e.target.value)} required />
        <Field label="Check-in area (metres around the place)" type="number" min={1} step={1} hint={`Default ${DEFAULT_GEOFENCE_RADIUS_M} m. Up to ${GPS_ALLOWANCE_MAX_M} m more is allowed when the phone is unsure of its position.`} value={radius} onChange={(e) => setRadius(e.target.value)} required />
        <Field label="Late after (minutes of grace)" type="number" min={0} max={60} step={1} hint="A check-in here this many minutes after work starts is late. Leave empty to use each person’s own minutes."
          value={grace} onChange={(e) => setGrace(e.target.value)} />
        <div className="sm:col-span-2">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">Pick on the map</span>
            <Button type="button" variant="secondary" onClick={useMyLocation}>Use my current location</Button>
          </div>
          <Suspense fallback={<p className="text-sm text-slate-500">Loading map…</p>}>
            <MapPicker value={parseCoordinates(coords)} radiusM={Number(radius)}
              onChange={(c) => { setCoords(`${c.latitude.toFixed(6)}, ${c.longitude.toFixed(6)}`); setCoordError(undefined) }} />
          </Suspense>
        </div>
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save workplace'}</Button>
          <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  )
}
