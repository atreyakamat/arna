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

async function signedIn() {
  const r = renderApp({ requireMfa: false })
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Phone number'), DEMO_ACCOUNTS.superUser.phone)
  await user.type(screen.getByLabelText('Password'), DEMO_ACCOUNTS.superUser.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await screen.findByRole('navigation', { name: 'Main' })
  return { ...r, user }
}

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
  it('paints the phone browser bar to match the mode', () => {
    const meta = document.createElement('meta'); meta.name = 'theme-color'; meta.content = '#0B0B0B'; document.head.appendChild(meta)
    applyTheme('light'); expect(meta.content).toBe('#F8F6F2')
    applyTheme('dark'); expect(meta.content).toBe('#0B0B0B')
    meta.remove()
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
  it('cycles Match my device → Light → Dark → Match my device, saving each choice and switching the page', async () => {
    const { user } = await signedIn()
    const btn = () => screen.getByRole('button', { name: /^Appearance:/ })
    const shows = (re: RegExp) => expect(btn().getAttribute('aria-label')).toMatch(re)
    shows(/Match my device/)
    await user.click(btn()); shows(/Light/)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light'); expect(html().classList.contains('dark')).toBe(false)
    await user.click(btn()); shows(/Dark/)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark'); expect(html().classList.contains('dark')).toBe(true)
    await user.click(btn()); shows(/Match my device/)
    expect(html().classList.contains('dark')).toBe(false)
  })
  it('shows the saved choice after a reload', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    await signedIn()
    expect(screen.getByRole('button', { name: /^Appearance:/ }).getAttribute('aria-label')).toMatch(/Dark/)
  })
})

describe('no first-launch popup', () => {
  it('goes straight to the app and follows the device when nothing is saved', async () => {
    mockSystem(true)
    initTheme()
    await signedIn()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(html().classList.contains('dark')).toBe(true)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
  })
  it('keeps following the device until someone picks light or dark from the header', async () => {
    const user = userEvent.setup()
    mockSystem(true)
    initTheme()
    await signedIn()
    await user.click(screen.getByRole('button', { name: /^Appearance:/ }))
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
    expect(html().classList.contains('dark')).toBe(false)
  })
})
