import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEMO_ACCOUNTS } from '@arna/services'
import { THEME_STORAGE_KEY } from '@arna/shared'
import { applyTheme, initTheme, readThemePreference, writeThemePreference } from '../lib/theme'
import { renderApp } from './render'

const html = () => document.documentElement
function mockSystem(dark: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('dark') ? dark : false, media: q, addEventListener() {}, removeEventListener() {} }))
}
beforeEach(() => { localStorage.clear(); html().classList.remove('dark'); mockSystem(false) })
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear() })

describe('theme helpers', () => {
  it('reads "system" when nothing, junk or a blocked store is there', () => {
    expect(readThemePreference()).toBe('system')
    localStorage.setItem(THEME_STORAGE_KEY, 'neon')
    expect(readThemePreference()).toBe('system')
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    expect(readThemePreference()).toBe('system')
    vi.restoreAllMocks()
  })
  it('never throws when the store refuses a write, and still applies the theme', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
    expect(() => writeThemePreference('dark')).not.toThrow()
    vi.restoreAllMocks()
    applyTheme('dark')
    expect(html().classList.contains('dark')).toBe(true)
  })
  it('applies dark by choice, light by choice, and the device when set to system', () => {
    applyTheme('dark'); expect(html().classList.contains('dark')).toBe(true)
    applyTheme('light'); expect(html().classList.contains('dark')).toBe(false)
    mockSystem(true); applyTheme('system'); expect(html().classList.contains('dark')).toBe(true)
    mockSystem(false); applyTheme('system'); expect(html().classList.contains('dark')).toBe(false)
  })
  it('works where matchMedia does not exist', () => {
    vi.stubGlobal('matchMedia', undefined)
    expect(() => applyTheme('system')).not.toThrow()
    expect(html().classList.contains('dark')).toBe(false)
  })
  it('initTheme restores the saved choice before the first screen', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    initTheme()
    expect(html().classList.contains('dark')).toBe(true)
  })
})

describe('theme switch in the app', () => {
  async function signedIn() {
    const r = renderApp({ requireMfa: false })
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
    await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('navigation', { name: 'Main' })
    return { ...r, user }
  }
  it('cycles Match my device → Light → Dark → Match my device, saving each choice and switching the page', async () => {
    const { user } = await signedIn()
    const btn = () => screen.getByRole('button', { name: /^Appearance:/ })
    expect(btn().textContent).toMatch(/Match my device/)
    await user.click(btn()); expect(btn().textContent).toMatch(/Light/)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light'); expect(html().classList.contains('dark')).toBe(false)
    await user.click(btn()); expect(btn().textContent).toMatch(/Dark/)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark'); expect(html().classList.contains('dark')).toBe(true)
    await user.click(btn()); expect(btn().textContent).toMatch(/Match my device/)
    expect(html().classList.contains('dark')).toBe(false)
  })
  it('shows the saved choice after a reload', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    await signedIn()
    expect(screen.getByRole('button', { name: /^Appearance:/ }).textContent).toMatch(/Dark/)
  })
})
