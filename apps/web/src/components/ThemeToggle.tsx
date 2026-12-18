import { useState } from 'react'
import { nextThemePreference, themeLabel } from '@arna/shared'
import { applyTheme, readThemePreference, writeThemePreference } from '../lib/theme'

/** One button that cycles Match my device → Light → Dark. */
export default function ThemeToggle() {
  const [pref, setPref] = useState(readThemePreference)
  return (
    <button type="button" onClick={() => { const n = nextThemePreference(pref); writeThemePreference(n); applyTheme(n); setPref(n) }}
      aria-label={`Appearance: ${themeLabel(pref)}. Press to change.`}
      className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100">
      {pref === 'dark' ? '🌙' : pref === 'light' ? '☀️' : '🖥️'} {themeLabel(pref)}
    </button>
  )
}
