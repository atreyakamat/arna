/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { describeRecurrence } from '../lib/recurrence'

describe('describeRecurrence', () => {
  it('lists chosen days in week order, Sunday first, whatever order they were picked in', () => {
    expect(describeRecurrence({ kind: 'weekdays', days: [6, 0, 3, 1] })).toBe('On Sun, Mon, Wed, Sat')
  })
  it('sorts by number, not as text, and leaves the saved list untouched', () => {
    const days = [5, 2]
    expect(describeRecurrence({ kind: 'weekdays', days })).toBe('On Tue, Fri')
    expect(days).toEqual([5, 2])
  })
  it('a static check: the day list is sorted with a number compare (a bare sort() compares as text)', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const src = readFileSync(join(__dirname, '..', 'lib', 'recurrence.ts'), 'utf8')
    expect(src).not.toMatch(/\.sort\(\)/)
  })
})
