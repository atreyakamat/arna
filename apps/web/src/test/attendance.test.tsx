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
  it('lists records with outcome badges, filters to exceptions, and marks one reviewed', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => Date.now() })
    await seed(services)
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Attendance' }))
    await user.click(await screen.findByRole('tab', { name: 'Records' }))
    const table = await screen.findByRole('table')
    expect(within(table).getByText('Exception: outside area')).toBeTruthy()
    expect(within(table).getAllByText('Verified').length).toBeGreaterThan(0)
    await user.click(screen.getByLabelText('Needs review'))
    expect(await screen.findByText('Delivery to a customer')).toBeTruthy()
    expect(within(screen.getByRole('table')).queryByText('Verified')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Mark reviewed' }))
    expect(await screen.findByText(/Reviewed /)).toBeTruthy()
  })

  it('approves a correction request and the new record appears', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => Date.now() })
    await seed(services)
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Attendance' }))
    await user.click(await screen.findByRole('tab', { name: /Corrections/ }))
    const card = (await screen.findByText(/Arrived earlier than I tapped/)).closest('div')!.parentElement!
    expect(within(card).getByRole('button', { name: 'Reject' }).hasAttribute('disabled')).toBe(true) // rejecting needs a note
    await user.click(within(card).getByRole('button', { name: 'Approve' }))
    expect(await screen.findByText('approved')).toBeTruthy()
    await user.click(screen.getByRole('tab', { name: 'Records' }))
    expect(within(await screen.findByRole('table')).getByText('Manual correction')).toBeTruthy()
  })
})

describe('Attendance Today overview', () => {
  it('opens on Today with counts and one row per employee', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => Date.now() })
    await seed(services)
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Attendance' }))
    const table = await screen.findByRole('table')
    expect(within(table).getByText('Demo Employee')).toBeTruthy()
    expect(screen.getByRole('group', { name: /Correction requests: 1/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Decide corrections' })).toBeTruthy()
  })
})
