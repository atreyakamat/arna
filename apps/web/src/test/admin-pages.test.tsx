import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { openPage, renderApp } from './render'

// The Admin's own pages, opened one after another the way the Admin would, on the full demo data.
// Each must show its page heading, never the "Something went wrong" screen or an error banner.
const PAGES: Array<[page: Parameters<typeof openPage>[1], heading: RegExp]> = [
  ['Attendance', /Attendance/], ['Checklists', /Checklists/], ['Work report', /reports/i],
  ['Team', /Team/], ['Leave', /Leave/i], ['Hours by day', /All the numbers/], ['All the numbers', /All the numbers/], ['Attendance trends', /Attendance trends/],
  ['Pay', /^Pay/], ['Workplaces', /Workplaces/], ['Holidays', /Holidays/], ['Rules', /Rules/], ['Audit log', /Audit log/],
]

describe("the Admin's pages", () => {
  it('every page in the menu opens for the Admin without an error', async () => {
    renderApp({ requireMfa: false })
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.admin.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.admin.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('heading', { level: 1, name: /^Today/ })
    for (const [page, heading] of PAGES) {
      await openPage(user, page)
      await screen.findByRole('heading', { level: 1, name: heading }, { timeout: 4000 })
      await waitFor(() => expect(screen.queryByText('Something went wrong')).toBeNull())
    }
  }, 60_000)
})
