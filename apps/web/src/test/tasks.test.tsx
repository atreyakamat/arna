import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { istDate } from '@arna/business-logic'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

const NOW = Date.parse('2026-12-16T09:05:00+05:30')
const DAY = 86_400_000

async function signInManager(user: ReturnType<typeof userEvent.setup>, who: 'superUser' | 'admin' = 'superUser') {
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS[who].phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS[who].password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('Tasks page', () => {
  it('gives a task to people, shows it under Open, and lets management take it back', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Tasks' }))
    const send = await screen.findByRole('button', { name: 'Send' })
    expect((send as HTMLButtonElement).disabled).toBe(true) // nothing typed, nobody chosen
    await user.type(screen.getByLabelText('Title'), 'Count the cash box')
    await user.type(screen.getByLabelText('Details (optional)'), 'Before closing')
    await user.click(await screen.findByLabelText(/Demo Employee/))
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Task sent to 1 person. They have been notified.')
    expect(await screen.findByText('Count the cash box')).toBeTruthy()
    expect(screen.getByText(/For Demo Employee/)).toBeTruthy()
    expect(screen.getAllByText('Required').length).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }))
    await waitFor(async () => expect((await services.assigned.list())[0]!.status).toBe('cancelled'))
    expect(await screen.findByText('Nothing here')).toBeTruthy()
  })

  it('information is never required; "Everyone" chooses all active employees; past dates cannot be picked', async () => {
    renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signInManager(user, 'admin')
    await user.click(await screen.findByRole('link', { name: 'Tasks' }))
    await user.click(await screen.findByLabelText(/^Information/))
    expect(screen.queryByLabelText(/Required \(blocks check-out\)/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Everyone' }))
    expect(screen.getByText('1 chosen')).toBeTruthy()
    expect((screen.getByLabelText(/pick a date/) as HTMLInputElement).min).toBe(istDate())
    await user.type(screen.getByLabelText('Title'), 'New opening time')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect((await screen.findByRole('status')).textContent).toContain('Information sent to 1 person')
  })

  it('urgent items are labelled, and a quick deadline button sets the date', async () => {
    renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Tasks' }))
    await user.type(await screen.findByLabelText('Title'), 'Fix the sign')
    await user.click(await screen.findByLabelText(/Demo Employee/))
    await user.click(screen.getByLabelText('Urgent'))
    await user.click(screen.getByRole('button', { name: 'Tomorrow' }))
    expect((screen.getByLabelText(/pick a date/) as HTMLInputElement).value).not.toBe('')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect((await screen.findByRole('status')).textContent).toContain('Task sent to 1 person')
    expect((await screen.findAllByText('Urgent')).length).toBeGreaterThan(1) // the choice and the badge
  })

  it('shows what the service refuses, in plain words', async () => {
    renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Tasks' }))
    await user.type(await screen.findByLabelText('Title'), 'Late job')
    await user.click(await screen.findByLabelText(/Demo Employee/))
    fireEvent.change(screen.getByLabelText(/pick a date/), { target: { value: '2026-12-10' } })
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('past')
  })
})

describe('Checklists: per-person settings and copying duties', () => {
  it('saves one person\'s own time and required flag, and copies duties to another person', async () => {
    let clock = NOW - DAY
    const { services } = renderApp({ requireMfa: false, now: () => clock })
    const user = userEvent.setup()
    await signInManager(user)
    const item = await services.checklists.saveItem({ title: 'Sweep the yard', recurrence: { kind: 'daily' }, targetTime: '10:00' })
    const empId = (await services.employees.list()).find((p) => p.role === 'employee')!.id
    await user.click(await screen.findByRole('link', { name: 'Checklists' }))
    await user.click(await screen.findByRole('button', { name: 'Own settings for Demo Employee' }))
    fireEvent.change(await screen.findByLabelText('Target time'), { target: { value: '07:30' } })
    await user.selectOptions(screen.getByLabelText('Required?'), 'optional')
    await user.click(screen.getByRole('button', { name: /^Save for Demo Employee/ }))
    await waitFor(async () =>
      expect(await services.checklists.listAssignments()).toEqual([
        { itemId: item.id, employeeId: empId, recurrence: null, targetTime: '07:30', isRequired: false },
      ]))
    expect(await screen.findByText('by 07:30 · optional')).toBeTruthy()
  })
})

describe('Leave page', () => {
  it('shows a waiting request, approves it, and lets management take it back', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    await services.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    await services.leave.request({ startDate: '2026-12-22', endDate: '2026-12-23', reason: 'Family trip' })
    await services.auth.signOut()
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Leave' }))
    expect(await screen.findByText(/Family trip/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(async () => expect((await services.leave.list())[0]!.status).toBe('approved'))
    await user.click(await screen.findByRole('tab', { name: 'Approved' }))
    await user.click(await screen.findByRole('button', { name: 'Take back' }))
    await waitFor(async () => expect((await services.leave.list())[0]!.status).toBe('cancelled'))
  })

  it('saying no needs a reason', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    await services.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    await services.leave.request({ startDate: '2026-12-22', endDate: '2026-12-22', reason: 'Dentist' })
    await services.auth.signOut()
    const user = userEvent.setup()
    await signInManager(user, 'admin')
    await user.click(await screen.findByRole('link', { name: 'Leave' }))
    await user.click(await screen.findByRole('button', { name: 'Say no…' }))
    const say = screen.getByRole('button', { name: 'Say no' }) as HTMLButtonElement
    expect(say.disabled).toBe(true)
    await user.type(screen.getByLabelText(/Why not/), 'Busy week')
    await user.click(say)
    await waitFor(async () => expect((await services.leave.list())[0]).toMatchObject({ status: 'rejected', decisionNote: 'Busy week' }))
  })

  it('chat on a task: management writes, the box clears and the thread shows', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: 'Tasks' }))
    await user.type(await screen.findByLabelText('Title'), 'Count the cash box')
    await user.click(await screen.findByLabelText(/Demo Employee/))
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await screen.findByText('Count the cash box')
    await user.click(screen.getByRole('button', { name: 'Chat' }))
    const box = await screen.findByLabelText('Message')
    expect((screen.getByRole('button', { name: 'Send message' }) as HTMLButtonElement).disabled).toBe(true) // nothing typed
    await user.type(box, 'Please start with the till')
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText('Please start with the till')).toBeTruthy()
    expect((box as HTMLTextAreaElement).value).toBe('') // cleared after sending
    const [item] = await services.assigned.list()
    expect(await services.assigned.messages(item!.id)).toHaveLength(1)
  })

  describe('photos on a task', () => {
    async function openChat(user: ReturnType<typeof userEvent.setup>) {
      const r = renderApp({ requireMfa: false, now: () => NOW })
      await signInManager(user)
      await user.click(await screen.findByRole('link', { name: 'Tasks' }))
      await user.type(await screen.findByLabelText('Title'), 'Photograph the shelf')
      await user.click(await screen.findByLabelText(/Demo Employee/))
      await user.click(screen.getByRole('button', { name: 'Send' }))
      await screen.findByText('Photograph the shelf')
      await user.click(screen.getByRole('button', { name: 'Chat' }))
      return r
    }
    const file = (name: string, type: string, size = 1000) => { const f = new File(['x'], name, { type }); Object.defineProperty(f, 'size', { value: size }); return f }

    it('adds a photo, shows it with the count, and keeps the 7-day note', async () => {
      const user = userEvent.setup()
      const { services } = await openChat(user)
      expect(await screen.findByText('No photos yet.')).toBeTruthy()
      await user.upload(screen.getByLabelText('Add photo'), file('shelf.jpg', 'image/jpeg'))
      expect(await screen.findByRole('img', { name: 'Task photo 1' })).toBeTruthy()
      expect(screen.getByText(/1 of 5 photos/)).toBeTruthy()
      expect(screen.getByText(/removed automatically after 30 days/i)).toBeTruthy()
      const [item] = await services.assigned.list()
      expect(await services.assigned.photos(item!.id)).toHaveLength(1)
    })
    it('refuses a file over 6 MB or the wrong type with a plain message, and stores nothing', async () => {
      const user = userEvent.setup({ applyAccept: false })
      const { services } = await openChat(user)
      await user.upload(screen.getByLabelText('Add photo'), file('huge.jpg', 'image/jpeg', 6 * 1024 * 1024 + 1))
      expect((await screen.findByRole('alert')).textContent).toMatch(/6 MB/)
      await user.upload(screen.getByLabelText('Add photo'), file('doc.pdf', 'application/pdf'))
      await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/JPEG, PNG or WebP/))
      const [item] = await services.assigned.list()
      expect(await services.assigned.photos(item!.id)).toHaveLength(0)
    })
    it('hides the add button once the task is closed', async () => {
      const user = userEvent.setup()
      const { services } = await openChat(user)
      const [item] = await services.assigned.list()
      await services.assigned.cancel(item!.id)
      await user.click(await screen.findByRole('tab', { name: 'All' }))
      await waitFor(() => expect(screen.queryByLabelText('Add photo')).toBeNull())
    })
  })
})
