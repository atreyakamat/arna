import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

const NOW = Date.parse('2026-12-16T09:05:00+05:30') // a working Wednesday for the demo employee

/** Two tasks asked for by the employee, then a Super User on the dashboard. */
async function open() {
  const app = renderApp({ requireMfa: false, requireCheckIn: false, now: () => NOW })
  const { auth, checklists } = app.services
  await auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password)
  await checklists.addMyDailyTask({ title: 'Water the plants', instructions: 'Front and back' })
  await checklists.addMyDailyTask({ title: 'Pay the Wi-Fi', kind: 'monthly', day: 20 })
  await auth.signOut()
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  return { ...app, user }
}

describe('tasks staff add for themselves', () => {
  it('the board says they wait and opens them; approving one and refusing the other empties the list', async () => {
    const { services, user } = await open()
    await user.click(await screen.findByRole('link', { name: /2 new tasks from staff to approve/ }))
    const box = await screen.findByRole('region', { name: 'Tasks from staff to approve' })
    expect(within(box).getByText('Front and back')).toBeTruthy()
    expect(within(box).getByText('Monthly, day 20')).toBeTruthy()

    await user.click(within(box).getByRole('button', { name: 'Approve Water the plants' }))
    await waitFor(() => expect(screen.queryByText('Water the plants')).toBeNull())

    await user.click(screen.getByRole('button', { name: 'Say no to Pay the Wi-Fi' }))
    expect(screen.getByRole('button', { name: 'Say no' }).hasAttribute('disabled')).toBe(true) // a reason is needed
    await user.type(screen.getByLabelText(/Why not/), 'The office pays it')
    await user.click(screen.getByRole('button', { name: 'Say no' }))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Tasks from staff to approve' })).toBeNull())

    const all = await services.checklists.listOwnTaskRequests()
    expect(all.map((r) => [r.title, r.status, r.decisionNote])).toEqual([['Water the plants', 'approved', null], ['Pay the Wi-Fi', 'rejected', 'The office pays it']])
    expect((await services.checklists.listPersonTasks(all[0]!.employeeId)).map((t) => t.item.title)).toEqual(expect.arrayContaining(['Water the plants']))
  })

  it('says so when another manager was faster, and the list catches up', async () => {
    const { services, user } = await open()
    await user.click(await screen.findByRole('link', { name: /2 new tasks from staff to approve/ }))
    const button = await screen.findByRole('button', { name: 'Approve Water the plants' })
    const [first] = await services.checklists.listOwnTaskRequests()
    await services.checklists.decideOwnTask({ id: first!.id, approve: false, note: 'Not now' })
    if (button.isConnected) await user.click(button)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve Water the plants' })).toBeNull())
    expect((await services.checklists.listOwnTaskRequests())[0]).toMatchObject({ status: 'rejected', decisionNote: 'Not now' })
  })
})
