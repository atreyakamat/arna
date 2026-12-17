import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

const NEAR = { latitude: 15.594, longitude: 73.8081 }
const FAR = { latitude: 15.65, longitude: 73.8081 }

async function seed(services: ReturnType<typeof renderApp>['services']) {
  await services.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
  const me = services.auth.getSession()!.profileId
  const [shop] = await services.workplaces.listForEmployee(me)
  const ci = await services.attendance.record({ workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, idempotencyKey: 'web-seed-key-1' })
  await services.attendance.record({ workplaceId: shop!.id, eventType: 'check_out', gpsState: 'ok', ...FAR, reason: 'Delivery to a customer', idempotencyKey: 'web-seed-key-2' })
  await services.attendance.requestCorrection({ attendanceEventId: ci.id, eventType: 'check_in', requestedTime: new Date(Date.now() - 3_600_000).toISOString(), reason: 'Arrived earlier than I tapped' })
  await services.auth.signOut()
}

async function signInManager(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('Attendance page', () => {
  it('lists records with plain-language outcomes, filters to location exceptions, and accepts one', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => Date.now() })
    await seed(services)
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /Attendance/ }))
    await user.click(await screen.findByRole('tab', { name: 'Records' }))
    const table = await screen.findByRole('table')
    expect(within(table).getByText('Outside work area')).toBeTruthy()
    expect(within(table).getAllByText('Verified').length).toBeGreaterThan(0)
    await user.click(screen.getByLabelText('Location not confirmed'))
    expect(await screen.findByText('Delivery to a customer')).toBeTruthy()
    expect(within(screen.getByRole('table')).queryByText('Verified')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Accept reason' }))
    expect(await screen.findByText(/Accepted /)).toBeTruthy()
  })

  it('approves a correction request from Approvals and the corrected record appears', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => Date.now() })
    await seed(services)
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /Attendance/ }))
    await user.click(await screen.findByRole('tab', { name: /Approvals/ }))
    const section = (await screen.findByRole('heading', { name: /Correction requests \(1\)/ })).closest('section')!
    expect(within(section).getByText('“Arrived earlier than I tapped”')).toBeTruthy()
    expect(within(section).getByRole('button', { name: 'Reject' }).hasAttribute('disabled')).toBe(true) // rejecting needs a note
    await user.click(within(section).getByRole('button', { name: 'Approve' }))
    expect(await screen.findByRole('heading', { name: 'Recently decided corrections' })).toBeTruthy()
    expect(screen.getByText('Approved')).toBeTruthy()
    await user.click(screen.getByRole('tab', { name: 'Records' }))
    expect(within(await screen.findByRole('table')).getByText('Corrected by manager')).toBeTruthy()
  })

  it('accepts a location exception with a note and rejects an early check-out (note required); the count drops to zero', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => Date.now() })
    await seed(services)
    // an early check-out: a required checklist item left open
    await services.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password)
    const emp = (await services.employees.list()).find((p) => p.role === 'employee')!
    const item = await services.checklists.saveItem({ title: 'Lock the back door', recurrence: { kind: 'daily' } } as never)
    await services.checklists.setAssignment({ itemId: item.id, employeeId: emp.id, assigned: true })
    await services.auth.signOut()
    await services.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    await services.checklists.myChecklist()
    const [shop] = await services.workplaces.listForEmployee(emp.id)
    await services.attendance.record({ workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, idempotencyKey: 'web-seed-key-3' }).catch(() => undefined)
    await services.attendance.record({ workplaceId: shop!.id, eventType: 'check_out', gpsState: 'ok', ...NEAR, exceptionReason: 'Bus leaves early', idempotencyKey: 'web-seed-key-4' } as never)
    await services.auth.signOut()

    const user = userEvent.setup()
    await signInManager(user)
    expect(await screen.findByLabelText('3 waiting for your decision')).toBeTruthy()
    await user.click(screen.getByRole('link', { name: /Attendance/ }))
    await user.click(await screen.findByRole('tab', { name: 'Approvals (3)' }))

    const gps = (await screen.findByRole('heading', { name: /Location exceptions/ })).closest('section')!
    await user.type(within(gps).getByLabelText('Note (optional)'), 'Confirmed by phone')
    await user.click(within(gps).getByRole('button', { name: 'Accept reason' }))

    const early = (await screen.findByRole('heading', { name: /Early check-outs/ })).closest('section')!
    expect(within(early).getByText('Lock the back door')).toBeTruthy()
    const reject = within(early).getByRole('button', { name: 'Reject' })
    expect(reject.hasAttribute('disabled')).toBe(true)
    await user.type(within(early).getByLabelText('Note (needed to reject)'), 'Please finish the checklist next time')
    await user.click(reject)

    const corr = (await screen.findByRole('heading', { name: /Correction requests/ })).closest('section')!
    await user.type(within(corr).getByLabelText('Note (needed to reject)'), 'You tapped on time')
    await user.click(within(corr).getByRole('button', { name: 'Reject' }))
    expect(await screen.findByText('All caught up')).toBeTruthy()
    expect(screen.queryByLabelText(/waiting for your decision/)).toBeNull()
  })
})

describe('Attendance Today overview', () => {
  it('opens on Today with counts and one row per employee', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => Date.now() })
    await seed(services)
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /Attendance/ }))
    const table = await screen.findByRole('table')
    expect(within(table).getByText('Demo Employee')).toBeTruthy()
    expect(await screen.findByRole('group', { name: /Waiting for your decision: 2/ })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Open approvals (2)' }))
    expect(await screen.findByRole('tab', { name: 'Approvals (2)', selected: true })).toBeTruthy()
  })
})
