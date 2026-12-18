/// <reference types="node" />
// Soft motion must never reach people who asked their device for less movement, and must stay cheap (no layout-heavy properties).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(__dirname, 'index.css'), 'utf8')

/** Text of every top-level at-rule block that starts with `head` (brace matching, so nested rules are included). */
function blocks(head: string): string[] {
  const out: string[] = []
  let i = css.indexOf(head)
  while (i !== -1) {
    const open = css.indexOf('{', i)
    let depth = 0, j = open
    for (; j < css.length; j++) { if (css[j] === '{') depth++; else if (css[j] === '}' && --depth === 0) break }
    out.push(css.slice(open + 1, j))
    i = css.indexOf(head, j)
  }
  return out
}
const outsideMotionBlocks = () => {
  let rest = css
  for (const b of [...blocks('@media (prefers-reduced-motion: no-preference)'), ...blocks('@media (prefers-reduced-motion: reduce)')]) rest = rest.replace(b, '')
  return rest
}

describe('soft motion (web)', () => {
  it('has a no-preference motion block with fluid effects', () => {
    const b = blocks('@media (prefers-reduced-motion: no-preference)').join('\n')
    expect(b).toMatch(/animation:/)
    expect(b).toMatch(/transition:/)
    expect(b).toMatch(/:active/) // press feedback
  })
  it('no animation or transition exists outside the "no-preference" block', () => {
    const rest = outsideMotionBlocks().replace(/@keyframes[^{]+\{(?:[^{}]|\{[^{}]*\})*\}/g, '')
    expect(rest).not.toMatch(/\banimation(-name)?\s*:/)
    expect(rest).not.toMatch(/\btransition\s*:/)
  })
  it('switches off the built-in pulse for people who asked for less movement', () => {
    expect(blocks('@media (prefers-reduced-motion: reduce)').join('\n')).toMatch(/animate-pulse/)
  })
  it('only animates cheap properties (opacity, transform, colours, shadows), never size or position', () => {
    const anim = (css.match(/(?:animation|transition)\s*:[^;]+;/g) ?? []).join('\n')
    expect(anim).not.toMatch(/\b(width|height|top|left|right|bottom|margin|padding|all)\b/)
    const frames = (css.match(/@keyframes[^{]+\{(?:[^{}]|\{[^{}]*\})*\}/g) ?? []).join('\n')
    expect(frames).not.toMatch(/\b(width|height|top|left|margin|padding)\s*:/)
  })
  it('the soft background never moves (a moving layer under the blurred header redraws every frame on cheap phones)', () => {
    expect(css).not.toMatch(/arna-drift/)
    expect(css).not.toMatch(/body::before\s*\{[^}]*(animation|will-change)/)
  })
  it('the page rise plays on the page wrapper only, not on every element that remounts inside main', () => {
    const b = blocks('@media (prefers-reduced-motion: no-preference)').join('\n')
    expect(b).toMatch(/\.arna-page\s*\{[^}]*animation:\s*arna-rise/)
    expect(b).not.toMatch(/main\s*>\s*\*/)
  })
  it('printing hides the coloured background, so the PDF report stays plain', () => {
    expect(blocks('@media print').join('\n')).toMatch(/body::before\s*\{[^}]*display:\s*none/)
  })
  it('keeps content readable above the background layer (pointer events off, behind content)', () => {
    expect(css).toMatch(/body::before[^}]*pointer-events:\s*none/)
    expect(css).toMatch(/body::before[^}]*z-index:\s*-1/)
  })
})
