import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

describe('Arna Luxury Living branding', () => {
  it('sign-in shows the company logo, and every signed-in page keeps it in the header', async () => {
    renderApp({ requireMfa: false })
    expect(await screen.findByRole('img', { name: 'Arna Luxury Living' })).toBeTruthy()
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await user.click(await screen.findByRole('link', { name: 'Reports' }))
    expect(screen.getByRole('img', { name: 'Arna One by Arna Luxury Living' })).toBeTruthy()
  })
})
