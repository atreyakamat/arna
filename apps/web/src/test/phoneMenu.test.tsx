import { readFileSync } from 'node:fs'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

describe('on a phone', () => {
  it('four tabs, and the pages of a tab on top of it', async () => {
    renderApp({ requireMfa: false })
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    await within(nav).findByRole('link', { name: /^Today/, current: 'page' })
    expect(within(nav).queryByRole('button', { name: 'More' })).toBeNull()
    await user.click(within(nav).getByRole('link', { name: 'People' }))
    const pages = await screen.findByRole('navigation', { name: 'People pages' })
    expect([...pages.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['Scorecard', 'Team', 'Leave'])
    await user.click(within(pages).getByRole('link', { name: 'Team' }))
    await screen.findByRole('heading', { level: 1, name: 'Team' })
    // the tab stays marked while one of its pages is open
    expect(within(nav).getByRole('link', { name: 'People' }).getAttribute('aria-current')).toBe('true')
  })

  it('opens as an app from the Home Screen, clear of the notch', () => {
    const html = readFileSync('index.html', 'utf8')
    expect(html).toContain('viewport-fit=cover')
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"')
    expect(html).toContain('name="apple-mobile-web-app-title" content="Arna One"')
  })
})

describe('tables on a phone', () => {
  it('stack their rows instead of running off the side', () => {
    for (const page of ['src/pages/Employees.tsx', 'src/pages/Attendance.tsx']) {
      expect(readFileSync(page, 'utf8')).not.toContain('<table className="w-full')
    }
  })
})
