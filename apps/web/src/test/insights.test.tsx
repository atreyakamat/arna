import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

const NOW = Date.parse('2026-12-17T10:00:00+05:30')
const NEAR = { latitude: 15.594, longitude: 73.8081 }

async function setup() {
  let t = Date.parse('2026-12-14T09:00:00+05:30')
  const { services } = renderApp({ requireMfa: false, now: () => t })
  await services.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
  const me = services.auth.getSession()!.profileId
  const [shop] = await services.workplaces.listForEmployee(me)
  await services.attendance.record({ workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, idempotencyKey: 'ins-web-key-1' })
  t = Date.parse('2026-12-14T17:00:00+05:30')
  await services.attendance.record({ workplaceId: shop!.id, eventType: 'check_out', gpsState: 'ok', ...NEAR, idempotencyKey: 'ins-web-key-2' })
  t = NOW
  await services.auth.signOut()
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await user.click(await screen.findByRole('link', { name: 'Insights' }))
  return { user, services }
}

describe('Insights', () => {
  it('shows KPI tiles, chart summary and one row per employee', async () => {
    await setup()
    expect(await screen.findByRole('heading', { name: 'Insights' })).toBeTruthy()
    const table = await screen.findByRole('table')
    expect(within(table).getByText('Demo Employee')).toBeTruthy()
    expect(screen.getByRole('group', { name: /^Attendance:/ })).toBeTruthy()
    expect(screen.getByRole('img', { name: /Daily attendance from/ })).toBeTruthy()
  })
  it('date presets and the "only people with problems" filter change what is shown', async () => {
    const { user } = await setup()
    await screen.findByRole('table')
    await user.click(screen.getByRole('button', { name: 'Today' }))
    expect(screen.getByRole('button', { name: 'Today' }).getAttribute('aria-pressed')).toBe('true')
    await user.click(screen.getByLabelText(/Only people with absences/))
    // Today, nobody has an absence or late arrival yet, so the list is empty with a helpful message
    expect(await screen.findByText('No one matches these filters')).toBeTruthy()
  })
  it('filters by employee and can sort the table', async () => {
    const { user } = await setup()
    await screen.findByRole('table')
    await user.selectOptions(screen.getByLabelText('Employee'), screen.getByRole('option', { name: 'Demo Employee' }))
    expect(within(await screen.findByRole('table')).getAllByRole('row')).toHaveLength(2) // header + 1
    await user.click(screen.getByRole('button', { name: /Employee/ }))
    expect(screen.getAllByRole('columnheader').some((h) => h.getAttribute('aria-sort') === 'ascending')).toBe(true)
  })
})
