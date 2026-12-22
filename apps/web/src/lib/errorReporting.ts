import type { Services } from '@arna/services'
import { defaultServices } from './services'

/** At most this many reports from one open page, so a loop of errors cannot flood the database. */
const MAX_PER_PAGE = 20
let sent = 0

function describe(err: unknown): { message: string; stack: string | null } {
  if (err instanceof Error) return { message: `${err.name}: ${err.message}`, stack: err.stack ?? null }
  if (typeof err === 'string') return { message: err, stack: null }
  try { return { message: JSON.stringify(err) ?? String(err), stack: null } } catch { return { message: String(err), stack: null } }
}

/**
 * Sends one error to the Admin's list (Audit log > App errors). Only the error and the page path go out: never what was
 * typed, never the address's query. Signed out, nothing is sent. Never throws.
 */
export function reportError(err: unknown, extra?: string | null, services: Services = defaultServices): void {
  if (sent >= MAX_PER_PAGE) return
  sent++
  const { message, stack } = describe(err)
  void services.appErrors.report({
    app: 'web',
    message,
    stack: [stack, extra].filter(Boolean).join('\n--\n') || null,
    screen: typeof location === 'undefined' ? null : location.pathname,
    // The web build sets this to the commit (Cloudflare Workers Builds variable: WORKERS_CI_COMMIT_SHA), so a report names the release.
    appVersion: (import.meta.env.VITE_APP_VERSION as string | undefined)?.slice(0, 12) ?? null,
    platform: typeof navigator === 'undefined' ? null : navigator.userAgent.slice(0, 120),
  }).catch(() => undefined)
}

/** Errors nobody caught: a script error, or a promise that failed with no handler. Returns a function that stops listening. */
export function installErrorReporting(services: Services = defaultServices): () => void {
  const onError = (e: ErrorEvent) => {
    // "Script error." carries nothing useful (a script from another site); ResizeObserver warnings are harmless.
    if (!e.error && (e.message === 'Script error.' || e.message?.startsWith('ResizeObserver'))) return
    reportError(e.error ?? e.message, null, services)
  }
  const onRejection = (e: PromiseRejectionEvent) => reportError(e.reason, null, services)
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)
  return () => {
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onRejection)
  }
}

/** Tests only. */
export function resetErrorReportingForTests(): void { sent = 0 }
