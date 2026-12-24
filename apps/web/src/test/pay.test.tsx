import { fireEvent, screen, waitFor } from '@testing-library/react'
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
    expect(await screen.findByText('Penalty sent. It counts once the employee accepts it.')).toBeTruthy()
    expect(await screen.findByText('Waiting for the employee', { selector: 'span' })).toBeTruthy()

    await user.click(screen.getByRole('tab', { name: 'Salary' }))
    expect(await screen.findByText('Draft')).toBeTruthy()
    expect(await screen.findAllByText('₹30,000 a month')).not.toHaveLength(0)
    expect(screen.getByText('1 check-in never checked out (counted 0)')).toBeTruthy()
    expect(screen.getByText('1 penalty still waiting (not counted)')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Finalise/ })).toBeNull() // December is not over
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
  it('Download monthly statement hands over an Excel file named for the month, with the people in it', async () => {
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
    await user.click(await screen.findByRole('button', { name: 'Download monthly statement' }))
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
    await user.click(await screen.findByRole('button', { name: 'Download monthly statement' }))
    expect(await screen.findByText(/Choose a month in the last two years/)).toBeTruthy()
    expect(click).not.toHaveBeenCalled()
  })
})
