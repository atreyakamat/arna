import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { WEEKDAY_NAMES, addDays, istDate } from '@arna/business-logic'
import { renderApp } from './render'

async function open(tab?: string) {
  const r = renderApp({ requireMfa: false })
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await user.click(await screen.findByRole('link', { name: 'Schedules' }))
  await screen.findByRole('heading', { name: 'Schedules' })
  if (tab) await user.click(screen.getByRole('tab', { name: tab }))
  return { ...r, user }
}
const preview = () => screen.findByRole('list', { name: 'Schedule preview' })

describe('Schedules page', () => {
  it('previews 14 days from the weekly pattern and holidays', async () => {
    await open()
    const list = await preview()
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(14))
    expect(within(list).getAllByText(/Day 09:00–18:00/).length).toBeGreaterThan(0)
    expect(within(list).getAllByText(/Weekly off|Holiday/).length).toBeGreaterThan(0)
  })

  it('rejects an overnight shift with a clear message and accepts a day shift', async () => {
    const { user } = await open('Shifts')
    await user.type(screen.getByLabelText('Shift name'), 'Night')
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '22:00' } })
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '06:00' } })
    await user.click(screen.getByRole('button', { name: 'Add shift' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/overnight/i)

    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '12:00' } })
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '20:00' } })
    await user.click(screen.getByRole('button', { name: 'Add shift' }))
    expect(await screen.findByText(/12:00–20:00/)).toBeTruthy()
  })

  it('a shift can be edited, and one still in use cannot be removed (an unused one can)', async () => {
    const { user } = await open('Shifts')
    await user.type(screen.getByLabelText('Shift name'), 'Spare')
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '12:00' } })
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '20:00' } })
    await user.click(screen.getByRole('button', { name: 'Add shift' }))
    await screen.findByText(/12:00–20:00/)
    await user.click(screen.getByRole('button', { name: 'Edit Spare' }))
    const name = screen.getAllByLabelText('Shift name').at(-1)!
    await user.clear(name); await user.type(name, 'Spare evening')
    await user.click(screen.getByRole('button', { name: 'Save shift' }))
    expect(await screen.findByText('Spare evening')).toBeTruthy()
    // the demo "Day" shift is used by the sample employee's work days
    await user.click(screen.getByRole('button', { name: 'Remove Day' }))
    await user.click(screen.getByRole('button', { name: 'Yes, remove' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/still used by 1 person/)
    await user.click(screen.getByRole('button', { name: 'No' }))
    await user.click(screen.getByRole('button', { name: 'Remove Spare evening' }))
    await user.click(screen.getByRole('button', { name: 'Yes, remove' }))
    await waitFor(() => expect(screen.queryByText('Spare evening')).toBeNull())
  })

  it('a holiday can be edited (name and date)', async () => {
    const { user } = await open('Holidays')
    await user.click(await screen.findByRole('button', { name: 'Edit Goa Liberation Day' }))
    const name = screen.getAllByLabelText('Name').at(-1)!
    await user.clear(name); await user.type(name, 'Goa Liberation Day (observed)')
    await user.click(screen.getByRole('button', { name: 'Save holiday' }))
    expect(await screen.findByText('Goa Liberation Day (observed)')).toBeTruthy()
  })

  it('setting every weekday to Off removes all shifts from the preview', async () => {
    const { user } = await open()
    await preview()
    for (const name of WEEKDAY_NAMES) {
      await user.selectOptions(screen.getByLabelText(name), '')
    }
    await user.click(screen.getByRole('button', { name: 'Save pattern' }))
    expect(await screen.findByRole('status')).toBeTruthy()
    // The change starts tomorrow, so today (if it was a working day) keeps its shift and nothing after does.
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Schedule preview' })).queryAllByText(/Day 09:00–18:00/).length).toBeLessThanOrEqual(1))
  })
  it('the effective-from date defaults to tomorrow and cannot be set earlier', async () => {
    await open()
    const field = (await screen.findByLabelText('Effective from')) as HTMLInputElement
    expect(field.value).toBe(addDays(istDate(), 1))
    expect(field.min).toBe(addDays(istDate(), 1))
  })

  it('a date-specific day off shows in the preview and can be removed', async () => {
    const { user } = await open()
    const tomorrow = addDays(istDate(), 1)
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: tomorrow } })
    await user.click(screen.getByRole('button', { name: 'Add change' }))
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Schedule preview' })).getAllByText('Day off (change)')).toHaveLength(1))
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Schedule preview' })).queryAllByText('Day off (change)')).toHaveLength(0))
  })

  it('adds and removes a holiday', async () => {
    const { user } = await open('Holidays')
    expect(await screen.findByText('Republic Day')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-11-01' } })
    await user.type(screen.getByLabelText('Name'), 'Test Holiday')
    await user.click(screen.getByRole('button', { name: 'Add holiday' }))
    const li = (await screen.findByText('Test Holiday')).closest('li')!
    await user.click(within(li).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByText('Test Holiday')).toBeNull())
  })
})
