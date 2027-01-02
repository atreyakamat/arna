import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { openPage, renderApp } from './render'

async function signIn(user: ReturnType<typeof userEvent.setup>, who: 'superUser' | 'admin') {
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS[who].phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS[who].password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await screen.findByRole('navigation', { name: 'Main' })
}

describe('the audit log belongs to the Admin', () => {
  it('a Super User has no link to it, and typing the address lands them back on the dashboard', async () => {
    renderApp({ requireMfa: false }, '/audit')
    const user = userEvent.setup()
    await signIn(user, 'superUser')
    // sent to the dashboard instead of the audit page
    await screen.findByRole('heading', { name: /^Today/ })
    await user.click(screen.getByRole('link', { name: 'Settings' }))
    await screen.findByRole('link', { name: /^Workplaces/ })
    expect(screen.queryByRole('link', { name: /^Audit/ })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Audit log' })).toBeNull()
  })

  it('the Admin still has both the link and the page', async () => {
    renderApp({ requireMfa: false }, '/audit')
    const user = userEvent.setup()
    await signIn(user, 'admin')
    expect(await screen.findByRole('heading', { name: 'Audit log' })).toBeTruthy()
    await user.click(screen.getByRole('link', { name: 'Settings' }))
    expect(await screen.findByRole('link', { name: /^Audit log/ })).toBeTruthy()
  })
})

describe('the monthly statement is for both Admin and Super User', () => {
  it.each(['superUser', 'admin'] as const)('%s can open Pay and download it', async (who) => {
    renderApp({ requireMfa: false })
    const user = userEvent.setup()
    await signIn(user, who)
    await openPage(user, 'Pay')
    expect(await screen.findByRole('button', { name: /Download monthly statement/ })).toBeTruthy()
  })
})
