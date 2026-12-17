import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

const opts = { requireMfa: false, tempPassword: () => 'Temp-Pass-1' }
async function signIn(who: { phone: string; password: string }) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Phone number'), who.phone)
  await user.type(screen.getByLabelText('Password'), who.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  return user
}
const open = async (user: ReturnType<typeof userEvent.setup>, link: string) => user.click(await screen.findByRole('link', { name: link }))

describe('Admin-only imports', () => {
  it('admin imports holidays from CSV after a check; bad lines are listed and skipped', async () => {
    const { services } = renderApp(opts)
    const user = await signIn(DEMO_ACCOUNTS.admin)
    await open(user, 'Schedules')
    await user.click(await screen.findByRole('tab', { name: 'Holidays' }))
    fireEvent.change(await screen.findByLabelText('Holidays CSV'), { target: { value: 'date,name\n2027-01-26,Republic Day\n2027-02-30,Bad\n15/08/2027,Independence Day' } })
    await user.click(screen.getByRole('button', { name: 'Check file' }))
    const check = await screen.findByLabelText('Import check')
    expect(check.textContent).toMatch(/2 to add/)
    expect(check.textContent).toMatch(/Line 3/)
    await user.click(screen.getByRole('button', { name: 'Import 2 holidays' }))
    await waitFor(async () => {
      const dates = (await services.schedules.listHolidays()).map((h) => h.date)
      expect(dates).toContain('2027-01-26')
      expect(dates).toContain('2027-08-15')
      expect(dates).not.toContain('2027-02-30')
    })
  })

  it('a Super User sees neither import', async () => {
    renderApp(opts)
    const user = await signIn(DEMO_ACCOUNTS.superUser)
    await open(user, 'Schedules')
    await user.click(await screen.findByRole('tab', { name: 'Holidays' }))
    expect(screen.queryByLabelText('Holidays CSV')).toBeNull()
    await open(user, 'Employees')
    expect(screen.queryByRole('button', { name: 'Import people' })).toBeNull()
  })

  it('admin imports people from JSON: check shows problems, result shows IDs and one-time passwords', async () => {
    const { services } = renderApp(opts)
    const user = await signIn(DEMO_ACCOUNTS.admin)
    await open(user, 'Employees')
    await user.click(await screen.findByRole('button', { name: 'Import people' }))
    const json = JSON.stringify([{ fullName: 'Asha Naik', phone: '98111 00010', department: 'Front desk' }, { fullName: 'Bad Phone', phone: '1' }])
    fireEvent.change(screen.getByLabelText('People JSON'), { target: { value: json } })
    await waitFor(() => expect((screen.getByRole('button', { name: 'Check file' }) as HTMLButtonElement).disabled).toBe(false))
    await user.click(screen.getByRole('button', { name: 'Check file' }))
    const check = await screen.findByLabelText('Import check')
    expect(within(check).getByText('Ready')).toBeTruthy()
    expect(check.textContent).toMatch(/phone must be a valid/)
    await user.click(screen.getByRole('button', { name: 'Create 1 account' }))
    const result = await screen.findByLabelText('Import result')
    expect(result.textContent).toMatch(/1 account created, 1 not created/)
    expect(within(result).getByText('Temp-Pass-1')).toBeTruthy()
    expect(within(result).getByText(/^E-\d+/)).toBeTruthy()
    expect((await services.employees.list()).some((p) => p.fullName === 'Asha Naik')).toBe(true)
    expect(await services.departments.list()).toContain('Front desk')
  })

  it('broken JSON gives a plain message and creates nothing', async () => {
    renderApp(opts)
    const user = await signIn(DEMO_ACCOUNTS.admin)
    await open(user, 'Employees')
    await user.click(await screen.findByRole('button', { name: 'Import people' }))
    fireEvent.change(screen.getByLabelText('People JSON'), { target: { value: '{oops' } })
    await waitFor(() => expect((screen.getByRole('button', { name: 'Check file' }) as HTMLButtonElement).disabled).toBe(false))
    await user.click(screen.getByRole('button', { name: 'Check file' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/not valid JSON/)
    expect((screen.getByRole('button', { name: /Create 0 accounts/ }) as HTMLButtonElement).disabled).toBe(true)
  })
})
