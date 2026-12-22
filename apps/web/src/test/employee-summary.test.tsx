import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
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
    for (const label of ['Present days', 'Absent', 'Half days', 'Working days considered', 'Attendance rate', 'On time']) {
      expect(await screen.findByText(label)).toBeTruthy()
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
})
