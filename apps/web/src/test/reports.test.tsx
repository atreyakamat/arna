import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

// Thu 17 Dec 2026, 11:00 IST. The demo shift is Mon-Sat 09:00-18:00.
const NOW = Date.parse('2026-12-17T11:00:00+05:30')
const NEAR = { latitude: 15.5940, longitude: 73.8081 }

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW) })
afterEach(() => vi.useRealTimers())

async function signInManager(user: ReturnType<typeof userEvent.setup>, who: 'superUser' | 'admin' = 'superUser') {
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS[who].phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS[who].password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
}

/** Two daily duties from 16 Dec; on the 16th the employee checks in and ticks only one. */
async function seed() {
  let t = Date.parse('2026-12-15T10:00:00+05:30')
  const r = renderApp({ requireMfa: false, now: () => t })
  const s = r.services
  await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password)
  const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id
  for (const title of ['Open the shutters', 'Count the cash']) {
    const item = await s.checklists.saveItem({ title, recurrence: { kind: 'daily' } } as never)
    await s.checklists.setAssignment({ itemId: item.id, employeeId: empId, assigned: true })
  }
  await s.auth.signOut()
  t = Date.parse('2026-12-16T09:05:00+05:30')
  await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
  const [shop] = await s.workplaces.listForEmployee(empId)
  await s.attendance.record({ workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, idempotencyKey: 'web-rep-0001-pad' } as never)
  const [first] = await s.checklists.myChecklist()
  await s.checklists.complete(first!.id, true)
  await s.auth.signOut()
  t = NOW
  return r
}

describe('Work reports page', () => {
  it('daily: shows who did what on a chosen day, with what was not done, and prints to PDF', async () => {
    await seed()
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Reports' }))
    expect(await screen.findByText(/Daily work report: Thursday, 17 December 2026/)).toBeTruthy()
    expect(screen.getByText(/Today so far/)).toBeTruthy()
    // today (11:00, shift runs to 18:00) nobody who has not checked in is Absent: they are Not in yet
    const today = await screen.findByRole('row', { name: /Demo Employee/ })
    expect(within(today).getByText('Not in yet')).toBeTruthy()
    // the day before: one of two duties done
    await user.click(screen.getByRole('button', { name: 'Previous day' }))
    expect(await screen.findByText(/Daily work report: Wednesday, 16 December 2026/)).toBeTruthy()
    const row = await screen.findByRole('row', { name: /Demo Employee/ })
    await waitFor(() => expect(within(row).getByText('Some done')).toBeTruthy())
    expect(within(row).getByText('1 of 2')).toBeTruthy()
    expect(within(row).getByText('Open the shutters')).toBeTruthy()
    expect(screen.queryByText(/Today so far/)).toBeNull()
    // no future days
    expect((screen.getByLabelText('Day') as HTMLInputElement).max).toBe('2026-12-17')
    await user.click(screen.getByRole('button', { name: 'Today' }))
    expect((screen.getByRole('button', { name: 'Next day' }) as HTMLButtonElement).disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Save as PDF' }))
    expect(print).toHaveBeenCalledTimes(1)
  })

  it('daily: a day whose times were sent later from the phone says so', async () => {
    const r = await seed()
    const s = r.services
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    const me = s.auth.getSession()!.profileId
    const [shop] = await s.workplaces.listForEmployee(me)
    // saved on the phone at 10:00 with no signal, sent at 11:00
    await s.attendance.record({
      workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, idempotencyKey: 'web-rep-off-0001',
      capturedAt: new Date(NOW - 3_600_000).toISOString(), deviceNow: new Date(NOW).toISOString(),
    } as never)
    await s.auth.signOut()
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Reports' }))
    const today = await screen.findByRole('row', { name: /Demo Employee/ })
    expect(await within(today).findByText('Sent later')).toBeTruthy()
    expect(within(today).getByTitle(/saved on the phone without signal/i)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Previous day' }))
    const before = await screen.findByRole('row', { name: /Demo Employee/ })
    await waitFor(() => expect(within(before).getByText('Some done')).toBeTruthy())
    expect(within(before).queryByText('Sent later')).toBeNull()
  })

  it('monthly: totals per person and who fell short on which duty', async () => {
    await seed()
    const user = userEvent.setup()
    await signInManager(user, 'admin')
    await user.click(await screen.findByRole('link', { name: 'Reports' }))
    await user.click(await screen.findByRole('tab', { name: 'Monthly' }))
    expect(await screen.findByText(/Monthly work report: December 2026/)).toBeTruthy()
    const person = await screen.findByRole('row', { name: /Demo Employee/ })
    expect(within(person).getByText('1 of 15')).toBeTruthy() // present 1 of 15 working days (1-17 Dec, Mon-Sat)
    const short = screen.getByRole('region', { name: 'Who fell short' })
    expect(within(short).getByText(/Open the shutters/)).toBeTruthy()
    expect(within(short).getAllByText(/\(Daily, required\)/).length).toBe(2)
    expect((screen.getByLabelText('Month') as HTMLInputElement).max).toBe('2026-12')
  })
})

describe('Reports page: written reports (SOW 6.1)', () => {
  it('shows what an employee wrote today, with the file name, to a Super User', async () => {
    const r = renderApp({ requireMfa: false, now: () => NOW })
    const s = r.services
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    const rep = await s.employeeReports.submit({ workDone: 'Painted the back wall', issues: 'Ran out of tape', remarks: null })
    await s.employeeReports.addFile({ reportId: rep.id, name: 'wall.png', data: new Uint8Array([1, 2, 3]).buffer, contentType: 'image/png' })
    await s.auth.signOut()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Reports' }))
    await user.click(await screen.findByRole('tab', { name: 'Written reports' }))
    expect(await screen.findByText('Painted the back wall')).toBeTruthy()
    expect(screen.getByText('Ran out of tape')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'wall.png' })).toBeTruthy()
    // pictures follow the task-photo rule: management sees when they will be deleted, so they can save them in time
    expect(screen.getByText('Pictures are deleted on 16 Jan 2027. Open and save the ones you need to keep.')).toBeTruthy()
  })

  it('says so when nobody wrote a report that day', async () => {
    renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await signInManager(user, 'admin')
    await user.click(await screen.findByRole('link', { name: 'Reports' }))
    await user.click(await screen.findByRole('tab', { name: 'Written reports' }))
    expect(await screen.findByText('No written reports for this day')).toBeTruthy()
  })
})
