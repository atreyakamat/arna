import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS, mockTotpCode } from '@arna/services'
import { renderApp } from './render'

async function signIn(phone: string, password: string) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Phone number'), phone)
  await user.type(screen.getByLabelText('Password'), password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  return user
}

describe('web auth flows', () => {
  it('shows a generic error for wrong credentials', async () => {
    renderApp()
    await signIn(DEMO_ACCOUNTS.admin.phone, 'wrong-password')
    expect((await screen.findByRole('alert')).textContent).toBe('Phone number or password is incorrect.')
  })

  it.each(['9000000003', '+91 90000 00003', '91 9000000003', '09000000003'])('sign-in works however the phone is typed: %s', async (typed) => {
    renderApp()
    await signIn(typed, DEMO_ACCOUNTS.employee.password)
    expect(await screen.findByText('Use the Arna mobile app')).toBeTruthy()
  })

  it('forgot password: asks the Admin, says the same thing for any number', async () => {
    renderApp()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Forgot your password?' }))
    await user.type(screen.getByLabelText('Phone number'), '+910000000000')
    await user.click(screen.getByRole('button', { name: 'Ask the Admin for a new code' }))
    expect(await screen.findByText(/If that number has an Arna account/)).toBeTruthy()
  })

  it('sends employees to the mobile-app page', async () => {
    renderApp()
    await signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    expect(await screen.findByText('Use the Arna mobile app')).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull()
  })

  it('management must enrol MFA, then reaches the dashboard; next sign-in asks for a code', async () => {
    renderApp()
    let user = await signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password)
    expect(await screen.findByText('Set up two-factor sign-in')).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull()

    const secret = (await screen.findByText(/^[A-Z2-7]{16}$/)).textContent!
    await user.type(screen.getByLabelText('6-digit code'), '000000')
    await user.click(screen.getByRole('button', { name: 'Confirm and continue' }))
    expect((await screen.findByRole('alert')).textContent).toBe('That code is incorrect')

    await user.clear(screen.getByLabelText('6-digit code'))
    await user.type(screen.getByLabelText('6-digit code'), mockTotpCode(secret, Date.now()))
    await user.click(screen.getByRole('button', { name: 'Confirm and continue' }))
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    user = await signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password)
    expect(await screen.findByText('Enter your code')).toBeTruthy()
    await user.type(screen.getByLabelText('6-digit code'), mockTotpCode(secret, Date.now()))
    await user.click(screen.getByRole('button', { name: 'Verify' }))
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Main' })).toBeTruthy())
  })

  it('management gets four tabs and a Settings gear, on the phone and on the computer alike', async () => {
    renderApp({ requireMfa: false })
    await signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password)
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect([...nav.querySelectorAll('a')].map((a) => a.firstChild!.textContent)).toEqual(['Today', 'Tasks', 'People', 'Pay'])
    expect(screen.getByRole('link', { name: 'Settings' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Tickets' })).toBeNull()
  })
})
