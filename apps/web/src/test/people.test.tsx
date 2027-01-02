import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

async function signIn(route: string) {
  const app = renderApp({ requireMfa: false }, route)
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  return { user, ...app }
}

describe('People', () => {
  it('shows one row a person with the five numbers, and the name opens their month', async () => {
    const { user } = await signIn('/people')
    const row = (await screen.findByRole('link', { name: 'Demo Employee' })).closest('tr')!
    for (const h of ['Attendance', 'On time', 'Tasks on time', 'Checklist', 'Hours']) expect(screen.getByRole('columnheader', { name: h })).toBeTruthy()
    expect(within(row).getAllByRole('cell')).toHaveLength(6)
    await user.click(screen.getByRole('link', { name: 'Demo Employee' }))
    expect(await screen.findByRole('heading', { name: 'Demo Employee' })).toBeTruthy()
  })
  it('a manager changes the levels, and levels that make no sense are refused', async () => {
    const { user, services } = await signIn('/performance?tab=settings')
    const group = await screen.findByRole('group', { name: 'Tasks on time' })
    const good = within(group).getByLabelText('Good: % or more')
    await user.clear(good)
    await user.type(good, '60')
    await user.click(screen.getByRole('button', { name: 'Save levels' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Watch must not be above Good/)
    const watch = within(group).getByLabelText('Watch: under %')
    await user.clear(watch)
    await user.type(watch, '40')
    await user.click(screen.getByRole('button', { name: 'Save levels' }))
    await waitFor(async () => expect((await services.reports.scorecardLevels()).tasks).toEqual({ good: 60, watch: 40 }))
  })
})
