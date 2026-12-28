import { readFileSync } from 'node:fs'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { renderApp } from './render'

describe('on a phone', () => {
  it('More opens the rest of the menu, and choosing a page closes it', async () => {
    renderApp({ requireMfa: false })
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    // wait for sign-in to land on the dashboard: moving there closes More
    await within(nav).findByRole('link', { name: 'Dashboard', current: 'page' })
    const more = within(nav).getByRole('button', { name: 'More' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    await user.click(more)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    await user.click(within(nav).getByRole('link', { name: 'Employees' }))
    expect(more.getAttribute('aria-expanded')).toBe('false')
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
