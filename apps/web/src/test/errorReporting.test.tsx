import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInMemoryServices, DEMO_ACCOUNTS } from '@arna/services'
import { installErrorReporting, reportError, resetErrorReportingForTests } from '../lib/errorReporting'

beforeEach(() => resetErrorReportingForTests())
afterEach(() => vi.restoreAllMocks())

async function signedInAdminWorld() {
  const s = createInMemoryServices({ seed: 'full' })
  await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password)
  return s
}

describe('web error reporting', () => {
  it('sends the error and the page path, never the query', async () => {
    const s = await signedInAdminWorld()
    window.history.pushState({}, '', '/tasks?search=secret')
    reportError(new TypeError('x is undefined'), 'in <Tasks>', s)
    await vi.waitFor(async () => expect(await s.appErrors.list()).toHaveLength(1))
    const [e] = await s.appErrors.list()
    expect(e).toMatchObject({ app: 'web', message: 'TypeError: x is undefined', screen: '/tasks' })
    expect(e!.stack).toContain('in <Tasks>')
    expect(JSON.stringify(e)).not.toContain('secret')
  })

  it('catches errors nobody handled, and stops after 20 from one page', async () => {
    const s = await signedInAdminWorld()
    const report = vi.spyOn(s.appErrors, 'report')
    const stop = installErrorReporting(s)
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('boom'), message: 'boom' }))
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }))
    expect(report).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 30; i++) window.dispatchEvent(new ErrorEvent('error', { error: new Error(`e${i}`) }))
    expect(report).toHaveBeenCalledTimes(20)
    stop()
  })

  it('a crash in a page still shows the "Something went wrong" screen', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { default: ErrorBoundary } = await import('../components/ErrorBoundary')
    const Broken = () => { throw new Error('render failed') }
    render(<ErrorBoundary><Broken /></ErrorBoundary>)
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong')
  })
})
