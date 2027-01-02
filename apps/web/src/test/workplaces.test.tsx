import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { openPage, renderApp } from './render'

async function open() {
  const r = renderApp({ requireMfa: false })
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await openPage(user, 'Workplaces')
  await screen.findByRole('heading', { name: 'Workplaces' })
  return { ...r, user }
}

describe('Workplaces page', () => {
  it('shows the seeded workplace with default radius and assigned count', async () => {
    await open()
    const card = (await screen.findByText(/Demo Shop/)).closest('[data-card]')! as HTMLElement
    expect(card.textContent).toContain('check-in within 200 m')
    await waitFor(() => expect(card.textContent).toContain('1 employee(s) assigned'))
  })

  it('creates a workplace from pasted coordinates with the default radius', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Add workplace' }))
    await user.type(screen.getByLabelText('Name'), 'Mapusa Kiosk')
    await user.type(screen.getByLabelText('Coordinates'), '15.5917, 73.8087')
    await user.click(screen.getByRole('button', { name: 'Save workplace' }))
    const card = (await screen.findByText('Mapusa Kiosk')).closest('[data-card]')! as HTMLElement
    expect(card.textContent).toContain('15.5917, 73.8087')
    expect(card.textContent).toContain('check-in within 100 m')
  })

  it('rejects bad coordinates and a zero radius', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Add workplace' }))
    await user.type(screen.getByLabelText('Name'), 'Bad')
    await user.type(screen.getByLabelText('Coordinates'), 'nowhere')
    await user.click(screen.getByRole('button', { name: 'Save workplace' }))
    expect((await screen.findAllByRole('alert'))[0]!.textContent).toMatch(/latitude and longitude/)
    await user.clear(screen.getByLabelText('Coordinates'))
    await user.type(screen.getByLabelText('Coordinates'), '15.5, 73.8')
    await user.clear(screen.getByLabelText('Check-in area (metres around the place)'))
    await user.type(screen.getByLabelText('Check-in area (metres around the place)'), '0')
    await user.click(screen.getByRole('button', { name: 'Save workplace' }))
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0))
  })

  it('assigns and unassigns an employee; supports a custom radius via edit', async () => {
    const { user } = await open()
    const card = (await screen.findByText(/Demo Shop/)).closest('[data-card]')! as HTMLElement
    await user.click(within(card).getByRole('button', { name: 'Assign staff' }))
    const box = await within(card).findByRole('checkbox', { name: 'Demo Employee' })
    expect((box as HTMLInputElement).checked).toBe(true)
    await user.click(box)
    await waitFor(() => expect(card.textContent).toContain('0 employee(s) assigned'))
    await user.click(within(card).getByRole('button', { name: 'Edit' }))
    await user.clear(screen.getByLabelText('Check-in area (metres around the place)'))
    await user.type(screen.getByLabelText('Check-in area (metres around the place)'), '350')
    await user.click(screen.getByRole('button', { name: 'Save workplace' }))
    await waitFor(() => expect(screen.getByText(/check-in within 350 m/)).toBeTruthy())
  })

  it('tags the office people who receive a property\'s requests', async () => {
    const { user } = await open()
    const card = (await screen.findByText(/Demo Shop/)).closest('[data-card]')! as HTMLElement
    expect(card.textContent).toContain('Hotel property · requests go to nobody yet')
    await user.click(within(card).getByRole('button', { name: 'Office people' }))
    const box = await within(card).findByRole('checkbox', { name: 'Demo Employee' })
    await user.click(box)
    await waitFor(() => expect(card.textContent).toContain('requests go to Demo Employee'))
    await user.click(box)
    await waitFor(() => expect(card.textContent).toContain('requests go to nobody yet'))
  })

  it('creates an office, which has no office people to tag', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Add workplace' }))
    await user.click(screen.getByRole('radio', { name: 'Office' }))
    await user.type(screen.getByLabelText('Name'), 'Head Office')
    await user.type(screen.getByLabelText('Coordinates'), '15.5, 73.8')
    await user.click(screen.getByRole('button', { name: 'Save workplace' }))
    const card = (await screen.findByText('Head Office')).closest('[data-card]')! as HTMLElement
    expect(card.textContent).toContain('Office')
    expect(within(card).queryByRole('button', { name: 'Office people' })).toBeNull()
  })
})
