import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

describe('Audit page', () => {
  it('shows actions made in the UI with who did them', async () => {
    renderApp({ requireMfa: false })
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await user.click(await screen.findByRole('link', { name: 'Employees' }))
    await user.click(await screen.findByRole('button', { name: 'Add employee' }))
    await user.type(screen.getByLabelText('Full name'), 'Riya Naik')
    await user.type(screen.getByLabelText('Phone number'), '9876543210')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await screen.findByText('Account created for Riya Naik')

    await user.click(screen.getByRole('link', { name: 'Audit log' }))
    expect(await screen.findByText('employee.create')).toBeTruthy()
    expect(screen.getByText(/Created employee account for Riya Naik/)).toBeTruthy()
    expect(screen.getAllByText('Demo Super User').length).toBeGreaterThan(0)
  })
})
