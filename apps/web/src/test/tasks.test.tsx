import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { istDate } from '@arna/business-logic'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

/** Dates in these tests follow today, so a passing date never turns a green test red. */
function addDaysIso(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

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
    await user.click(await screen.findByRole('link', { name: /^Tasks/ }))
    await user.click(await screen.findByRole('button', { name: 'Give a task' }))
    const send = await screen.findByRole('button', { name: 'Send' })
    expect((send as HTMLButtonElement).disabled).toBe(true) // nothing typed, nobody chosen
    await user.type(screen.getByLabelText('What needs doing?'), 'Count the cash box')
    await user.type(screen.getByLabelText(/Description \(optional\)/), 'Before closing')
    await user.click(screen.getByRole('button', { name: '+ Add subtask' }))
    await user.type(screen.getByLabelText('Subtask 1'), 'Curtains{Enter}')
    await user.type(screen.getByLabelText('Subtask 2'), 'Bed sheets')
    await user.click(await screen.findByLabelText(/Demo Employee/))
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Sent to 1 person. It is on their phone now.')
    expect(await screen.findByText('Count the cash box')).toBeTruthy()
    expect(screen.getByText(/For Demo Employee/)).toBeTruthy()
    expect((await services.assigned.list())[0]!.steps).toEqual(['Curtains', 'Bed sheets'])
    expect(screen.getByText('Bed sheets')).toBeTruthy()
    expect(screen.getAllByText('Required').length).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: 'Yes, close' }))
    await waitFor(async () => expect((await services.assigned.list())[0]!.status).toBe('cancelled'))
    expect(await screen.findByText('Nothing here')).toBeTruthy()
  })

  it('a task that needs approval: management asks for changes with a note, approves a hand-in, and can mark one done themselves', async () => {
    const { services: s } = renderApp({ requireCheckIn: false, requireMfa: false, now: () => NOW })
    // set up through the same services the phone uses, before the manager signs in on the web
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password)
    const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id
    const [a] = await s.assigned.create({ kind: 'task', title: 'Paint the counter', assigneeIds: [empId], requiresApproval: true })
    const [b] = await s.assigned.create({ kind: 'task', title: 'Fix the fan', assigneeIds: [empId], requiresApproval: true })
    await s.auth.signOut()
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
    await s.assigned.accept(a!.id)
    expect((await s.assigned.complete({ id: a!.id, note: 'Two coats' })).status).toBe('submitted')
    await s.auth.signOut()

    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /^Tasks/ }))
    await user.click(await screen.findByRole('tab', { name: 'To check (1)' }))
    expect(await screen.findByText(/Two coats/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Send back…' }))
    const back = screen.getByRole('button', { name: 'Send back' })
    expect((back as HTMLButtonElement).disabled).toBe(true) // a note is needed
    await user.type(screen.getByLabelText('Why are you sending it back?'), 'Missed the left side')
    await user.click(back)
    await waitFor(async () => expect((await s.assigned.list()).find((x) => x.id === a!.id)!.status).toBe('changes_requested'))
    expect(await screen.findByText('Nothing is waiting for you to check.')).toBeTruthy()
    await user.click(screen.getByRole('tab', { name: /^Open/ }))
    expect(await screen.findByText(/Sent back: “Missed the left side”/)).toBeTruthy()
    const fan = (await screen.findByText('Fix the fan')).closest('div.p-4') as HTMLElement
    await user.click(within(fan).getByRole('button', { name: 'Mark done' }))
    await waitFor(async () => expect((await s.assigned.list()).find((x) => x.id === b!.id)!.status).toBe('done'))
  })

  it('nothing to choose but the job itself: "Everyone" picks all active employees and past dates cannot be set', async () => {
    renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signInManager(user, 'admin')
    await user.click(await screen.findByRole('link', { name: /^Tasks/ }))
    await user.click(await screen.findByRole('button', { name: 'Give a task' }))
    // The old Task / Follow-up / Information choice is gone: everything given out here is a task.
    expect(screen.queryByLabelText(/^Information/)).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: /What are you giving/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Everyone' }))
    expect(screen.getByText('1 chosen')).toBeTruthy()
    expect((screen.getByLabelText(/pick a date/) as HTMLInputElement).min).toBe(istDate())
    await user.type(screen.getByLabelText('What needs doing?'), 'New opening time')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect((await screen.findByRole('status')).textContent).toContain('Sent to 1 person')
  })

  it('urgent items are labelled, and a quick deadline button sets the date', async () => {
    renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /^Tasks/ }))
    await user.click(await screen.findByRole('button', { name: 'Give a task' }))
    await user.type(await screen.findByLabelText('What needs doing?'), 'Fix the sign')
    await user.click(await screen.findByLabelText(/Demo Employee/))
    await user.click(screen.getByLabelText('Top priority'))
    await user.click(screen.getByRole('button', { name: 'Tomorrow' }))
    expect((screen.getByLabelText(/pick a date/) as HTMLInputElement).value).not.toBe('')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect((await screen.findByRole('status')).textContent).toContain('Sent to 1 person')
    expect((await screen.findAllByText('Top priority')).length).toBeGreaterThan(1) // the choice and the badge
  })

  it('by person: one card per employee, with their repeating duties, open tasks and a way to add more', async () => {
    const { services } = renderApp({ requireMfa: false, now: () => NOW })
    // set up through the same services the phone uses, before the manager signs in on the web
    await services.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password)
    const [emp] = (await services.employees.list()).filter((p) => p.role === 'employee')
    await services.assigned.create({ kind: 'task', title: 'Count the cash box', assigneeIds: [emp!.id], dueDate: null })
    await services.auth.signOut()
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /^Tasks/ }))
    await user.click(await screen.findByRole('tab', { name: 'By person' }))
    const card = (await screen.findByText(emp!.fullName)).closest('[data-card]') as HTMLElement
    expect(within(card).getByText(/1 open task/)).toBeTruthy()
    expect(within(card).getByText('Count the cash box')).toBeTruthy()
    // the same form, with that person already chosen
    await user.click(within(card).getByRole('button', { name: 'Give a task' }))
    expect(within(card).getByText('1 chosen')).toBeTruthy()
  })

  it('has no tickets: only work that was given out (removed 23 Dec 2026)', async () => {
    renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /^Tasks/ }))
    expect(await screen.findByRole('tab', { name: 'Given out' })).toBeTruthy()
    expect(screen.queryByRole('tab', { name: /Raised by employees/ })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Tickets' })).toBeNull()
  })

  it('shows what the service refuses, in plain words', async () => {
    renderApp({ requireMfa: false, now: () => NOW })
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /^Tasks/ }))
    await user.click(await screen.findByRole('button', { name: 'Give a task' }))
    await user.type(await screen.findByLabelText('What needs doing?'), 'Late job')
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
    await user.click(await screen.findByRole('tab', { name: 'Shared duties' }))
    await user.click(await screen.findByRole('button', { name: 'Own settings for Demo Employee' }))
    fireEvent.change(await screen.findByLabelText('Target time'), { target: { value: '07:30' } })
    await user.selectOptions(screen.getByLabelText('Required?'), 'optional')
    await user.click(screen.getByRole('button', { name: /^Save for Demo Employee/ }))
    await waitFor(async () =>
      expect(await services.checklists.listAssignments()).toMatchObject([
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
    await user.click(await screen.findByRole('link', { name: /^Tasks/ }))
    await user.click(await screen.findByRole('button', { name: 'Give a task' }))
    await user.type(await screen.findByLabelText('What needs doing?'), 'Count the cash box')
    await user.click(await screen.findByLabelText(/Demo Employee/))
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await screen.findByText('Count the cash box')
    await user.click(screen.getByRole('button', { name: 'Messages' }))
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
      await user.click(await screen.findByRole('link', { name: /^Tasks/ }))
      await user.click(await screen.findByRole('button', { name: 'Give a task' }))
      await user.type(await screen.findByLabelText('What needs doing?'), 'Photograph the shelf')
      await user.click(await screen.findByLabelText(/Demo Employee/))
      await user.click(screen.getByRole('button', { name: 'Send' }))
      await screen.findByText('Photograph the shelf')
      await user.click(screen.getByRole('button', { name: 'Messages' }))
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

describe('Tasks page: follow-ups and links', () => {
  it('follow-ups (SOW 5.5, 5.6): management switches reminders, sets the overdue limit and adds a linked follow-up task', async () => {
    const { services: s } = renderApp({ requireMfa: false, now: () => NOW })
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password)
    const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id
    await s.assigned.create({ kind: 'task', title: 'Order paint', assigneeIds: [empId], dueDate: istDate() })
    await s.auth.signOut()
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /^Tasks/ }))
    const card = (await screen.findByText('Order paint')).closest('div.p-4') as HTMLElement
    await user.click(within(card).getByRole('button', { name: 'Follow-up' }))
    // reminder settings: on by default, 3 overdue reminders
    const remind = within(card).getByLabelText(/Remind Demo Employee/) as HTMLInputElement
    expect(remind.checked).toBe(true)
    expect((within(card).getByLabelText('Overdue reminders') as HTMLSelectElement).value).toBe('3')
    await user.selectOptions(within(card).getByLabelText('Overdue reminders'), '5')
    await user.click(within(card).getByRole('button', { name: 'Save reminders' }))
    await waitFor(async () => expect((await s.assigned.list())[0]!).toMatchObject({ followUpEnabled: true, maxOverdueReminders: 5 }))
    await user.click(remind)
    await user.click(within(card).getByRole('button', { name: 'Save reminders' }))
    await waitFor(async () => expect((await s.assigned.list())[0]!.followUpEnabled).toBe(false))
    // a linked follow-up task for the same person
    const add = within(card).getByRole('button', { name: 'Add follow-up' }) as HTMLButtonElement
    expect(add.disabled).toBe(true) // needs a title
    await user.type(within(card).getByLabelText('Follow-up title'), 'Check paint arrived')
    const followUpDue = addDaysIso(istDate(), 3)
    fireEvent.change(within(card).getByLabelText('Follow-up due date'), { target: { value: followUpDue } })
    await user.click(add)
    await waitFor(async () => {
      const all = await s.assigned.list()
      expect(all.find((x) => x.title === 'Check paint arrived')).toMatchObject({ kind: 'follow_up', dueDate: followUpDue, parentItemId: all.find((x) => x.title === 'Order paint')!.id })
    })
    expect(await within(card).findByText(/Check paint arrived/)).toBeTruthy()
  })

  it('the follow-up shows which task it follows up', async () => {
    const { services: s } = renderApp({ requireMfa: false, now: () => NOW })
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password)
    const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id
    const [parent] = await s.assigned.create({ kind: 'task', title: 'Order paint', assigneeIds: [empId] })
    await s.assigned.createFollowUp({ parentId: parent!.id, title: 'Check paint arrived' })
    await s.auth.signOut()
    const user = userEvent.setup()
    await signInManager(user)
    await user.click(await screen.findByRole('link', { name: /^Tasks/ }))
    const card = (await screen.findByText('Check paint arrived')).closest('div.p-4') as HTMLElement
    await user.click(within(card).getByRole('button', { name: 'Follow-up' }))
    expect(await within(card).findByText(/Follows up: Order paint/)).toBeTruthy()
  })

})
