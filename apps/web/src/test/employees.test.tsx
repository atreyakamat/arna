import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

async function signInAs(account: { phone: string; password: string }) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Phone number'), account.phone)
  await user.type(screen.getByLabelText('Password'), account.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await user.click(await screen.findByRole('link', { name: 'Employees' }))
  await screen.findByRole('heading', { name: 'Employees' })
  return user
}
const opts = { requireMfa: false, tempPassword: () => 'Temp-Pass-1' }

describe('Employees page', () => {
  it('lists seeded accounts and filters by search', async () => {
    renderApp(opts)
    const user = await signInAs(DEMO_ACCOUNTS.superUser)
    expect(await screen.findByText('Demo Employee')).toBeTruthy()
    await user.type(screen.getByLabelText('Search'), 'zzz')
    expect(await screen.findByText('No matches')).toBeTruthy()
  })

  it('creates an employee and shows the temporary password once', async () => {
    renderApp(opts)
    const user = await signInAs(DEMO_ACCOUNTS.superUser)
    await user.click(screen.getByRole('button', { name: 'Add employee' }))
    await user.type(screen.getByLabelText('Full name'), 'Riya Naik')
    await user.type(screen.getByLabelText('Phone number'), '98765 43210')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Account created for Riya Naik')).toBeTruthy()
    expect(screen.getByText('Temp-Pass-1')).toBeTruthy()
    expect((await screen.findAllByText('+919876543210')).length).toBe(2) // success card + new table row
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByText('Temp-Pass-1')).toBeNull()
  })

  it('creates a new department while adding a person and saves their work details', async () => {
    renderApp(opts)
    const user = await signInAs(DEMO_ACCOUNTS.superUser)
    await user.click(screen.getByRole('button', { name: 'Add employee' }))
    await user.type(screen.getByLabelText('Full name'), 'Arpan Gupta')
    await user.type(screen.getByLabelText('Phone number'), '99224 53198')
    await user.type(screen.getByLabelText('Job title'), 'Supervisor')
    await user.selectOptions(screen.getByLabelText('Department'), '+ New department…')
    await user.type(screen.getByLabelText('Type the new department name, then press Add'), 'Housekeeping')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect((screen.getByLabelText('Department') as HTMLSelectElement).value).toBe('Housekeeping'))
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Account created for Arpan Gupta')).toBeTruthy()
    expect(screen.queryByText(/The account was created, but/)).toBeNull()
    expect(screen.getByText(/ID:/)).toBeTruthy()
  })

  it('rejects an invalid phone with a clear message', async () => {
    renderApp(opts)
    const user = await signInAs(DEMO_ACCOUNTS.superUser)
    await user.click(screen.getByRole('button', { name: 'Add employee' }))
    await user.type(screen.getByLabelText('Full name'), 'Bad Phone')
    await user.type(screen.getByLabelText('Phone number'), '12345')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/\+91/)
  })

  it('only the Admin can add Super Users (20 Dec 2026); nobody can add a second Admin', async () => {
    const { unmount } = renderApp(opts)
    let user = await signInAs(DEMO_ACCOUNTS.superUser)
    await user.click(screen.getByRole('button', { name: 'Add employee' }))
    expect(screen.queryByRole('option', { name: 'Super User' })).toBeNull()
    expect(screen.getByText('Only the Admin adds Super Users.')).toBeTruthy()
    expect(screen.queryByRole('option', { name: 'Admin' })).toBeNull()
    unmount()

    renderApp(opts)
    user = await signInAs(DEMO_ACCOUNTS.admin)
    await user.click(screen.getByRole('button', { name: 'Add employee' }))
    expect(screen.getByRole('option', { name: 'Super User' })).toBeTruthy()
    expect(screen.queryByRole('option', { name: 'Admin' })).toBeNull() // one Admin only
  })

  it('deactivates an employee; they cannot be deactivated by themselves (no button on own row)', async () => {
    const { services } = renderApp(opts)
    const user = await signInAs(DEMO_ACCOUNTS.superUser)
    const row = (await screen.findByText('Demo Employee')).closest('tr')!
    await user.click(within(row).getByRole('button', { name: 'Deactivate' }))
    await waitFor(() => expect(within(row).getByText('Deactivated')).toBeTruthy())
    const own = screen.getByText('Demo Super User').closest('tr')!
    expect(within(own).queryByRole('button', { name: 'Deactivate' })).toBeNull()
    // the admin row has no action for a super user either
    const admin = screen.getByText('Demo Admin').closest('tr')!
    expect(within(admin).queryByRole('button', { name: 'Deactivate' })).toBeNull()
    await services.auth.signOut()
    await expect(services.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)).rejects.toThrow()
  })

  it('the pop-up sets work days, workplace and their own tasks at creation; the ID is automatic', async () => {
    const { services } = renderApp(opts)
    const user = await signInAs(DEMO_ACCOUNTS.superUser)
    await services.schedules.createShift({ name: 'Day', startTime: '09:00', endTime: '17:00' } as never)
    const shift = (await services.schedules.listShifts())[0]! // the pop-up pre-selects the first shift
    await services.checklists.saveItem({ title: 'Somebody else\'s duty', recurrence: { kind: 'daily' } } as never)
    await user.click(screen.getByRole('button', { name: 'Add employee' }))
    await user.type(screen.getByLabelText('Full name'), 'Meera Shah')
    await user.type(screen.getByLabelText('Phone number'), '98111 22233')
    expect(screen.getAllByText(/assigned automatically/).length).toBeGreaterThan(0)
    expect(screen.queryByText('Somebody else\'s duty')).toBeNull() // earlier items are never offered to a new person
    await user.click(screen.getByRole('button', { name: 'Add daily task' }))
    await user.type(screen.getByLabelText('Daily task 1'), 'Open the shp')
    await user.type(screen.getByLabelText('Daily task 1'), '{Backspace}op')
    await user.click(screen.getByRole('button', { name: 'Add monthly task' }))
    await user.type(screen.getByLabelText('Monthly task 1'), 'File the bills')
    await user.click(screen.getByRole('button', { name: 'Add as required task' }))
    await user.type(screen.getByLabelText('As required task 1'), 'Clean a spill')
    await user.click(screen.getByLabelText('Sunday')) // work Sundays too
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Account created for Meera Shah')).toBeTruthy()
    expect(screen.getByText(/ID:/)).toBeTruthy()
    expect(screen.getByText(/start on 20/)).toBeTruthy()
    const meera = (await services.employees.list()).find((p) => p.fullName === 'Meera Shah')!
    const rows = await services.schedules.listWeekly(meera.id)
    expect(rows.map((r) => r.weekday).sort()).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(rows.every((r) => r.shiftId === shift.id)).toBe(true)
    const own = (await services.checklists.listItems()).filter((i) => i.ownerId === meera.id)
    expect(own.map((i) => [i.title, i.recurrence.kind]).sort()).toEqual([['Clean a spill', 'as_required'], ['File the bills', 'monthly'], ['Open the shop', 'daily']])
    expect((await services.checklists.listAssignments()).filter((a) => a.employeeId === meera.id)).toHaveLength(3)
  })

  it('a workplace and a shift can be created inside the pop-up and are picked automatically', async () => {
    const { services } = renderApp(opts)
    const user = await signInAs(DEMO_ACCOUNTS.superUser)
    await user.click(screen.getByRole('button', { name: 'Add employee' }))
    await user.type(screen.getByLabelText('Full name'), 'Ravi Kamat')
    await user.type(screen.getByLabelText('Phone number'), '98111 77788')
    await user.click(await screen.findByRole('button', { name: '+ New workplace' }))
    const wp = screen.getByRole('group', { name: 'New workplace' })
    await user.type(within(wp).getByLabelText('Workplace name'), 'Mapusa Stall')
    await user.type(within(wp).getByLabelText('Coordinates'), '15.5937, 73.8081')
    await user.click(within(wp).getByRole('button', { name: 'Add workplace' }))
    expect(await screen.findByLabelText('Mapusa Stall')).toBeTruthy()
    await user.click(await screen.findByRole('button', { name: '+ New shift' }))
    const sh = screen.getByRole('group', { name: 'New shift' })
    await user.type(within(sh).getByLabelText('Shift name'), 'Stall day')
    await user.click(within(sh).getByRole('button', { name: 'Add shift' }))
    await waitFor(() => expect(screen.getAllByRole('option', { name: /Stall day/ }).length).toBeGreaterThan(0))
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Account created for Ravi Kamat')).toBeTruthy()
    const ravi = (await services.employees.list()).find((p) => p.fullName === 'Ravi Kamat')!
    const places = await services.workplaces.listForEmployee(ravi.id)
    expect(places.map((w) => w.name)).toEqual(['Mapusa Stall'])
    const rows = await services.schedules.listWeekly(ravi.id)
    expect(rows).toHaveLength(6)
  })

  it('only the Admin can reset a password; a Super User sees no Reset button', async () => {
    renderApp(opts)
    await signInAs(DEMO_ACCOUNTS.superUser)
    await screen.findByText('Demo Employee')
    expect(screen.queryByRole('button', { name: 'Reset password' })).toBeNull()
    expect(screen.queryByText('Password requests')).toBeNull()
  })

  it('the Admin sees a password request and generates a new code from it', async () => {
    const { services } = renderApp(opts)
    await services.auth.requestPasswordReset(DEMO_ACCOUNTS.employee.phone)
    const user = await signInAs(DEMO_ACCOUNTS.admin)
    expect(await screen.findByText('Password requests')).toBeTruthy()
    await user.click(await screen.findByRole('button', { name: 'Generate new code' }))
    expect(await screen.findByText(/New temporary password for/)).toBeTruthy()
    expect(screen.getByText('Temp-Pass-1')).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('Password requests')).toBeNull())
  })
})
