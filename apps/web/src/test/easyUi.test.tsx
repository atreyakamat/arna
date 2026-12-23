import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

async function signIn() {
  renderApp({ requireMfa: false })
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  return user
}

describe('getting started', () => {
  beforeEach(() => localStorage.clear())

  it('greets a Super User, can be hidden and brought back', async () => {
    const user = await signIn()
    await screen.findByRole('heading', { name: 'Welcome to Arna One' })
    await user.click(screen.getByRole('button', { name: 'Hide guide' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Welcome to Arna One' })).toBeNull())
    await user.click(screen.getByRole('button', { name: 'How Arna One works' }))
    expect(screen.getByRole('heading', { name: 'Welcome to Arna One' })).toBeTruthy()
  })
})
