import { screen } from '@testing-library/react'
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

describe('adding a person: fixed schedule or flexible hours', () => {
  it.each(['admin', 'superUser'] as const)('%s can add a flexible person, and the schedule section goes away', async (who) => {
    renderApp({ requireMfa: false }, '/employees')
    const user = userEvent.setup()
    await signIn(user, who)
    await user.click(await screen.findByRole('button', { name: 'Add employee' }))
    expect(screen.getByRole('radio', { name: /Fixed schedule/ })).toHaveProperty('checked', true)
    expect(screen.getByRole('group', { name: 'Work days' })).toBeTruthy()
    await user.click(screen.getByRole('radio', { name: /Flexible hours/ }))
    expect(screen.queryByRole('group', { name: 'Work days' })).toBeNull()
    expect(screen.getByText(/never marked late or absent/i)).toBeTruthy()
    await user.type(screen.getByLabelText('Full name'), 'Reema Flex')
    await user.type(screen.getByLabelText('Phone number'), '98111 90001')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Account created for Reema Flex')).toBeTruthy()
  })

  it('the person page says how they work, and a flexible person gets the days-worked summary', async () => {
    renderApp({ requireMfa: false }, '/employees')
    const user = userEvent.setup()
    await signIn(user, 'admin')
    await user.click(await screen.findByRole('button', { name: 'Add employee' }))
    await user.click(screen.getByRole('radio', { name: /Flexible hours/ }))
    await user.type(screen.getByLabelText('Full name'), 'Reema Flex')
    await user.type(screen.getByLabelText('Phone number'), '98111 90001')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await screen.findByText('Account created for Reema Flex')
    await user.click(screen.getByRole('button', { name: /Done|Close/ }))
    await user.click(await screen.findByRole('link', { name: 'Reema Flex' }))
    expect(await screen.findByText('Flexible hours')).toBeTruthy()
    expect(screen.getByText('Days worked')).toBeTruthy()
    expect(screen.queryByText('Attendance rate')).toBeNull()
    expect(screen.queryByText('Absent')).toBeNull()
  })
})
