import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

const NOW = Date.parse('2026-12-17T11:00:00+05:30')
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW) })
afterEach(() => vi.useRealTimers())

describe('Flags report', () => {
  it('shows who was outside today, and the same for the week and month', async () => {
    const r = renderApp({ requireMfa: false, now: () => NOW })
    const s = r.services
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    const me = (await s.auth.getSession())!.profileId
    const [shop] = await s.workplaces.listForEmployee(me)
    await s.attendance.record({ workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', latitude: 15.7, longitude: 73.9, reason: 'at the supplier', idempotencyKey: 'web-flag-0001-pad' } as never)
    await s.auth.signOut()
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await user.click(await screen.findByRole('link', { name: 'Reports' }))
    await user.click(await screen.findByRole('tab', { name: 'Flags' }))
    const row = await screen.findByRole('row', { name: /Demo Employee/ })
    expect(within(row).getByText('17 Dec')).toBeTruthy()
    for (const period of ['Week', 'Month']) {
      await user.click(screen.getByRole('button', { name: period }))
      expect(await screen.findByRole('row', { name: /Demo Employee/ })).toBeTruthy()
    }
  })
})
