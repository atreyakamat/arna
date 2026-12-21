import { screen, within } from '@testing-library/react'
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

describe('App errors (Admin only, under the audit log)', () => {
  it('an error the employee\'s phone sent shows for the Admin, not for a Super User', async () => {
    const { services: s } = renderApp({ requireMfa: false })
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    await s.appErrors.report({ app: 'phone', message: 'TypeError: cannot read "id"', stack: 'at Today (bundle:1:2)', screen: '/today', platform: 'android 15' })
    await s.auth.signOut()

    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await user.click(await screen.findByRole('link', { name: 'Audit log' }))
    await screen.findByRole('heading', { name: 'Audit log' })
    expect(screen.queryByRole('heading', { name: 'App errors' })).toBeNull()
  })

  it('the Admin sees who, where and what', async () => {
    const { services: s } = renderApp({ requireMfa: false })
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    await s.appErrors.report({ app: 'phone', message: 'TypeError: cannot read "id"', stack: 'at Today (bundle:1:2)', screen: '/today', platform: 'android 15' })
    await s.auth.signOut()

    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.admin.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.admin.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await user.click(await screen.findByRole('link', { name: 'Audit log' }))
    expect(await screen.findByText('TypeError: cannot read "id"')).toBeTruthy()
    const section = within(screen.getByRole('region', { name: 'App errors' }))
    expect(section.getByText('Demo Employee')).toBeTruthy()
    expect(section.getByText('/today')).toBeTruthy()
    expect(section.getByText('Phone')).toBeTruthy()
  })
})
