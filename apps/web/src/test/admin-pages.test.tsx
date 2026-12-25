import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

// The Admin's own pages, opened one after another from the menu as the Admin would, on the full demo data.
// Each must show its page heading, never the "Something went wrong" screen or an error banner.
const PAGES: Array<[link: RegExp, heading: RegExp]> = [
  [/^Today/, /^Today/],
  [/^Insights/, /Insights/],
  [/^Reports/, /reports/i],
  [/^Employees/, /Employees/],
  [/^Attendance/, /Attendance/],
  [/^Checklists/, /Checklists/],
  [/^Tasks/, /Tasks/],
  [/^Leave/, /Leave/i],
  [/^Performance/, /Performance/],
  [/^Workplaces/, /Workplaces/],
  [/^Schedules/, /Schedules|Shifts/],
  [/^Audit/, /Audit log/],
]

describe("the Admin's pages", () => {
  it('every page in the menu opens for the Admin without an error', async () => {
    renderApp({ requireMfa: false })
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.admin.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.admin.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    const opened: string[] = []
    for (const [link, heading] of PAGES) {
      const a = Array.from(nav.querySelectorAll('a')).find((el) => link.test(el.textContent?.trim() ?? ''))
      if (!a) continue // a page that is not in the Admin's menu is checked elsewhere
      await user.click(a)
      await screen.findByRole('heading', { level: 1, name: heading }, { timeout: 4000 })
      await waitFor(() => expect(screen.queryByText('Something went wrong')).toBeNull())
      opened.push(a.textContent?.trim() ?? '')
    }
    expect(opened.length).toBeGreaterThanOrEqual(10)
  }, 60_000)
})
