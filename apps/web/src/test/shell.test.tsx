import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

afterEach(() => vi.useRealTimers())

describe('the "Live" time in the header', () => {
  it('moves forward every time the page quietly refreshes, not only on a live event', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-18T10:00:00+05:30'))
    const { client } = renderApp({ requireMfa: false })
    const user = userEvent.setup({ advanceTimers: () => undefined })
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('navigation', { name: 'Main' })
    const live = async () => document.querySelector('[data-live]')!.textContent
    await waitFor(async () => expect(await live()).toMatch(/10:0\d/))
    vi.setSystemTime(new Date('2026-12-18T10:37:00+05:30'))
    void client.refetchQueries() // what the 30-second safety refresh does
    await new Promise((r) => setTimeout(r, 150)) // real time passes; only the date is faked (waitFor's own deadline would trip on the 37-minute jump)
    expect(await live()).toMatch(/10:37/)
  })
})

describe('page rise', () => {
  it('wraps each page once, keyed by its address, so it plays when the page changes and not when content inside swaps', async () => {
    renderApp({ requireMfa: false })
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    const page = () => document.querySelector('main > .arna-page')
    await waitFor(() => expect(page()).not.toBeNull())
    const first = page()
    expect(document.querySelectorAll('main > *')).toHaveLength(1)
    await user.click(within(nav).getByRole('link', { name: 'Reports' }))
    await screen.findByRole('heading', { name: /reports/i })
    const second = page()
    expect(second).not.toBe(first)
    await user.click(screen.getByRole('tab', { name: 'Monthly' }))
    expect(page()).toBe(second)
  })
})
