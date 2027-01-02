import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { DEMO_ACCOUNTS, ServiceError } from '@arna/services'
import { renderApp } from './render'

const NOW = Date.parse('2026-12-16T10:00:00+05:30')
const NEAR = { latitude: 15.594, longitude: 73.8081 }

async function signIn(user: ReturnType<typeof userEvent.setup>, who: 'superUser' | 'admin' = 'superUser') {
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS[who].phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS[who].password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('Performance page', () => {
  async function world() {
    let clock = Date.parse('2026-12-14T09:00:00+05:30')
    const { services } = renderApp({ requireMfa: false, now: () => clock })
    // the demo employee works 09:00-13:00 on 14 Dec, then checks in on 15 Dec and never checks out
    await services.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    const me = services.auth.getSession()!.profileId
    const [shop] = await services.workplaces.listForEmployee(me)
    const punch = (eventType: 'check_in' | 'check_out', key: string) =>
      services.attendance.record({ workplaceId: shop!.id, eventType, gpsState: 'ok', ...NEAR, idempotencyKey: `web-pay-${key}-pad`, note: eventType === 'check_out' ? 'Done' : undefined } as never)
    await punch('check_in', 'a')
    clock = Date.parse('2026-12-14T13:00:00+05:30')
    await punch('check_out', 'b')
    clock = Date.parse('2026-12-15T09:00:00+05:30')
    await punch('check_in', 'c')
    await services.auth.signOut()
    clock = NOW
    return services
  }

  it('shows each person\'s month, the day-by-day view, and gives an incentive with a quick amount', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW) // the page's own "today" (the incentive is dated the last day shown)
    onTestFinished(() => { vi.useRealTimers() })
    await world()
    const user = userEvent.setup()
    await signIn(user)
    await user.click(await screen.findByRole('link', { name: 'Performance' }))
    const name = await screen.findByRole('button', { name: 'Demo Employee' }, { timeout: 4000 })
    expect(screen.getByRole('group', { name: /Late arrivals/ })).toBeTruthy()
    await user.click(name)
    expect(await screen.findByText('Demo Employee: December 2026')).toBeTruthy()
    expect(screen.getAllByText('Never checked out', { selector: 'span' }).length).toBeGreaterThan(0)
    expect(screen.getByRole('img', { name: /^Days:/ })).toBeTruthy()

    await user.click(screen.getAllByRole('button', { name: 'Reward…' })[0]!)
    await user.click(screen.getByRole('button', { name: '₹500' }))
    await user.type(screen.getByLabelText('Reason (they see this)'), 'Great month')
    await user.click(screen.getByRole('button', { name: 'Give ₹500' }))
    expect(await screen.findByText('Incentive given.')).toBeTruthy()
    expect(await screen.findByText('+₹500')).toBeTruthy()
  })

  it('sets a monthly salary, raises a penalty and shows the salary draft with its warnings', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW) // the page opens on its own "today"
    onTestFinished(() => { vi.useRealTimers() })
    await world()
    const user = userEvent.setup()
    await signIn(user)
    await user.click(await screen.findByRole('link', { name: 'Performance' }))
    await user.click(await screen.findByRole('tab', { name: 'Pay per person' }, { timeout: 4000 }))
    await user.selectOptions(await screen.findByLabelText('Employee'), 'Demo Employee')
    await user.type(screen.getByLabelText('₹ a month'), '30000')
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } })
    await user.click(screen.getByRole('button', { name: 'Save pay' }))
    expect(await screen.findByText(/Saved: ₹30,000 a month from/)).toBeTruthy()

    await user.click(screen.getByRole('tab', { name: 'Penalties and incentives' }))
    await user.selectOptions(await screen.findByLabelText('Employee'), 'Demo Employee')
    fireEvent.change(screen.getByLabelText('Day it is about'), { target: { value: '2026-12-15' } }) // the page's own "today" is the real clock
    await user.type(screen.getByLabelText('Reason (the employee sees this)'), 'Did not check out')
    await user.click(await screen.findByRole('button', { name: 'Raise ₹200 penalty' }))
    expect(await screen.findByText('Penalty sent. It counts only once the employee signs for it.')).toBeTruthy()
    expect(await screen.findByText('Waiting for a signature', { selector: 'span' })).toBeTruthy()

    await user.click(screen.getByRole('tab', { name: 'Salary' }))
    expect(await screen.findByText('Draft')).toBeTruthy()
    expect(await screen.findAllByText('₹30,000 a month')).not.toHaveLength(0)
    expect(screen.getByText('1 check-in never checked out (counted 0)')).toBeTruthy()
    expect(screen.getByText('1 penalty not signed (not counted)')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Finalise/ })).toBeNull() // December is not over
  })

  it('salary day by day: from the salary to the total, with the signed penalty and its words; a refused one takes nothing', async () => {
    const services = await world()
    const signInAs = async (who: 'employee' | 'superUser' | 'admin') => { await services.auth.signOut(); await services.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password) }
    await signInAs('superUser')
    const empId = (await services.employees.list()).find((p) => p.fullName === 'Demo Employee')!.id
    await services.pay.setRate({ employeeId: empId, rupees: 30_000, effectiveFrom: '2026-12-01' })
    const raise = (reason: string, rupees: number, kind: 'penalty' | 'incentive' = 'penalty') => services.pay.raise({ employeeId: empId, kind, workDate: '2026-12-15', reason, rupees })
    const signedOne = await raise('Did not check out', 200)
    const refusedOne = await raise('Till left open', 900)
    await raise('Stock count', 500, 'incentive')
    await signInAs('employee')
    await services.pay.sign({ id: signedOne.id, name: 'Demo Employee', amountPaise: 20_000, workDate: '2026-12-15', reason: 'Did not check out' })
    await services.pay.refuse({ id: refusedOne.id, reason: 'It was not me' })
    await signInAs('admin')
    const line = (await services.pay.salaryMonth('2026-12')).lines.find((l) => l.employeeId === empId)!
    expect(line).toMatchObject({ penaltyPaise: 20_000, incentivePaise: 50_000, pendingPenalties: 1 })
    await services.auth.signOut()

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    onTestFinished(() => { vi.useRealTimers() })
    const user = userEvent.setup()
    await signIn(user, 'admin')
    await user.click(await screen.findByRole('link', { name: 'Performance' }))
    await user.click(await screen.findByRole('tab', { name: 'Salary' }, { timeout: 4000 }))
    await user.click(await screen.findByRole('button', { name: 'Demo Employee' }))
    const table = await screen.findByRole('table', { name: 'Demo Employee, salary day by day' })
    const rows = within(table).getAllByRole('row').map((r) => r.textContent ?? '')
    expect(rows[1]).toContain('Monthly salary₹30,000')
    expect(rows.filter((r) => r.includes('Absent')).every((r) => r.includes('−₹1,000'))).toBe(true)
    expect(rows.some((r) => r.includes('Penalty, signed: Did not check out') && r.includes('−₹200'))).toBe(true)
    expect(rows.some((r) => r.includes('Incentive: Stock count') && r.includes('+₹500'))).toBe(true)
    expect(rows.some((r) => r.includes('Till left open'))).toBe(false)
    // the last line before the total already shows the total
    const total = rows.at(-1)!.replace('Total', '')
    expect(rows.at(-2)!.endsWith(total)).toBe(true)

    await user.click(screen.getByRole('tab', { name: 'Penalties and incentives' }))
    expect(await screen.findByText(/^Signed by Demo Employee.*I agree to this penalty of ₹200\.00 for 15 Dec 2026/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Answer…' }))
    await user.type(screen.getByLabelText(/Asking again does not make it count/), 'Please look again')
    await user.click(screen.getByRole('button', { name: 'Ask them again' }))
    expect(await screen.findByText('Waiting for a signature', { selector: 'span' })).toBeTruthy()
    expect((await services.pay.salaryMonth('2026-12')).lines.find((l) => l.employeeId === empId)).toMatchObject({ penaltyPaise: 20_000, pendingPenalties: 1 })
  })

  it('hours by day: everyone on one day, and the day before with a forgotten check-out marked', async () => {
    await world()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    onTestFinished(() => { vi.useRealTimers() })
    const user = userEvent.setup()
    await signIn(user)
    await user.click(await screen.findByRole('link', { name: 'Performance' }))
    await user.click(await screen.findByRole('tab', { name: 'Hours by day' }, { timeout: 4000 }))
    const row = () => screen.getByText('Demo Employee').closest('tr')!.textContent
    await screen.findByText('Demo Employee')
    expect(row()).toContain('Not in yet')
    expect((screen.getByRole('button', { name: 'Next day' }) as HTMLButtonElement).disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Previous day' }))
    await waitFor(() => expect(row()).toContain('Never checked out: not counted'))
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-14' } })
    await waitFor(() => expect(row()).toContain('4 h'))
    expect(screen.getByRole('heading', { name: /Monday,? 14 December 2026: 4 h in all/ })).toBeTruthy()
  })

  it('a Super User changes the settings', async () => {
    renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signIn(user)
    await user.click(await screen.findByRole('link', { name: 'Performance' }))
    await user.click(await screen.findByRole('tab', { name: 'Settings' }, { timeout: 4000 }))
    await user.type(await screen.findByLabelText('Penalty amount (₹)'), '300')
    await user.click(screen.getByLabelText('Separate casual and sick days'))
    await user.type(screen.getByLabelText('Casual days'), '8')
    await user.type(screen.getByLabelText('Sick days'), '7')
    await user.click(screen.getByRole('button', { name: 'Save settings' }))
    expect(await screen.findByText('Saved.')).toBeTruthy()
    expect(screen.getByText('₹300')).toBeTruthy()
    expect(screen.getByText('8 casual + 7 sick days')).toBeTruthy()
  })

  it('the Admin types the day pay starts on and it applies at once; a Super User only sees it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    onTestFinished(() => { vi.useRealTimers() })
    const services = await world()
    const user = userEvent.setup()
    await signIn(user, 'admin')
    await user.click(await screen.findByRole('link', { name: 'Performance' }))
    await user.click(await screen.findByRole('tab', { name: 'Settings' }))
    const box = await screen.findByLabelText('Pay starts on day')
    const save = screen.getByRole('button', { name: 'Save pay dates' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    await user.type(box, '32')
    expect(await screen.findByText('Enter a day from 1 to 31')).toBeTruthy()
    await user.clear(box)
    await user.type(box, '14')
    expect(await screen.findByText('14 Dec 2026 to 13 Jan 2027')).toBeTruthy()
    await user.click(save)
    expect(await screen.findByText('Saved. Nobody was told.')).toBeTruthy()
    expect(await services.pay.period()).toMatchObject({ start: '2026-12-14', end: '2027-01-13', startDay: 14 })
  })

  it('a Super User sees the pay dates and cannot change them', async () => {
    renderApp({ requireMfa: false })
    const user = userEvent.setup()
    await signIn(user)
    await user.click(await screen.findByRole('link', { name: 'Performance' }))
    await user.click(await screen.findByRole('tab', { name: 'Settings' }))
    expect(await screen.findByText('Only the Admin can change the pay dates.')).toBeTruthy()
    expect(screen.queryByLabelText('Pay starts on day')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save pay dates' })).toBeNull()
  })

  it('the old Pay address opens Performance', async () => {
    renderApp({ requireMfa: false, now: () => NOW }, '/pay')
    const user = userEvent.setup()
    await signIn(user)
    expect(await screen.findByRole('heading', { name: 'Performance' }, { timeout: 4000 })).toBeTruthy()
  })
})

describe('Checklists: as required', () => {
  it('creates an "as required" item and sends it for today', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signIn(user)
    await user.click(await screen.findByRole('link', { name: 'Checklists' }))
    await user.click(await screen.findByRole('tab', { name: 'Shared duties' }))
    await user.click(await screen.findByRole('button', { name: 'New checklist item' }))
    await user.type(screen.getByLabelText('Title'), 'Clean the spill')
    await user.selectOptions(screen.getByLabelText('Type and repeat'), 'as_required')
    await user.click(screen.getByRole('button', { name: 'Create item' }))
    expect(await screen.findByText('As required', { selector: 'span' })).toBeTruthy()
    await user.click(await screen.findByRole('checkbox', { name: 'Demo Employee' }))
    await user.click(screen.getByRole('button', { name: 'Send for today' }))
    expect(await screen.findByText('Sent to 1 person')).toBeTruthy()
    await waitFor(async () => expect((await services.checklists.listOccurrences({ date: '2026-12-16' })).map((o) => o.source)).toEqual(['as_required']))
  })
})

describe('Monthly statement download', () => {
  it('Download salary statement hands over an Excel file named for the month, with the people in it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    onTestFinished(() => { vi.useRealTimers(); vi.restoreAllMocks() })
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    void services
    const blobs: Blob[] = []
    const create = vi.fn((b: Blob) => { blobs.push(b); return 'blob:statement' })
    Object.defineProperty(URL, 'createObjectURL', { value: create, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true })
    const names: string[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download) })

    const user = userEvent.setup()
    await signIn(user)
    await user.click(await screen.findByRole('link', { name: 'Performance' }))
    await user.click(await screen.findByRole('tab', { name: 'Salary' }, { timeout: 4000 }))
    await user.click(await screen.findByRole('button', { name: 'Download salary statement' }))
    await waitFor(() => expect(names).toEqual(['arna-salary-statement-2026-12.xlsx']))
    expect(click).toHaveBeenCalledTimes(1)
    expect(blobs[0]!.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(blobs[0]!.size).toBeGreaterThan(1000)
  })

  it('shows the error and downloads nothing when the statement cannot be read', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    onTestFinished(() => { vi.useRealTimers(); vi.restoreAllMocks() })
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    services.pay.monthlyStatement = () => Promise.reject(new ServiceError('VALIDATION', 'Choose a month in the last two years'))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const user = userEvent.setup()
    await signIn(user)
    await user.click(await screen.findByRole('link', { name: 'Performance' }))
    await user.click(await screen.findByRole('tab', { name: 'Salary' }, { timeout: 4000 }))
    await user.click(await screen.findByRole('button', { name: 'Download salary statement' }))
    expect(await screen.findByText(/Choose a month in the last two years/)).toBeTruthy()
    expect(click).not.toHaveBeenCalled()
  })
})
