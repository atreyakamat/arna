import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

// Fixed clock: Wednesday 09:05 IST, inside the 10 minute grace of the 09:00 demo shift. A wall-clock `now` made the
// seeded check-in 'late' after 09:10 IST (and on Sundays no shift applies), so counts changed with the time of day.
const NOW = Date.parse('2026-12-16T03:35:00Z')
// Pin the real clock too: the page works out 'today' itself, so both must agree.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())
const NEAR = { latitude: 15.594, longitude: 73.8081 }
const FAR = { latitude: 15.65, longitude: 73.8081 }

async function seed(services: ReturnType<typeof renderApp>['services']) {
  await services.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
  const me = services.auth.getSession()!.profileId
  const [shop] = await services.workplaces.listForEmployee(me)
  const ci = await services.attendance.record({ workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, accuracyM: 10, idempotencyKey: 'web-seed-key-1' })
  await services.attendance.record({ workplaceId: shop!.id, eventType: 'check_out', gpsState: 'ok', ...FAR, accuracyM: 10, reason: 'Delivery to a customer', idempotencyKey: 'web-seed-key-2' })
  await services.attendance.requestCorrection({ attendanceEventId: ci.id, eventType: 'check_in', requestedTime: new Date(NOW - 3_600_000).toISOString(), reason: 'Arrived earlier than I tapped' })
  await services.auth.signOut()
}

async function signInManager(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('Attendance page', () => {
  it('lists records with plain-language outcomes and filters to location exceptions (no approval button)', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    await seed(services)
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /Attendance/ }))
    await user.click(await screen.findByRole('tab', { name: 'Records' }))
    const table = await screen.findByRole('table')
    expect(within(table).getByText('Outside work area')).toBeTruthy()
    expect(within(table).getAllByText('Verified').length).toBeGreaterThan(0)
    await user.click(screen.getByLabelText('Outside area / no location'))
    expect(await screen.findByText('Delivery to a customer')).toBeTruthy()
    expect(within(screen.getByRole('table')).queryByText('Verified')).toBeNull()
    expect(screen.queryByRole('button', { name: /Accept|Approve/ })).toBeNull()
  })

  it('a record sent later from the phone is marked, with the phone time and when it arrived', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    await services.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    const me = services.auth.getSession()!.profileId
    const [shop] = await services.workplaces.listForEmployee(me)
    // tapped at 08:58 IST with no signal; the phone clock was 2 minutes slow; sent at 09:05
    await services.attendance.record({
      workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, accuracyM: 10, idempotencyKey: 'web-off-key-1',
      capturedAt: new Date(NOW - 9 * 60_000).toISOString(), deviceNow: new Date(NOW - 2 * 60_000).toISOString(),
    } as never)
    await services.auth.signOut()
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /Attendance/ }))
    await user.click(await screen.findByRole('tab', { name: 'Records' }))
    const table = await screen.findByRole('table')
    const row = within(table).getByText('Sent later').closest('tr')!
    expect(within(row).getByText(/Arrived .*9:05/)).toBeTruthy()
  })

  it('approves a correction request from Requests and the corrected record appears', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    await seed(services)
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /Attendance/ }))
    await user.click(await screen.findByRole('tab', { name: 'Requests (1)' }))
    expect(await screen.findByText('“Arrived earlier than I tapped”')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reject' }).hasAttribute('disabled')).toBe(true) // rejecting needs a note
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    expect(await screen.findByRole('heading', { name: 'Recently decided' })).toBeTruthy()
    expect(screen.getByText('Approved')).toBeTruthy()
    await user.click(screen.getByRole('tab', { name: 'Records' }))
    expect(within(await screen.findByRole('table')).getByText('Corrected by manager')).toBeTruthy()
  })

  it('flags outside-area, late and early check-outs without approval; only correction requests are counted as waiting', async () => {
    let clock = NOW
    const { services } = renderApp({ requireMfa: false, now: () => clock })
    await seed(services)
    // an early check-out: a required checklist item left open (duties start the day after they are assigned)
    clock = NOW - 86_400_000
    await services.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password)
    const emp = (await services.employees.list()).find((p) => p.role === 'employee')!
    const item = await services.checklists.saveItem({ title: 'Lock the back door', recurrence: { kind: 'daily' } } as never)
    await services.checklists.setAssignment({ itemId: item.id, employeeId: emp.id, assigned: true })
    clock = NOW
    await services.auth.signOut()
    await services.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    await services.checklists.myChecklist()
    const [shop] = await services.workplaces.listForEmployee(emp.id)
    await services.attendance.record({ workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, accuracyM: 10, idempotencyKey: 'web-seed-key-3' })
    await services.attendance.record({ workplaceId: shop!.id, eventType: 'check_out', gpsState: 'ok', ...NEAR, accuracyM: 10, exceptionReason: 'Bus leaves early', idempotencyKey: 'web-seed-key-4' } as never)
    await services.auth.signOut()

    const user = userEvent.setup()
    await signInManager(user)
    expect(await screen.findByLabelText('1 requests to decide')).toBeTruthy() // only the correction request
    await user.click(screen.getByRole('link', { name: /Attendance/ }))
    await user.click(await screen.findByRole('button', { name: /See flagged/ }))
    const table = await screen.findByRole('table')
    expect(within(table).getByText('“Delivery to a customer”')).toBeTruthy()
    expect(within(table).getAllByText(/Outside work area/).length).toBeGreaterThan(0)
    expect(within(table).getByText('Left early')).toBeTruthy()
    expect(within(table).getByText('“Bus leaves early”')).toBeTruthy()
    expect(within(table).getByText('Not done: Lock the back door')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Accept|Approve|Reject/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Download CSV' }).hasAttribute('disabled')).toBe(false)
  })

  it('"Don\'t count" sets one flagged record aside with a note (0045)', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    await seed(services)
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /Attendance/ }))
    await user.click(await screen.findByRole('button', { name: /See flagged/ }))
    const table = await screen.findByRole('table')
    await user.click(within(table).getByRole('button', { name: "Don't count" }))
    const confirm = within(table).getByRole('button', { name: "Don't count" })
    expect(confirm.hasAttribute('disabled')).toBe(true) // a note is needed first
    await user.type(within(table).getByLabelText(/Why it does not count/), 'Was not at the shop')
    await user.click(confirm)
    expect(await within(table).findByText('Not counted')).toBeTruthy()
    expect(within(table).getByText('Was not at the shop')).toBeTruthy()
  })
})

describe('Attendance Today overview', () => {
  it('opens on Today with counts and one row per employee', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    await seed(services)
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /Attendance/ }))
    const table = await screen.findByRole('table')
    expect(within(table).getByText('Demo Employee')).toBeTruthy()
    expect(await screen.findByRole('group', { name: /Requests to decide: 1/ })).toBeTruthy()
    expect(await screen.findByRole('group', { name: /Flagged today \(still counted\): 1/ })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Decide requests (1)' }))
    expect(await screen.findByRole('tab', { name: 'Requests (1)', selected: true })).toBeTruthy()
  })
})
