import { useEffect, useState } from 'react'
import { THEME_PREFERENCES, themeLabel, type ThemePreference } from '@arna/shared'
import { applyTheme, hasThemeChoice, writeThemePreference } from '../lib/theme'

const ICON: Record<ThemePreference, string> = { system: '🖥️', light: '☀️', dark: '🌙' }
const HINT: Record<ThemePreference, string> = { system: 'Follows your device, day and night', light: 'Bright background', dark: 'Easier on the eyes in low light' }

/** Shown once, the first time the app opens: which colour theme do you want? Changeable later from the header. */
export default function ThemeChooser() {
  const [open, setOpen] = useState(() => !hasThemeChoice())
  const choose = (p: ThemePreference) => { writeThemePreference(p); applyTheme(p); setOpen(false) }
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') choose('system') }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div role="dialog" aria-modal="true" aria-label="Choose how Arna looks" className="w-full max-w-sm rounded-2xl bg-surface p-5 shadow-xl">
        <h2 className="text-lg font-semibold text-slate-900">Choose how Arna looks</h2>
        <p className="mb-4 mt-1 text-sm text-slate-600">You can change this any time from the button at the top.</p>
        <div className="flex flex-col gap-2">
          {THEME_PREFERENCES.map((p) => (
            <button key={p} type="button" onClick={() => choose(p)} className="flex items-center gap-3 rounded-xl border border-slate-300 px-4 py-3 text-left hover:bg-slate-100">
              <span aria-hidden className="text-xl">{ICON[p]}</span>
              <span><b className="block text-slate-900">{themeLabel(p)}</b><span className="text-xs text-slate-500">{HINT[p]}</span></span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
