import { screen, waitFor } from '@testing-library/react'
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
