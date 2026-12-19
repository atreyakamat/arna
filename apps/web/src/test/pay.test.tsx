import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

const NOW = Date.parse('2026-12-16T10:00:00+05:30')
const NEAR = { latitude: 15.594, longitude: 73.8081 }

async function signIn(user: ReturnType<typeof userEvent.setup>, who: 'superUser' | 'admin' = 'superUser') {
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS[who].phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS[who].password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('Pay page', () => {
  it('sets a rate, raises a penalty and shows the salary draft with its warnings', async () => {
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

    const user = userEvent.setup()
    await signIn(user)
    await user.click(await screen.findByRole('link', { name: 'Pay' }))
    await user.click(await screen.findByRole('tab', { name: 'Hourly rates' }, { timeout: 4000 }))
    await user.selectOptions(await screen.findByLabelText('Employee'), 'Demo Employee')
    await user.type(screen.getByLabelText('₹ per hour'), '100')
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } })
    await user.click(screen.getByRole('button', { name: 'Save rate' }))
    expect(await screen.findByText(/Saved: ₹100\/h from/)).toBeTruthy()

    await user.click(screen.getByRole('tab', { name: 'Penalties and incentives' }))
    await user.selectOptions(await screen.findByLabelText('Employee'), 'Demo Employee')
    fireEvent.change(screen.getByLabelText('Day it is about'), { target: { value: '2026-12-15' } }) // the page's own "today" is the real clock
    await user.type(screen.getByLabelText('Reason (the employee sees this)'), 'Did not check out')
    await user.click(await screen.findByRole('button', { name: 'Raise ₹200 penalty' }))
    expect(await screen.findByText('Penalty sent. It counts once the employee accepts it.')).toBeTruthy()
    expect(await screen.findByText('Waiting for the employee', { selector: 'span' })).toBeTruthy()

    await user.click(screen.getByRole('tab', { name: 'Salary' }))
    expect(await screen.findByText('Draft')).toBeTruthy()
    expect(await screen.findAllByText('₹400')).not.toHaveLength(0) // 4 h at ₹100
    expect(screen.getByText('1 check-in never checked out (counted 0)')).toBeTruthy()
    expect(screen.getByText('1 penalty still waiting (not counted)')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Finalise/ })).toBeNull() // December is not over
  })

  it('only the Admin changes the amount', async () => {
    renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signIn(user)
    await user.click(await screen.findByRole('link', { name: 'Pay' }))
    await user.click(screen.getByRole('tab', { name: 'Amount' }))
    expect(await screen.findByText('Only the Admin can change it.')).toBeTruthy()
  })
})

describe('Checklists: as required', () => {
  it('creates an "as required" item and sends it for today', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signIn(user)
    await user.click(await screen.findByRole('link', { name: 'Checklists' }))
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
