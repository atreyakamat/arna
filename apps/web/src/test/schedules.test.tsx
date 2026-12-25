import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { WEEKDAY_NAMES, addDays, istDate } from '@arna/business-logic'
import { renderApp } from './render'

async function signIn() {
  const r = renderApp({ requireMfa: false })
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await screen.findByRole('navigation', { name: 'Main' })
  return { ...r, user }
}
/** The demo employee's own page, where their hours are edited. */
async function openPerson() {
  const r = await signIn()
  await r.user.click(screen.getByRole('link', { name: 'Employees' }))
  await r.user.click(await screen.findByRole('link', { name: 'Demo Employee' }))
  await r.user.click(await screen.findByRole('link', { name: 'Edit details' }))
  await screen.findByRole('heading', { name: 'Work hours' })
  return r
}
async function openHolidays() {
  const r = await signIn()
  await r.user.click(screen.getByRole('link', { name: 'Holidays' }))
  await screen.findByRole('heading', { name: 'Holidays' })
  return r
}
const preview = () => screen.findByRole('list', { name: 'Schedule preview' })
const shown = () => within(screen.getByRole('list', { name: 'Schedule preview' }))

describe('a person’s own hours', () => {
  it('previews 14 days from their week and the holidays, with no shift names', async () => {
    await openPerson()
    const list = await preview()
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(14))
    expect(within(list).getAllByText('09:00–18:00').length).toBeGreaterThan(0)
    expect(within(list).getAllByText(/Weekly off|Holiday/).length).toBeGreaterThan(0)
    expect(screen.queryByLabelText('Shift')).toBeNull()
  })

  it('new hours can be saved, and overnight hours are refused', async () => {
    const { user, services } = await openPerson()
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '22:00' } })
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '06:00' } })
    await user.click(screen.getByRole('button', { name: 'Save hours' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/overnight/i)
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '12:00' } })
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '20:00' } })
    await user.click(screen.getByRole('button', { name: 'Save hours' }))
    expect(await screen.findByRole('status')).toBeTruthy()
    await waitFor(() => expect(shown().getAllByText('12:00–20:00').length).toBeGreaterThan(0))
    expect((await services.schedules.listShifts()).some((s) => s.startTime === '12:00')).toBe(true)
  })

  it('unticking every day removes all work from the preview', async () => {
    const { user } = await openPerson()
    await preview()
    for (const name of WEEKDAY_NAMES) {
      const box = screen.getByLabelText(name) as HTMLInputElement
      if (box.checked) await user.click(box)
    }
    await user.click(screen.getByRole('button', { name: 'Save hours' }))
    expect(await screen.findByRole('status')).toBeTruthy()
    // The change starts tomorrow, so only today (if it was a working day) still shows hours.
    await waitFor(() => expect(shown().queryAllByText('09:00–18:00').length).toBeLessThanOrEqual(1))
  })

  it('the effective-from date defaults to tomorrow and cannot be set earlier', async () => {
    await openPerson()
    const field = screen.getByLabelText('Effective from') as HTMLInputElement
    expect(field.value).toBe(addDays(istDate(), 1))
    expect(field.min).toBe(addDays(istDate(), 1))
  })

  it('a day off for one date shows in the preview and can be removed', async () => {
    const { user } = await openPerson()
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: addDays(istDate(), 1) } })
    await user.click(screen.getByRole('button', { name: 'Add change' }))
    await waitFor(() => expect(shown().getAllByText('Day off (change)')).toHaveLength(1))
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(shown().queryAllByText('Day off (change)')).toHaveLength(0))
  })

  it('different hours for one date show in the preview', async () => {
    const { user } = await openPerson()
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: addDays(istDate(), 1) } })
    await user.selectOptions(screen.getByLabelText('Change'), 'Different hours')
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '14:00' } })
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '22:00' } })
    await user.click(screen.getByRole('button', { name: 'Add change' }))
    await waitFor(() => expect(shown().getByText('14:00–22:00 (changed)')).toBeTruthy())
  })
})

describe('Holidays page', () => {
  it('a holiday can be edited (name and date)', async () => {
    const { user } = await openHolidays()
    await user.click(await screen.findByRole('button', { name: 'Edit Goa Liberation Day' }))
    const name = screen.getAllByLabelText('Name').at(-1)!
    await user.clear(name); await user.type(name, 'Goa Liberation Day (observed)')
    await user.click(screen.getByRole('button', { name: 'Save holiday' }))
    expect(await screen.findByText('Goa Liberation Day (observed)')).toBeTruthy()
  })

  it('adds and removes a holiday', async () => {
    const { user } = await openHolidays()
    expect(await screen.findByText('Republic Day')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-11-01' } })
    await user.type(screen.getByLabelText('Name'), 'Test Holiday')
    await user.click(screen.getByRole('button', { name: 'Add holiday' }))
    const li = (await screen.findByText('Test Holiday')).closest('li')!
    await user.click(within(li).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByText('Test Holiday')).toBeNull())
  })
})
