import { useState } from 'react'
import { nextThemePreference, themeLabel } from '@arna/shared'
import { applyTheme, readThemePreference, writeThemePreference } from '../lib/theme'

const SHORT = { system: 'Auto', light: 'Light', dark: 'Dark' } as const

/** One button that cycles Match my device → Light → Dark. The full wording stays in the label it reads out. */
export default function ThemeToggle() {
  const [pref, setPref] = useState(readThemePreference)
  return (
    <button type="button" onClick={() => { const n = nextThemePreference(pref); writeThemePreference(n); applyTheme(n); setPref(n) }}
      aria-label={`Appearance: ${themeLabel(pref)}. Press to change.`}
      title={`Appearance: ${themeLabel(pref)}`}
      className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100 hover:text-slate-900">
      <span aria-hidden>{pref === 'dark' ? '🌙' : pref === 'light' ? '☀️' : '🖥️'}</span>
      <span className="max-sm:hidden">{SHORT[pref]}</span>
    </button>
  )
}
