import { Component, type ErrorInfo, type ReactNode } from 'react'

interface State { failed: boolean }

/** Last-resort guard so a rendering bug shows a message instead of a blank page. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false }
  static getDerivedStateFromError(): State {
    return { failed: true }
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    // TODO: send to an error-reporting service (e.g. Sentry) before UAT.
    console.error('Unhandled UI error', error, info.componentStack)
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-lg font-semibold">Something went wrong</h1>
        <p className="text-sm text-slate-500">Reload the page. If it keeps happening, tell your administrator.</p>
        <button className="rounded-md bg-slate-900 px-3 py-2 text-sm text-white" onClick={() => location.reload()}>Reload</button>
      </div>
    )
  }
}
