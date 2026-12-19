import { parseThemePreference, resolveTheme, THEME_STORAGE_KEY, type ThemePreference } from '@arna/shared'

const systemIsDark = () => {
  try { return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches } catch { return false }
}

/** The saved choice. A blocked, empty or edited store just means "match my device". */
export function readThemePreference(): ThemePreference {
  try { return parseThemePreference(localStorage.getItem(THEME_STORAGE_KEY)) } catch { return 'system' }
}

/** True once the person has picked (or dismissed) the first-launch popup. A blocked store counts as "not yet". */
export function hasThemeChoice(): boolean {
  try { const v = localStorage.getItem(THEME_STORAGE_KEY); return v !== null && parseThemePreference(v) === v } catch { return false }
}

export function writeThemePreference(pref: ThemePreference): void {
  try { localStorage.setItem(THEME_STORAGE_KEY, pref) } catch { /* private window or full store: the choice lasts until reload */ }
}

export function applyTheme(pref: ThemePreference): void {
  const dark = resolveTheme(pref, systemIsDark()) === 'dark'
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  // Phone browsers paint their top bar with theme-color: Onyx in dark mode, Ivory in light mode.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0B0B0B' : '#F8F6F2')
}

/** Call once before the first render so there is no white flash; follows the device while set to "system". */
export function initTheme(): void {
  applyTheme(readThemePreference())
  try {
    matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
      if (readThemePreference() === 'system') applyTheme('system')
    })
  } catch { /* no matchMedia: nothing to follow */ }
}
