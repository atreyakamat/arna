import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

describe('Today dashboard', () => {
  it('shows the live indicator on every screen width, and Offline when the internet drops', async () => {
    renderApp({ requireMfa: false })
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const live = () => document.querySelector('[data-live]') as HTMLElement
    await screen.findByRole('heading', { name: /^Today/ })
    const status = live()
    expect(status.textContent).toMatch(/^Live/)
    expect(status.className).not.toMatch(/hidden/)
    window.dispatchEvent(new Event('offline'))
    await waitFor(() => expect(live().textContent).toBe('Offline'))
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(live().textContent).toMatch(/^Live/))
  })

  it('is the landing page for management: tiles, who is in, live activity', async () => {
    renderApp({ requireMfa: false })
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: /^Today/ })).toBeTruthy()
    expect(screen.getByRole('group', { name: /^Checked in:/ })).toBeTruthy()
    expect(screen.getByRole('group', { name: /^To decide:/ })).toBeTruthy()
    expect(screen.getByRole('group', { name: /^Not in yet:/ })).toBeTruthy()
    expect(screen.getByRole('group', { name: /^On leave:/ })).toBeTruthy()
    expect(screen.getByRole('group', { name: /^Day off:/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Live activity' })).toBeTruthy()
    expect((await screen.findAllByText('Demo Employee')).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('heading', { name: 'Needs your attention' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Give a task' }).getAttribute('href')).toBe('/tasks')
  })

  it('shows the 7-day averages and a per-person table', async () => {
    renderApp({ requireMfa: false })
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('group', { name: /^Average time worked, last 7 days:/ })).toBeTruthy()
    expect(screen.getByRole('group', { name: /^On time, last 7 days:/ })).toBeTruthy()
    expect(screen.getByRole('group', { name: /^Attendance, last 7 days:/ })).toBeTruthy()
    const table = await screen.findByRole('table', { name: 'Last 7 days by person' })
    expect(within(table).getByRole('columnheader', { name: 'Average per day' })).toBeTruthy()
    expect(within(table).getByText('Demo Employee')).toBeTruthy()
  })

  it('shows a change made elsewhere without reloading', async () => {
    const { services } = renderApp({ requireMfa: false })
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findAllByText('Demo Employee')
    await services.departments.create('Kitchen')
    await services.employees.saveDetails((await services.employees.list()).find((p) => p.role === 'employee')!.id,
      { employeeCode: '', jobTitle: '', department: 'Kitchen', joinedOn: '', employmentStatus: 'working' })
    const chip = await screen.findByRole('button', { name: /Kitchen/ }, { timeout: 3000 })
    expect(within(chip).getByText(/\d+\/\d+/)).toBeTruthy()
  })
})
