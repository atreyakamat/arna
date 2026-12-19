/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// The signed-in pages load only when opened, so the first visit downloads far less code. The sign-in, password,
// two-step and phone-only screens stay in the first download because they show before any page.
const app = readFileSync(join(__dirname, 'App.tsx'), 'utf8')
const shell = readFileSync(join(__dirname, 'components', 'Shell.tsx'), 'utf8')
const FIRST_LOAD = ['SignIn', 'ChangePassword', 'Mfa', 'MobileOnly']

describe('pages load when opened', () => {
  it('no signed-in page is imported up front', () => {
    const eager = [...app.matchAll(/^import (\w+) from '\.\/pages\/\w+'/gm)].map((m) => m[1])
    expect(eager.filter((n) => !FIRST_LOAD.includes(n!))).toEqual([])
  })
  it('every route page is loaded with lazy(), and the page area waits behind one loading line', () => {
    for (const page of ['Today', 'Insights', 'Reports', 'Employees', 'EmployeeDetails', 'Attendance', 'Checklists', 'Tasks', 'Leave', 'Workplaces', 'Schedules', 'Audit', 'Account']) {
      expect(app).toMatch(new RegExp(`const ${page} = lazy\\(\\(\\) => import\\('\\./pages/${page}'\\)\\)`))
    }
    expect(shell).toMatch(/<Suspense fallback=\{[^}]*Loading…[^}]*\}><Outlet \/><\/Suspense>/)
  })
})
