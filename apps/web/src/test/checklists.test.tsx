import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'
import { describeRecurrence } from '../lib/recurrence'

const NOW = Date.parse('2026-12-16T09:05:00+05:30') // a Wednesday working day for the demo employee
const DAY = 86_400_000
const NEAR = { latitude: 15.594, longitude: 73.8081 }

async function signInManager(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('describeRecurrence', () => {
  it('reads naturally', () => {
    expect(describeRecurrence({ kind: 'daily' })).toBe('Every working day')
    expect(describeRecurrence({ kind: 'weekdays', days: [5, 1] })).toBe('On Mon, Fri')
    expect(describeRecurrence({ kind: 'weekly', day: 0 })).toBe('Every Sun')
    expect(describeRecurrence({ kind: 'monthly', day: 31 })).toContain('last day of shorter months')
  })
})

describe('Checklists page', () => {
  it('creates an item, assigns it, and generates the daily view', async () => {
    let clock = NOW - DAY // duties assigned "today" start tomorrow, so assign a day before the day we look at
    const { services } = renderApp({ requireMfa: false, now: () => clock })
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Checklists' }))
    await user.click(await screen.findByRole('tab', { name: 'Shared duties' }))
    await user.click(await screen.findByRole('button', { name: 'New checklist item' }))
    await user.type(screen.getByLabelText('Title'), 'Open the shutters')
    await user.click(screen.getByRole('button', { name: 'Create item' }))
    expect(await screen.findByText('Every working day')).toBeTruthy()
    await user.click(await screen.findByLabelText('Demo Employee'))
    await vi_waitFor(async () => expect(await services.checklists.listAssignments()).toHaveLength(1))
    clock = NOW
    await user.click(screen.getByRole('tab', { name: 'Daily view' }))
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-16' } })
    await user.click(screen.getByRole('button', { name: 'Generate this day' }))
    const table = await screen.findByRole('table')
    expect(within(table).getByText('Open the shutters')).toBeTruthy()
    expect(within(table).getByText('pending')).toBeTruthy()
  })

  it('shows an early check-out with its reason and the items left undone', async () => {
    let clock = NOW - DAY
    const { services } = renderApp({ requireMfa: false, now: () => clock })
    await services.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password)
    const empId = (await services.employees.list()).find((p) => p.role === 'employee')!.id
    const item = await services.checklists.saveItem({ title: 'Count the till', recurrence: { kind: 'daily' } } as never)
    await services.checklists.setAssignment({ itemId: item.id, employeeId: empId, assigned: true })
    clock = NOW
    await services.auth.signOut()
    await services.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    const [shop] = await services.workplaces.listForEmployee(empId)
    const base = { workplaceId: shop!.id, gpsState: 'ok', ...NEAR } as const
    await services.attendance.record({ ...base, eventType: 'check_in', idempotencyKey: 'cl-web-key-1' })
    await services.attendance.record({ ...base, eventType: 'check_out', exceptionReason: 'Family emergency', idempotencyKey: 'cl-web-key-2' })
    await services.auth.signOut()
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Checklists' }))
    await user.click(await screen.findByRole('tab', { name: 'Early check-outs' }))
    expect(await screen.findByText(/Family emergency/)).toBeTruthy()
    expect(screen.getByText(/Not done: Count the till/)).toBeTruthy()
  })
})

async function vi_waitFor(fn: () => Promise<void>) {
  const { waitFor } = await import('@testing-library/react')
  await waitFor(fn)
}


describe('One person\'s checklist', () => {
  it('asks for the employee, then adds, edits and deletes, keeping a record', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Checklists' }))
    expect(screen.queryByLabelText('New daily task')).toBeNull()
    await user.selectOptions(await screen.findByLabelText('Person'), 'Demo Employee')
    await user.type(await screen.findByLabelText('New daily task'), 'Water the plants{Enter}')
    await user.click(await screen.findByRole('button', { name: 'Edit Water the plants' }))
    const form = screen.getByRole('form', { name: 'Change task' })
    await user.clear(within(form).getByLabelText('Task'))
    await user.type(within(form).getByLabelText('Task'), 'Water all plants')
    await user.click(within(form).getByRole('button', { name: 'Save changes' }))
    await user.click(await screen.findByRole('button', { name: 'Delete Water all plants' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    await vi_waitFor(async () => expect(await services.checklists.listAssignments()).toHaveLength(0))
    expect(await screen.findByText('Changed "Water the plants": name: "Water the plants" to "Water all plants"')).toBeTruthy()
    expect(screen.getByText('Deleted "Water all plants"')).toBeTruthy()
  })

  it('moves a task between daily, monthly and as required', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Checklists' }))
    await user.selectOptions(await screen.findByLabelText('Person'), 'Demo Employee')
    await user.type(await screen.findByLabelText('New daily task'), 'Count the linen{Enter}')
    const move = async (to: string) => {
      await user.click(await screen.findByRole('button', { name: 'Edit Count the linen' }))
      const form = screen.getByRole('form', { name: 'Change task' })
      await user.selectOptions(within(form).getByLabelText('Goes in'), to)
      await user.click(within(form).getByRole('button', { name: 'Save changes' }))
    }
    const rule = async () => (await services.checklists.listItems()).filter((i) => i.title === 'Count the linen' && i.status === 'active').at(-1)!.recurrence
    await move('monthly')
    await vi_waitFor(async () => expect(await rule()).toEqual({ kind: 'monthly', day: 15 }))
    expect(await screen.findByRole('heading', { name: /Monthly \(1\)/ })).toBeTruthy()
    await move('as_required')
    await vi_waitFor(async () => expect(await rule()).toEqual({ kind: 'as_required' }))
    await move('daily')
    await vi_waitFor(async () => expect(await rule()).toEqual({ kind: 'daily' }))
  })
})
