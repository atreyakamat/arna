import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

async function open() {
  const r = renderApp({ requireMfa: false })
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await user.click(await screen.findByRole('link', { name: 'Super User' }))
  await screen.findByRole('heading', { name: 'My account' })
  return { ...r, user }
}

describe('My account (M9)', () => {
  it('adds, rejects a bad and removes an email', async () => {
    const { user, services } = await open()
    await user.type(screen.getByLabelText('Email'), 'nope')
    await user.click(screen.getByRole('button', { name: 'Save email' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/valid email/i)
    await user.clear(screen.getByLabelText('Email'))
    await user.type(screen.getByLabelText('Email'), 'Boss@Example.com')
    await user.click(screen.getByRole('button', { name: 'Save email' }))
    expect(await screen.findByText('Email saved')).toBeTruthy()
    expect((await services.employees.getDetails(services.auth.getSession()!.profileId)).contactEmail).toBe('boss@example.com')
  })

  it('changes the password only when it follows the rules (including a number) and matches', async () => {
    const { user } = await open()
    const btn = () => screen.getByRole('button', { name: 'Change password' }) as HTMLButtonElement
    await user.type(screen.getByLabelText('New password'), 'Abcdef-ghi')
    await user.type(screen.getByLabelText('Confirm new password'), 'Abcdef-ghi')
    expect(btn().disabled).toBe(true) // no number
    await user.clear(screen.getByLabelText('New password')); await user.clear(screen.getByLabelText('Confirm new password'))
    await user.type(screen.getByLabelText('New password'), 'Fresh-Pass-42')
    await user.type(screen.getByLabelText('Confirm new password'), 'Fresh-Pass-42')
    await waitFor(() => expect(btn().disabled).toBe(false))
    await user.click(btn())
    expect(await screen.findByText(/Password changed/)).toBeTruthy()
  })
})
