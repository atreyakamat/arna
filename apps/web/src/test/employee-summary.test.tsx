import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

async function signIn(user: ReturnType<typeof userEvent.setup>, who: 'superUser' | 'admin') {
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS[who].phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS[who].password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await screen.findByRole('navigation', { name: 'Main' })
}

describe('one employee, one month, in one place', () => {
  it.each(['admin', 'superUser'] as const)('%s opens it from the Employees list', async (who) => {
    renderApp({ requireMfa: false }, '/employees')
    const user = userEvent.setup()
    await signIn(user, who)
    await user.click(await screen.findByRole('link', { name: 'Demo Employee' }))
    expect(await screen.findByRole('heading', { name: 'Demo Employee' })).toBeTruthy()
    // days, tasks, penalties, incentives and pay, all on the one page
    for (const name of ['How they are doing', 'Every day', 'Tasks and checklist', /^Pay, /, 'Penalties and incentives', 'Leave']) {
      expect(await screen.findByRole('heading', { name })).toBeTruthy()
    }
    for (const label of ['Present days', 'Half days', 'Late arrivals', 'Days counted for pay', 'Attendance', 'On time', 'Tasks on time', 'Checklist', 'Hours']) {
      expect(screen.getByText(label)).toBeTruthy()
    }
    const strip = screen.getByRole('list', { name: 'Day by day' })
    expect(within(strip).getAllByRole('listitem').length).toBeGreaterThanOrEqual(28)
    expect(screen.getByRole('link', { name: 'Edit details' }).getAttribute('href')).toMatch(/^\/employees\/[^/]+$/)
  })

  it('shows the last months so a change over time is visible', async () => {
    renderApp({ requireMfa: false }, '/employees')
    const user = userEvent.setup()
    await signIn(user, 'admin')
    await user.click(await screen.findByRole('link', { name: 'Demo Employee' }))
    expect(await screen.findByRole('heading', { name: 'Last months' })).toBeTruthy()
  })

  it('an unknown person gets a plain message, not a blank page', async () => {
    renderApp({ requireMfa: false }, '/employees/no-such-person/summary')
    const user = userEvent.setup()
    await signIn(user, 'admin')
    expect(await screen.findByText(/not on that month/)).toBeTruthy()
  })

  it('signed out, the address shows only the sign-in page', async () => {
    renderApp({ requireMfa: false }, '/employees/no-such-person/summary')
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy()
    expect(screen.queryByText('Present days')).toBeNull()
  })

  it('lists the person\u2019s flags and narrows them to one day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.parse('2026-12-17T10:00:00+05:30')) // the page opens on its own "today"
    onTestFinished(() => { vi.useRealTimers() })
    let now = Date.parse('2026-12-15T09:05:00+05:30')
    const { services } = renderApp({ requireMfa: false, now: () => now }, '/employees')
    await services.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    const me = services.auth.getSession()!.profileId
    const [shop] = await services.workplaces.listForEmployee(me)
    const tap = (eventType: 'check_in' | 'check_out', key: string) => services.attendance.record({
      workplaceId: shop!.id, eventType, gpsState: 'ok', latitude: 15.594, longitude: 73.8081, accuracyM: 10, reason: null, idempotencyKey: key,
    } as never)
    await tap('check_in', 'flags-key-0001')
    await tap('check_out', 'flags-key-0002') // seconds later: very short
    now = Date.parse('2026-12-16T09:05:00+05:30') // the 16th is left open
    await tap('check_in', 'flags-key-0003')
    now = Date.parse('2026-12-17T10:00:00+05:30')
    await services.auth.signOut()

    const user = userEvent.setup()
    await signIn(user, 'superUser')
    await user.click(await screen.findByRole('link', { name: 'Demo Employee' }))
    // each day says what it was in words, never a code
    const days = await screen.findByRole('list', { name: 'Day by day' })
    expect(within(days).getByText('No check-out')).toBeTruthy()
    expect(within(days).queryByText(/^(P|WO|HD|A|CL|SL)$/)).toBeNull()
    const flags = await screen.findByRole('list', { name: 'Flags' })
    expect(within(flags).getByText('Very short')).toBeTruthy()
    expect(within(flags).getByText('Never checked out')).toBeTruthy()
    await user.selectOptions(screen.getByLabelText('Flag day'), '2026-12-16')
    expect(within(screen.getByRole('list', { name: 'Flags' })).queryByText('Very short')).toBeNull()
    expect(within(screen.getByRole('list', { name: 'Flags' })).getByText('Never checked out')).toBeTruthy()
  })
})
