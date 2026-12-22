// Cross-page journeys: positive, negative and ambiguous scenarios through the real UI + service layer.
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

const TEMP = 'Temp-Pass-1'
const opts = { requireMfa: false, tempPassword: () => TEMP }

async function signIn(phone: string, password: string) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Phone number'), phone)
  await user.type(screen.getByLabelText('Password'), password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  return user
}

describe('onboarding journey', () => {
  it('admin creates an employee -> employee signs in with the temp password -> must change it -> lands on mobile-only page', async () => {
    const { services } = renderApp(opts)
    const admin = await signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password)
    await admin.click(await screen.findByRole('link', { name: 'Employees' }))
    await admin.click(await screen.findByRole('button', { name: 'Add employee' }))
    await admin.type(screen.getByLabelText('Full name'), 'Riya Naik')
    await admin.type(screen.getByLabelText('Phone number'), '98765 43210')
    await admin.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Account created for Riya Naik')).toBeTruthy()
    await admin.click(screen.getByRole('button', { name: 'Done' }))
    await admin.click(screen.getByRole('button', { name: 'Sign out' }))
    const emp = await signIn('9876543210', TEMP)
    expect(await screen.findByLabelText('New password')).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull()

    // negative: a weak password cannot be submitted; the rules show what is missing
    const save = screen.getByRole('button', { name: 'Save password' }) as HTMLButtonElement
    await emp.type(screen.getByLabelText('New password'), 'short')
    await emp.type(screen.getByLabelText('Confirm new password'), 'short')
    expect(save.disabled).toBe(true)
    expect(screen.getByText(/An uppercase letter/).textContent).toContain('not met')

    // negative: mismatched passwords show an inline message and cannot be submitted
    await emp.clear(screen.getByLabelText('New password'))
    await emp.clear(screen.getByLabelText('Confirm new password'))
    await emp.type(screen.getByLabelText('New password'), 'Strong-Pass-9')
    await emp.type(screen.getByLabelText('Confirm new password'), 'Different-Pass-9')
    expect(await screen.findByText('Passwords do not match yet.')).toBeTruthy()
    expect(save.disabled).toBe(true)
    expect(services.auth.getSession()?.mustChangePassword).toBe(true)

    // show/hide toggle reveals the typed password
    await emp.click(screen.getAllByRole('button', { name: /^Show/ })[0]!)
    expect((screen.getByLabelText('New password') as HTMLInputElement).type).toBe('text')

    await emp.clear(screen.getByLabelText('Confirm new password'))
    await emp.type(screen.getByLabelText('Confirm new password'), 'Strong-Pass-9')
    await emp.click(screen.getByRole('button', { name: 'Save password' }))
    expect(await screen.findByText('Use the Arna mobile app')).toBeTruthy()
  })
})

describe('negative scenarios through the UI', () => {
  it('duplicate holiday shows a conflict message and keeps the original', async () => {
    renderApp(opts)
    const user = await signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password)
    await user.click(await screen.findByRole('link', { name: 'Schedules' }))
    await user.click(await screen.findByRole('tab', { name: 'Holidays' }))
    expect(await screen.findByText('Republic Day')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-01-26' } })
    await user.type(screen.getByLabelText('Name'), 'Impostor Day')
    await user.click(screen.getByRole('button', { name: 'Add holiday' }))
    expect((await screen.findByRole('alert')).textContent).toBe('A holiday already exists on that date')
    expect(screen.getByText('Republic Day')).toBeTruthy()
    expect(screen.queryByText('Impostor Day')).toBeNull()
  })

  it('a deactivated employee cannot sign in; message is the generic one (no account enumeration)', async () => {
    const { services } = renderApp(opts)
    await services.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password)
    const emp = (await services.employees.list()).find((p) => p.role === 'employee')!
    await services.employees.setActive(emp.id, false)
    await services.auth.signOut()
    await signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    expect((await screen.findByRole('alert')).textContent).toBe('Phone number or password is incorrect.')
  })

  it('unknown phone and wrong password produce the identical message', async () => {
    const a = renderApp(opts)
    await signIn('9111111111', 'whatever-1')
    const unknown = (await screen.findByRole('alert')).textContent
    a.unmount()
    renderApp(opts)
    await signIn(DEMO_ACCOUNTS.admin.phone, 'wrong-pass-1')
    expect((await screen.findByRole('alert')).textContent).toBe(unknown)
  })

  it('ambiguous: phone typed with spaces, dashes and +91 all sign in the same user', async () => {
    renderApp(opts)
    await signIn('+91 90000-00001', DEMO_ACCOUNTS.admin.password)
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeTruthy()
  })

  it('ambiguous: an unknown URL falls back to the dashboard for signed-in management', async () => {
    renderApp(opts, '/does/not/exist')
    await signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password)
    expect(await screen.findByRole('heading', { name: /^Today/ })).toBeTruthy()
  })

  it('deep link while signed out shows sign-in, not data', async () => {
    renderApp(opts, '/audit')
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Audit log' })).toBeNull()
  })

  it('management with MFA required cannot reach a page by deep link before enrolling', async () => {
    renderApp({ requireMfa: true }, '/audit')
    await signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password)
    expect(await screen.findByText('Set up two-factor sign-in')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull())
  })
})

describe('employee details page', () => {
  it('opens from the list, saves work details, and shows a readable error for a bad code', async () => {
    renderApp(opts)
    const admin = await signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password)
    await admin.click((await screen.findAllByRole('link', { name: 'Demo Employee' }))[0]!)
    await admin.click(await screen.findByRole('link', { name: 'Edit details' }))
    expect(await screen.findByRole('heading', { name: 'Work details' })).toBeTruthy()

    await admin.type(screen.getByLabelText('Employee code'), 'bad code!')
    await admin.click(screen.getByRole('button', { name: 'Save details' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Use letters, numbers')
    expect(alert.textContent).not.toContain('{')

    await admin.clear(screen.getByLabelText('Employee code'))
    await admin.type(screen.getByLabelText('Employee code'), 'E-001')
    await admin.type(screen.getByLabelText('Job title'), 'Cashier')
    await admin.click(screen.getByRole('button', { name: 'Save details' }))
    expect(await screen.findByText('Saved.')).toBeTruthy()
  })
})
