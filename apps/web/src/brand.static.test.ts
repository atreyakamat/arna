/// <reference types="node" />
// The Arna One brand must be wired in everywhere people see it: tab icon, install manifest, colours and font.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..')
const read = (f: string) => readFileSync(join(root, f), 'utf8')
const html = read('index.html')
const css = read('src/index.css')

describe('Arna One on the web', () => {
  it('every icon the page points at exists', () => {
    const hrefs = [...html.matchAll(/(?:href|content)="(\/[^"]+\.(?:png|ico|webmanifest))"/g)].map((m) => m[1]!)
    expect(hrefs.length).toBeGreaterThanOrEqual(4)
    for (const h of hrefs) expect(existsSync(join(root, 'public', h)), h).toBe(true)
  })
  it('has favicon.ico, 16/32 PNGs, an Apple touch icon and a manifest', () => {
    for (const f of ['favicon.ico', 'favicon-16.png', 'favicon-32.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'site.webmanifest']) {
      expect(existsSync(join(root, 'public', f)), f).toBe(true)
    }
  })
  it('manifest is named Arna One with Onyx colours', () => {
    const m = JSON.parse(read('public/site.webmanifest'))
    expect(m.name).toBe('Arna One')
    expect(m.theme_color).toBe('#0B0B0B')
    for (const i of m.icons) expect(existsSync(join(root, 'public', i.src)), i.src).toBe(true)
  })
  it('page title and theme colour', () => {
    expect(html).toMatch(/<title>Arna One<\/title>/)
    expect(html).toMatch(/name="theme-color"/)
  })
  it('logo artwork exists in both modes', () => {
    for (const f of ['brand/symbol-light.png', 'brand/symbol-dark.png']) expect(existsSync(join(root, 'public', f)), f).toBe(true)
  })
  it('uses the brand colours and not the old indigo', () => {
    expect(css).toContain('#d4af7a')
    expect(css).toContain('#f8f6f2')
    expect(css).toContain('#0b0b0b')
    expect(css.toLowerCase()).not.toContain('#3949ab')
  })
  it('uses no off-brand blue, sky, emerald or lavender', () => {
    // index.css keeps dark-mode values for every Tailwind tint (so any colour class stays readable); it only has to drop the lavender.
    expect(css.toLowerCase()).not.toContain('#aab4ff')
    const files = ['src/components/ui.tsx', 'src/pages/SignIn.tsx', 'src/pages/Attendance.tsx', 'src/pages/Today.tsx', 'src/pages/Insights.tsx', 'src/pages/Reports.tsx']
    for (const f of files) expect(read(f), f).not.toMatch(/(?:blue|sky|emerald|indigo)-\d|#aab4ff/i)
  })
  it('uses Inter', () => {
    expect(read('src/main.tsx')).toMatch(/@fontsource-variable\/inter/)
    expect(css).toMatch(/--font-sans:[^;]*Inter/)
  })
  it('buttons on gold use dark text, never white', () => {
    const files = ['src/components/ui.tsx', 'src/components/ErrorBoundary.tsx', 'src/pages/Today.tsx', 'src/components/AddEmployeeDialog.tsx']
    for (const f of files) expect(read(f), f).not.toMatch(/bg-brand[^-][^'"`]*text-white/)
  })
})
